/**
 * 検索・コレクション・再発見のルート(設計書 §3.2 のライブラリ/検索/ホーム)。
 */
import { Hono } from "hono";
import { z } from "zod";
import {
  CollectionRepo,
  DiscoveryService,
  SearchService,
  intentSchema,
  itemStatusSchema,
  itemTypeSchema,
  toCollectionDto,
  AppError,
  smartRuleSchema,
  toSavedItemDto,
} from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseJsonBody, parseQuery, parseUuidParam } from "../validate.js";

const searchQuerySchema = z.object({
  q: z.string().min(1).max(500),
  type: itemTypeSchema.optional(),
  status: itemStatusSchema.optional(),
  intent: intentSchema.optional(),
  sourceService: z.string().max(64).optional(),
  collectionId: z.string().uuid().optional(),
  scope: z.string().max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const createCollectionSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(120),
    kind: z.enum(["manual", "smart"]).default("manual"),
    // ルールは必ず検証してから保存する。jsonb にそのまま通すと
    // 語彙外のフィールド名が SQL に届く(設計書 §7.2)
    smartRule: smartRuleSchema.optional(),
  })
  .refine((v) => v.kind !== "smart" || v.smartRule !== undefined, {
    message: "smart コレクションには smartRule が必要です",
  });

const updateCollectionSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    smartRule: smartRuleSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.smartRule !== undefined, {
    message: "name か smartRule のどちらかが必要です",
  });

export function libraryRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  // ---- 検索 ----
  app.get("/search", async (c) => {
    const userId = c.get("userId");
    const query = parseQuery(c, searchQuerySchema);

    // scope_token 指定時はその範囲に閉じる(設計書 §10.3)
    const scopedIds = query.scope
      ? await deps.scopeService.resolveItemIds(userId, query.scope)
      : undefined;

    const service = new SearchService(deps.db, userId, deps.queryEmbedder);
    const hits = await service.search({
      text: query.q,
      limit: query.limit,
      ...(scopedIds ? { itemIds: scopedIds } : {}),
      filters: {
        ...(query.type ? { type: query.type } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.intent ? { intent: query.intent } : {}),
        ...(query.sourceService ? { sourceService: query.sourceService } : {}),
        ...(query.collectionId ? { collectionId: query.collectionId } : {}),
      },
    });

    return c.json({ hits, total: hits.length });
  });

  // ---- 再発見(ホームの「おすすめの再発見」)----
  app.get("/rediscover", async (c) => {
    const { limit } = parseQuery(c, z.object({ limit: z.coerce.number().int().min(1).max(10).default(4) }));
    const items = await new DiscoveryService(deps.db, c.get("userId")).rediscover(limit);
    return c.json({ items });
  });

  // ---- 関連アイテム(詳細画面)----
  app.get("/items/:id/related", async (c) => {
    const id = parseUuidParam(c, "id");
    const items = await new DiscoveryService(deps.db, c.get("userId")).related(id);
    return c.json({ items });
  });

  // ---- コレクション ----
  app.get("/collections", async (c) => {
    const collections = await new CollectionRepo(deps.db, c.get("userId")).listWithCounts();
    return c.json({ collections });
  });

  app.post("/collections", async (c) => {
    const input = await parseJsonBody(c, createCollectionSchema);
    const repo = new CollectionRepo(deps.db, c.get("userId"));
    const created = await repo.create({
      id: input.id,
      name: input.name,
      kind: input.kind,
      ...(input.smartRule !== undefined ? { smartRule: input.smartRule } : {}),
    });
    return c.json(toCollectionDto(created), 201);
  });

  app.patch("/collections/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const input = await parseJsonBody(c, updateCollectionSchema);
    const repo = new CollectionRepo(deps.db, c.get("userId"));

    let updated = await repo.findById(id);
    if (!updated || updated.deletedAt) throw AppError.notFound("collection_not_found", id);

    if (input.name !== undefined) updated = await repo.rename(id, input.name);
    if (input.smartRule !== undefined) updated = await repo.updateRule(id, input.smartRule);
    if (!updated) throw AppError.notFound("collection_not_found", id);

    return c.json(toCollectionDto(updated));
  });

  /**
   * コレクションの中身。manual と smart のどちらでも同じ形で返すので、
   * アプリ側は kind を意識しない(設計書 §7.2)。
   */
  app.get("/collections/:id/items", async (c) => {
    const id = parseUuidParam(c, "id");
    const { limit } = parseQuery(
      c,
      z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }),
    );
    const repo = new CollectionRepo(deps.db, c.get("userId"));

    const collection = await repo.findById(id);
    if (!collection || collection.deletedAt) throw AppError.notFound("collection_not_found", id);

    const rows = await repo.itemRowsIn(id, limit);
    return c.json({ items: rows.map(toSavedItemDto) });
  });

  app.delete("/collections/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const deleted = await new CollectionRepo(deps.db, c.get("userId")).softDelete(id);
    if (!deleted) throw AppError.notFound("collection_not_found", id);
    return c.body(null, 204);
  });

  app.put("/collections/:id/items/:itemId", async (c) => {
    const collectionId = parseUuidParam(c, "id");
    const itemId = parseUuidParam(c, "itemId");
    await new CollectionRepo(deps.db, c.get("userId")).addItem(collectionId, itemId, "user");
    return c.body(null, 204);
  });

  app.delete("/collections/:id/items/:itemId", async (c) => {
    const collectionId = parseUuidParam(c, "id");
    const itemId = parseUuidParam(c, "itemId");
    await new CollectionRepo(deps.db, c.get("userId")).removeItem(collectionId, itemId);
    return c.body(null, 204);
  });

  // ---- 相談スコープの発行(設計書 §3.6 / §10.3)----
  app.post("/scopes", async (c) => {
    const body = await parseJsonBody(
      c,
      z.object({
        kind: z.enum(["everything", "collection", "query"]),
        collectionId: z.string().uuid().optional(),
        query: z.string().max(500).optional(),
      }),
    );
    const scope = await deps.scopeService.issue(c.get("userId"), body);
    return c.json(scope, 201);
  });

  return app;
}
