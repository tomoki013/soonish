/**
 * OAuth 2.1 認可サーバーのエンドポイント(設計書 §11.2)。
 *
 * 承認はブラウザではなく Soonish アプリで行う。
 * ブラウザ側にログイン画面を作らないのは、パスワードや Apple 認証を
 * Web に持ち込まずに済ませるため(設計書 §14 の最小権限)。
 */
import { Hono } from "hono";
import { z } from "zod";
import { AppError } from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";
import { requireAuth } from "../middleware/auth.js";
import { parseJsonBody } from "../validate.js";

const registerSchema = z.object({
  client_name: z.string().max(200).optional(),
  redirect_uris: z.array(z.string().url()).min(1).max(10),
  application_type: z.enum(["native", "web"]).optional(),
  scope: z.string().max(200).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

export function oauthRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  // ---- メタデータ(RFC 8414)----
  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer: deps.baseUrl,
      authorization_endpoint: `${deps.baseUrl}/oauth/authorize`,
      token_endpoint: `${deps.baseUrl}/oauth/token`,
      registration_endpoint: `${deps.baseUrl}/oauth/register`,
      scopes_supported: ["soonish:read", "soonish:write"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      // 2026-07-28: CIMD を推奨。DCR は ChatGPT 互換のため残す
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    }),
  );

  /**
   * Dynamic Client Registration(RFC 7591)。
   * 2026-07-28 で非推奨になったが **ChatGPT は現在もこれを必須とする**。
   * 消さないこと(設計書 §20.5)。
   */
  app.post("/oauth/register", async (c) => {
    const metadata = await parseJsonBody(c, registerSchema);
    const { clientId } = await deps.oauthService.registerClient(metadata);
    return c.json(
      {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: metadata.redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        application_type: metadata.application_type ?? "native",
      },
      201,
    );
  });

  // ---- 認可 ----
  app.get("/oauth/authorize", async (c) => {
    const q = c.req.query();
    const clientId = q["client_id"] ?? "";

    // CIMD: client_id が https URL なら、その場でメタデータを取得して登録する
    if (clientId.startsWith("https://") && !(await deps.oauthService.findClient(clientId))) {
      await registerFromMetadataDocument(deps, clientId);
    }

    const pending = await deps.oauthService.beginAuthorization({
      clientId,
      redirectUri: q["redirect_uri"] ?? "",
      scopes: (q["scope"] ?? "").split(/\s+/).filter(Boolean),
      state: q["state"] ?? null,
      codeChallenge: q["code_challenge"] ?? "",
      codeChallengeMethod: q["code_challenge_method"] ?? "",
      resource: q["resource"] ?? null,
    });

    // 承認は Soonish アプリで行う。ここでは案内だけを出す
    return c.html(consentPage(pending, q["state"] ?? null));
  });

  /**
   * アプリからの承認。認証必須。
   * ここで認可コードを発行し、AI 側へ戻す URL を返す。
   */
  const authed = new Hono<{ Variables: AppVariables }>();
  authed.use("*", requireAuth(deps));

  authed.post("/authorizations/:id/approve", async (c) => {
    const pendingId = c.req.param("id");
    const { redirectUri, state } = await parseJsonBody(
      c,
      z.object({ redirectUri: z.string().url(), state: z.string().max(500).nullable() }),
    );

    const { code } = await deps.oauthService.approve(c.get("userId"), pendingId);

    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (state) target.searchParams.set("state", state);
    // RFC 9207: クライアントが issuer を検証できるようにする
    target.searchParams.set("iss", deps.baseUrl);

    return c.json({ redirectTo: target.toString() });
  });

  app.route("/v1/oauth", authed);

  // ---- トークン ----
  app.post("/oauth/token", async (c) => {
    const form = await c.req.parseBody();
    const grantType = String(form["grant_type"] ?? "");

    if (grantType === "authorization_code") {
      const result = await deps.oauthService.exchangeCode({
        code: String(form["code"] ?? ""),
        clientId: String(form["client_id"] ?? ""),
        codeVerifier: String(form["code_verifier"] ?? ""),
        redirectUri: String(form["redirect_uri"] ?? ""),
      });
      return c.json(tokenResponse(result));
    }

    if (grantType === "refresh_token") {
      const result = await deps.oauthService.refresh(
        String(form["refresh_token"] ?? ""),
        String(form["client_id"] ?? ""),
      );
      return c.json(tokenResponse(result));
    }

    throw new AppError("invalid_request", `未対応の grant_type です: ${grantType}`);
  });

  return app;
}

function tokenResponse(result: {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scopes: string[];
}) {
  return {
    access_token: result.accessToken,
    refresh_token: result.refreshToken,
    token_type: "Bearer",
    expires_in: result.expiresIn,
    scope: result.scopes.join(" "),
  };
}

/** CIMD: client_id の URL からメタデータ文書を取得して登録する */
async function registerFromMetadataDocument(deps: ApiDeps, clientId: string): Promise<void> {
  const response = await fetch(clientId, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);

  if (!response?.ok) {
    throw new AppError("invalid_request", `client_id のメタデータを取得できません: ${clientId}`);
  }

  const metadata = registerSchema.safeParse(await response.json());
  if (!metadata.success) {
    throw new AppError("invalid_request", "client_id のメタデータ文書が不正です");
  }
  await deps.oauthService.registerCimdClient(clientId, metadata.data);
}

/**
 * 同意画面。アプリを開くための案内のみ。
 * 「Soonish で承認」を押すとユニバーサルリンクでアプリが開き、
 * アプリ側が認証済みの API を叩いて承認を確定する。
 */
function consentPage(
  pending: { id: string; clientName: string; scopes: string[]; redirectUri: string },
  state: string | null,
): string {
  const scopeLabels: Record<string, string> = {
    "soonish:read": "保存したものを読む",
    "soonish:write": "保存や状態の変更を提案する",
  };
  const escape = (value: string): string =>
    value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

  const deepLink = new URL("soonish://oauth/approve");
  deepLink.searchParams.set("pending", pending.id);
  deepLink.searchParams.set("redirect_uri", pending.redirectUri);
  if (state) deepLink.searchParams.set("state", state);

  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Soonish への接続</title>
<style>
  body{font-family:-apple-system,system-ui,sans-serif;background:#F7F2EC;color:#2A3326;
       margin:0;padding:32px;display:flex;justify-content:center}
  main{max-width:420px;width:100%}
  h1{font-size:20px;font-weight:600}
  ul{background:#FFFDFA;border-radius:16px;padding:16px 16px 16px 32px;line-height:1.9}
  a.button{display:block;text-align:center;background:#5E7A4E;color:#fff;text-decoration:none;
           padding:14px;border-radius:999px;font-weight:600;margin-top:24px}
  p.note{color:#6B7265;font-size:13px;line-height:1.7}
</style></head>
<body><main>
  <h1>${escape(pending.clientName)} を Soonish に接続します</h1>
  <p class="note">許可される内容:</p>
  <ul>${pending.scopes.map((s) => `<li>${escape(scopeLabels[s] ?? s)}</li>`).join("")}</ul>
  <a class="button" href="${escape(deepLink.toString())}">Soonish アプリで承認</a>
  <p class="note">承認は Soonish アプリの中で行います。このページでパスワードを入力する必要はありません。
  AI からの変更は、既定では毎回あなたの確認を経てから反映されます。</p>
</main></body></html>`;
}
