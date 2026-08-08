import { Hono } from "hono";
import { z } from "zod";
import { patchItemInputSchema, saveItemInputSchema } from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseJsonBody, parseQuery, parseUuidParam } from "../validate.js";

export function itemRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  /**
   * 保存。クライアント生成 UUID による冪等な upsert なので、
   * Share Extension が同じ内容を再送しても重複しない(設計書 §3.4)。
   */
  app.post("/", async (c) => {
    const input = await parseJsonBody(c, saveItemInputSchema);
    const result = await deps.itemService.save(c.get("userId"), input);
    return c.json(result.item, result.created ? 201 : 200);
  });

  app.get("/", async (c) => {
    const { limit } = parseQuery(c, z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }));
    const items = await deps.itemService.listRecent(c.get("userId"), limit);
    return c.json({ items });
  });

  app.get("/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    return c.json(await deps.itemService.get(c.get("userId"), id));
  });

  app.patch("/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const input = await parseJsonBody(c, patchItemInputSchema);
    return c.json(await deps.itemService.patch(c.get("userId"), id, input));
  });

  app.delete("/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    await deps.itemService.delete(c.get("userId"), id);
    return c.body(null, 204);
  });

  return app;
}
