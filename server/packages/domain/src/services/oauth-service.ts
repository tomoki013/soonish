/**
 * OAuth 2.1 認可サーバー(設計書 §11.2)。
 *
 * クライアント登録は 2 系統を必ず両方サポートする:
 *   - **DCR(RFC 7591)** — 2026-07-28 で非推奨になったが、**ChatGPT が現在も必須**。
 *     「整理」して消さないこと(設計書 §20.5)。
 *   - **CIMD** — client_id に https URL を使う 2026-07-28 の推奨方式。
 *
 * 承認フローはモバイル前提。AI 側のブラウザで認可 URL を開いた後、
 * 実際の承認は Soonish アプリ(認証済み)から行う。ブラウザ側に
 * パスワードを入力させる画面を作らないため。
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { hashToken } from "../repos/token-repo.js";

export const SUPPORTED_SCOPES = ["soonish:read", "soonish:write"] as const;
const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export interface ClientMetadata {
  client_name?: string | undefined;
  redirect_uris: string[];
  /** 2026-07-28 で必須化。native / web */
  application_type?: string | undefined;
  scope?: string | undefined;
}

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string | null;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | null;
}

export interface PendingAuthorization {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  redirectUri: string;
}

export class OAuthService {
  constructor(private readonly db: Database) {}

  // ---- クライアント登録 ----

  /** DCR。ChatGPT はこれを使う */
  async registerClient(metadata: ClientMetadata): Promise<{ clientId: string }> {
    this.assertRedirectUris(metadata.redirect_uris);
    const clientId = `dcr_${randomBytes(16).toString("base64url")}`;

    await this.db.insert(schema.oauthClients).values({
      clientId,
      method: "dcr",
      metadata: {
        ...metadata,
        // 2026-07-28: OpenID Connect の redirect URI 衝突を避けるため必須
        application_type: metadata.application_type ?? "native",
      },
    });
    return { clientId };
  }

  /**
   * CIMD。client_id が https URL のとき、その URL からメタデータを取得して登録する。
   * 取得は呼び出し側(fetcher)に任せ、ここは検証と保存だけを持つ。
   */
  async registerCimdClient(clientId: string, metadata: ClientMetadata): Promise<void> {
    if (!clientId.startsWith("https://")) {
      throw new AppError("invalid_request", "CIMD の client_id は https URL である必要があります");
    }
    this.assertRedirectUris(metadata.redirect_uris);
    await this.db
      .insert(schema.oauthClients)
      .values({ clientId, method: "cimd", metadata })
      .onConflictDoUpdate({ target: schema.oauthClients.clientId, set: { metadata } });
  }

  async findClient(clientId: string): Promise<{ clientId: string; metadata: ClientMetadata } | null> {
    const rows = await this.db
      .select()
      .from(schema.oauthClients)
      .where(eq(schema.oauthClients.clientId, clientId))
      .limit(1);
    const row = rows[0];
    return row ? { clientId: row.clientId, metadata: row.metadata as ClientMetadata } : null;
  }

  private assertRedirectUris(uris: string[] | undefined): void {
    if (!uris || uris.length === 0) {
      throw new AppError("invalid_request", "redirect_uris が必要です");
    }
    for (const uri of uris) {
      let parsed: URL;
      try {
        parsed = new URL(uri);
      } catch {
        throw new AppError("invalid_request", `redirect_uri が URL ではありません: ${uri}`);
      }
      // http はループバックのみ許可(ネイティブアプリの開発用)
      const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
      if (parsed.protocol === "http:" && !isLoopback) {
        throw new AppError("invalid_request", "redirect_uri に平文 http は使えません");
      }
    }
  }

  // ---- 認可 ----

  /**
   * 認可リクエストの検証と保留。
   * この時点ではまだユーザーが承認していないので、コードは発行しない。
   */
  async beginAuthorization(request: AuthorizeRequest): Promise<PendingAuthorization> {
    const client = await this.findClient(request.clientId);
    if (!client) throw new AppError("invalid_request", "未登録の client_id です");

    if (!client.metadata.redirect_uris.includes(request.redirectUri)) {
      // 登録外の redirect_uri へは絶対に飛ばさない(認可コード横取りの防止)
      throw new AppError("invalid_request", "redirect_uri が登録内容と一致しません");
    }
    if (request.codeChallengeMethod !== "S256") {
      throw new AppError("invalid_request", "PKCE は S256 のみ対応しています");
    }
    if (!request.codeChallenge) {
      throw new AppError("invalid_request", "code_challenge が必要です");
    }

    const scopes = request.scopes.filter((scope) =>
      (SUPPORTED_SCOPES as readonly string[]).includes(scope),
    );
    if (scopes.length === 0) scopes.push("soonish:read");

    const rows = await this.db
      .insert(schema.oauthGrants)
      .values({
        // 承認前なので userId は null。承認時に埋める
        userId: null,
        clientId: request.clientId,
        scopes,
        pkceChallenge: request.codeChallenge,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
      })
      .returning({ id: schema.oauthGrants.id });

    return {
      id: rows[0]!.id,
      clientId: request.clientId,
      clientName: client.metadata.client_name ?? request.clientId,
      scopes,
      redirectUri: request.redirectUri,
    };
  }

  /**
   * ユーザーによる承認。認証済みの Soonish アプリからのみ呼べる。
   * ここで初めて認可コードを発行する。
   */
  async approve(
    userId: string,
    pendingId: string,
  ): Promise<{ code: string; scopes: string[]; clientId: string }> {
    const rows = await this.db
      .select()
      .from(schema.oauthGrants)
      .where(
        and(
          eq(schema.oauthGrants.id, pendingId),
          isNull(schema.oauthGrants.codeHash),
          gt(schema.oauthGrants.expiresAt, new Date()),
        ),
      )
      .limit(1);

    const grant = rows[0];
    if (!grant) throw new AppError("not_found", `認可リクエストが見つからないか期限切れです: ${pendingId}`);

    const code = randomBytes(32).toString("base64url");
    await this.db
      .update(schema.oauthGrants)
      .set({ userId, codeHash: hashToken(code) })
      .where(eq(schema.oauthGrants.id, pendingId));

    // 承認と同時に接続として記録する(AI Connections 画面に出る)
    await this.db
      .insert(schema.aiConnections)
      .values({
        userId,
        service: inferService(grant.clientId),
        oauthClientId: grant.clientId,
        writeMode: "confirm", // 既定は確認制(設計書 §12)
      })
      .onConflictDoNothing();

    return { code, scopes: grant.scopes, clientId: grant.clientId };
  }

  // ---- トークン ----

  /** 認可コード → アクセストークン。PKCE 検証つき */
  async exchangeCode(input: {
    code: string;
    clientId: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; scopes: string[] }> {
    const rows = await this.db
      .select()
      .from(schema.oauthGrants)
      .where(eq(schema.oauthGrants.codeHash, hashToken(input.code)))
      .limit(1);

    const grant = rows[0];
    if (!grant?.userId || grant.clientId !== input.clientId) {
      throw new AppError("unauthorized", "認可コードが無効です");
    }
    if (grant.expiresAt.getTime() < Date.now()) {
      throw new AppError("unauthorized", "認可コードの期限が切れています");
    }

    const challenge = createHash("sha256").update(input.codeVerifier).digest("base64url");
    if (challenge !== grant.pkceChallenge) {
      throw new AppError("unauthorized", "PKCE の検証に失敗しました");
    }

    // 使い切り。同じコードでの再取得を許さない
    await this.db.delete(schema.oauthGrants).where(eq(schema.oauthGrants.id, grant.id));

    return this.issueTokens(grant.userId, grant.clientId, grant.scopes);
  }

  async refresh(
    refreshToken: string,
    clientId: string,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; scopes: string[] }> {
    const rows = await this.db
      .select()
      .from(schema.oauthTokens)
      .where(eq(schema.oauthTokens.tokenHash, hashToken(refreshToken)))
      .limit(1);

    const row = rows[0];
    if (!row || row.kind !== "refresh" || row.clientId !== clientId) {
      throw new AppError("unauthorized", "リフレッシュトークンが無効です");
    }
    if (row.revokedAt) {
      // 再利用は漏洩の疑い。この client の発行分をすべて止める
      await this.db
        .update(schema.oauthTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.oauthTokens.userId, row.userId),
            eq(schema.oauthTokens.clientId, clientId),
            isNull(schema.oauthTokens.revokedAt),
          ),
        );
      throw new AppError("unauthorized", "リフレッシュトークンが再利用されました");
    }

    await this.db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date() })
      .where(eq(schema.oauthTokens.id, row.id));

    return this.issueTokens(row.userId, clientId, row.scopes);
  }

  private async issueTokens(userId: string, clientId: string, scopes: string[]) {
    const accessToken = `mcp_${randomBytes(32).toString("base64url")}`;
    const refreshToken = `mcr_${randomBytes(32).toString("base64url")}`;

    await this.db.insert(schema.oauthTokens).values([
      {
        userId,
        clientId,
        kind: "access",
        tokenHash: hashToken(accessToken),
        scopes,
        expiresAt: new Date(Date.now() + ACCESS_TOKEN_TTL_MS),
      },
      {
        userId,
        clientId,
        kind: "refresh",
        tokenHash: hashToken(refreshToken),
        scopes,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    ]);

    return {
      accessToken,
      refreshToken,
      expiresIn: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      scopes,
    };
  }

  /**
   * MCP リクエストの Bearer 検証。
   * PAT(Grok のような Bearer 直指定クライアント用)も同じ経路で受ける。
   */
  async verifyBearer(token: string): Promise<{
    userId: string;
    clientId: string;
    scopes: string[];
  }> {
    const rows = await this.db
      .select()
      .from(schema.oauthTokens)
      .where(eq(schema.oauthTokens.tokenHash, hashToken(token)))
      .limit(1);

    const row = rows[0];
    if (!row || (row.kind !== "access" && row.kind !== "pat")) {
      throw new AppError("unauthorized", "アクセストークンが無効です");
    }
    if (row.revokedAt) throw new AppError("unauthorized", "アクセストークンは失効しています");
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
      throw new AppError("unauthorized", "アクセストークンの期限が切れています");
    }

    return { userId: row.userId, clientId: row.clientId, scopes: row.scopes };
  }

  /** Personal Access Token の発行(設計書 §11.2)。Grok など Bearer 直指定用 */
  async issuePat(userId: string, label: string, scopes: string[]): Promise<string> {
    const token = `pat_${randomBytes(32).toString("base64url")}`;
    await this.db.insert(schema.oauthTokens).values({
      userId,
      clientId: `pat:${label}`,
      kind: "pat",
      tokenHash: hashToken(token),
      scopes: scopes.filter((s) => (SUPPORTED_SCOPES as readonly string[]).includes(s)),
      expiresAt: null, // 長命。失効は明示的に行う
    });
    return token;
  }
}

/** クライアント名から AI サービスを推定する。判別できなければ 'other' */
export function inferService(clientId: string): string {
  const lower = clientId.toLowerCase();
  if (lower.includes("chatgpt") || lower.includes("openai")) return "chatgpt";
  if (lower.includes("claude") || lower.includes("anthropic")) return "claude";
  if (lower.includes("gemini") || lower.includes("google")) return "gemini";
  if (lower.includes("grok") || lower.includes("xai")) return "grok";
  return "other";
}
