/**
 * Hono アプリの組み立て。
 *
 * ルーティングは薄い変換層に留め、業務ロジックは @soonish/domain に置く
 * (REST と MCP が同じ Domain Services を共有するため。設計書 §4)。
 */
import { Hono } from "hono";
import { AppError, toErrorEnvelope } from "@soonish/domain";
import type { ApiDeps, AppVariables } from "./deps.js";
import { requireAuth } from "./middleware/auth.js";
import { authRoutes } from "./routes/auth.js";
import { enrichRoutes } from "./routes/enrich.js";
import { importRoutes } from "./routes/import.js";
import { itemRoutes } from "./routes/items.js";
import { connectionRoutes } from "./routes/connections.js";
import { libraryRoutes } from "./routes/library.js";
import { mcpRoutes } from "./routes/mcp.js";
import { oauthRoutes } from "./routes/oauth.js";
import { syncRoutes } from "./routes/sync.js";

export function createApp(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  // すべての例外をエラー封筒(設計書 §15)に正規化する。
  // ハンドラ内で throw new AppError(...) すれば適切なステータスになる。
  app.onError((error, c) => {
    const { status, body } = toErrorEnvelope(error);
    if (status >= 500) {
      console.error("[api] unhandled error", error);
    }
    return c.json(body, status as 400);
  });

  app.notFound((c) => {
    const { status, body } = toErrorEnvelope(
      new AppError("not_found", `no route for ${c.req.method} ${c.req.path}`),
    );
    return c.json(body, status as 404);
  });

  // 開発時だけリクエストを記録する。どこまで届いているか分からない状態で
  // 原因を探るのは時間の無駄になるため
  if (deps.devAuthEnabled) {
    app.use("*", async (c, next) => {
      const startedAt = Date.now();
      await next();
      console.log(`[api] ${c.req.method} ${c.req.path} → ${c.res.status} (${Date.now() - startedAt}ms)`);
    });
  }

  app.get("/health", (c) => c.json({ status: "ok", revision: deps.revision }));

  // 認証不要
  app.route("/v1/auth", authRoutes(deps));

  // OAuth 2.1 認可サーバーと MCP は独自の認証を持つ(設計書 §10, §11)
  app.route("/", oauthRoutes(deps));
  app.route("/", mcpRoutes(deps));

  // ここから先はすべて認証必須。userId は必ずミドルウェア経由で入る
  const authed = new Hono<{ Variables: AppVariables }>();
  authed.use("*", requireAuth(deps));
  authed.route("/items", itemRoutes(deps));
  authed.route("/sync", syncRoutes(deps));
  authed.route("/imports", importRoutes(deps));
  authed.route("/enrich", enrichRoutes(deps));
  authed.route("/", libraryRoutes(deps));
  authed.route("/", connectionRoutes(deps));
  app.route("/v1", authed);

  return app;
}
