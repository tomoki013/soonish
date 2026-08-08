/**
 * MCP の Streamable HTTP トランスポート(設計書 §10.1)。
 *
 * 2026-07-28 でセッションが廃止されたため、サーバー側に状態を持たない。
 * 旧世代クライアントが送ってくる Mcp-Session-Id は受け取っても無視する
 * (拒否すると接続できなくなるだけで、誰の得にもならない)。
 */
import { Hono } from "hono";
import { AppError, ConnectionRepo, inferService } from "@soonish/domain";
import { handleMcpRequest, type ToolContext } from "@soonish/mcp";
import type { ApiDeps } from "../deps.js";

export function mcpRoutes(deps: ApiDeps): Hono {
  const app = new Hono();

  // 保護リソースのメタデータ(RFC 9728)。クライアントはここから AS を見つける
  app.get("/.well-known/oauth-protected-resource", (c) =>
    c.json({
      resource: `${deps.baseUrl}/mcp`,
      authorization_servers: [deps.baseUrl],
      scopes_supported: ["soonish:read", "soonish:write"],
      bearer_methods_supported: ["header"],
    }),
  );

  /**
   * ChatGPT Apps ディレクトリのドメイン所有確認(設計書 §10.5)。
   * MCP を提供するのと同じドメインで返す必要がある。
   */
  app.get("/.well-known/openai-apps", (c) => {
    if (!deps.openAiAppsVerificationToken) {
      throw new AppError("not_found", "ChatGPT Apps の検証トークンが設定されていません");
    }
    return c.text(deps.openAiAppsVerificationToken);
  });

  app.post("/mcp", async (c) => {
    const bearer = c.req.header("authorization");
    if (!bearer?.startsWith("Bearer ")) {
      // 401 で AS の場所を示すのが RFC 9728 の作法
      c.header(
        "WWW-Authenticate",
        `Bearer resource_metadata="${deps.baseUrl}/.well-known/oauth-protected-resource"`,
      );
      throw new AppError("unauthorized", "Bearer トークンが必要です");
    }

    const auth = await deps.oauthService.verifyBearer(bearer.slice("Bearer ".length).trim());

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new AppError("invalid_request", "JSON として解釈できませんでした");
    }

    const ctx = await buildToolContext(deps, auth);
    const headerVersion = c.req.header("mcp-protocol-version") ?? null;

    // バッチ(配列)にも対応する。旧世代クライアントが使うことがある
    const requests = Array.isArray(body) ? body : [body];
    const responses = [];
    for (const request of requests) {
      const response = await handleMcpRequest(
        request as Parameters<typeof handleMcpRequest>[0],
        ctx,
        { headerVersion, scopes: auth.scopes },
      );
      if (response) responses.push(response);
    }

    await new ConnectionRepo(deps.db, auth.userId).touch(auth.clientId);

    // 通知だけのリクエストには本文を返さない
    if (responses.length === 0) return c.body(null, 202);
    return c.json(Array.isArray(body) ? responses : responses[0]);
  });

  // 旧 HTTP+SSE トランスポート互換。GET でストリームを開こうとする
  // クライアント向けに、接続だけ受けて何も流さない
  app.get("/mcp", (c) => c.body(null, 405, { allow: "POST" }));

  return app;
}

async function buildToolContext(
  deps: ApiDeps,
  auth: { userId: string; clientId: string; scopes: string[] },
): Promise<ToolContext> {
  const connections = new ConnectionRepo(deps.db, auth.userId);
  const connection = await connections.findByClientId(auth.clientId);
  const service = connection?.service ?? inferService(auth.clientId);

  return {
    db: deps.db,
    userId: auth.userId,
    itemService: deps.itemService,
    scopeService: deps.scopeService,
    queryEmbedder: deps.queryEmbedder,
    // 接続の記録が無いときは最も慎重な既定に倒す(設計書 §12)
    writeMode: (connection?.writeMode ?? "confirm") as ToolContext["writeMode"],
    service,
    queueWrite: async (operation, payload, itemId) => {
      await connections.queueWrite({
        connectionId: connection?.id ?? null,
        operation,
        payload,
        itemId: itemId ?? null,
      });
    },
  };
}
