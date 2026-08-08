import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseJsonBody } from "../validate.js";

const appleSignInSchema = z.object({
  identityToken: z.string().min(1),
  /** 初回サインイン時のみ Apple が返す。以降は返らない */
  email: z.string().email().optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

export function authRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  /** Sign in with Apple。identity token を検証してアプリ用のトークン対を返す */
  app.post("/apple", async (c) => {
    const body = await parseJsonBody(c, appleSignInSchema);
    const identity = await deps.appleVerifier.verify(body.identityToken);
    const user = await deps.userRepo.findOrCreateByAppleSub(
      identity.sub,
      identity.email ?? body.email ?? null,
    );
    const tokens = await deps.tokenService.issuePair(user.id);
    return c.json({ ...tokens, userId: user.id });
  });

  /**
   * 開発用サインイン。Sign in with Apple の準備が整うまでの迂回路。
   * `devAuthEnabled` は多重ガードを通ったときだけ true になる(auth/dev-auth.ts)。
   */
  if (deps.devAuthEnabled) {
    app.post("/dev", async (c) => {
      const { handle } = await parseJsonBody(
        c,
        z.object({ handle: z.string().min(1).max(64).default("dev") }),
      );
      const user = await deps.userRepo.findOrCreateByAppleSub(
        `dev:${handle}`,
        `${handle}@dev.local`,
      );
      const tokens = await deps.tokenService.issuePair(user.id);
      return c.json({ ...tokens, userId: user.id });
    });
  }

  app.post("/refresh", async (c) => {
    const body = await parseJsonBody(c, refreshSchema);
    const tokens = await deps.tokenService.rotate(body.refreshToken);
    return c.json(tokens);
  });

  return app;
}
