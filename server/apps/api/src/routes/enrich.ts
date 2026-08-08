/**
 * 端末側 AI 推定の受け口(設計書 §5.5)。
 *
 * 端末(Apple Foundation Models)が推定を担い、サーバーは材料を渡して
 * 結果を受け取るだけ。**推定に使う材料に User Context は入れない** ——
 * ユーザーの言葉を見せると推定がそれに引きずられ、
 * 「AI が推定した」と「ユーザーがそう言った」の境界が消える。
 */
import { Hono } from "hono";
import { z } from "zod";
import { EnrichmentService, deviceEnrichmentSchema } from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseJsonBody, parseQuery, parseUuidParam } from "../validate.js";

export function enrichRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  /** まだ推定が付いていないもの。端末が起動時とサインイン後に取りに来る */
  app.get("/pending", async (c) => {
    const { limit } = parseQuery(
      c,
      z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }),
    );
    const service = new EnrichmentService(deps.db, c.get("userId"));
    return c.json({ items: await service.pending(limit) });
  });

  /** 端末が出した推定を取り込む */
  app.post("/items/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const input = await parseJsonBody(c, deviceEnrichmentSchema);

    const service = new EnrichmentService(deps.db, c.get("userId"));
    await service.applyFromDevice(id, input);

    return c.body(null, 204);
  });

  return app;
}
