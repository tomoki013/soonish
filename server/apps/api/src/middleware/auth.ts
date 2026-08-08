import { createMiddleware } from "hono/factory";
import { AppError } from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";

/**
 * Bearer トークンを検証して userId を context に積む。
 * これを通っていないルートは userId を取得できないため、
 * 認証漏れがあれば実装時に型で気づける。
 */
export function requireAuth(deps: ApiDeps) {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    const header = c.req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      throw new AppError("unauthorized", "Authorization: Bearer ヘッダーが必要です");
    }

    const userId = await deps.tokenService.verifyAccessToken(header.slice("Bearer ".length).trim());
    c.set("userId", userId);
    await next();
  });
}
