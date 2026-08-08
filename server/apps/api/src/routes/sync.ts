import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseQuery } from "../validate.js";

/** since はカーソル文字列(ISO日時|UUID)。初回は省略する */
const syncQuerySchema = z.object({
  since: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export function syncRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.get("/", async (c) => {
    const { since, limit } = parseQuery(c, syncQuerySchema);
    return c.json(await deps.syncService.pull(c.get("userId"), since, limit));
  });

  return app;
}
