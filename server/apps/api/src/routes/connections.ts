/**
 * 「いつものAI」と「AIからの更新」(設計書 §11.3, §12)。
 */
import { Hono } from "hono";
import { z } from "zod";
import {
  AiSetupService,
  AppError,
  CollectionRepo,
  ConnectionRepo,
  FeatureFlagRepo,
  TokenRepo,
  patchItemInputSchema,
  saveItemInputSchema,
} from "@soonish/domain";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseJsonBody, parseUuidParam } from "../validate.js";

export function connectionRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  /**
   * 「相談」ボタンの AI ピッカーと接続チュートリアル(設計書 §3.6)。
   * 一覧・接続状態・手順を 1 リクエストで返し、アプリ側は描くだけにする。
   */
  app.get("/ai-setup", async (c) => {
    const overview = await new AiSetupService(deps.db, `${deps.baseUrl}/mcp`).overview(
      c.get("userId"),
    );
    return c.json(overview);
  });

  /**
   * Grok のような Bearer 直指定クライアント向けの Personal Access Token。
   * 平文を返すのはこの 1 回だけ(保存はハッシュのみ)。
   */
  app.post("/ai-setup/pat", async (c) => {
    const { label, scopes } = await parseJsonBody(
      c,
      z.object({
        label: z.string().min(1).max(64),
        scopes: z.array(z.enum(["soonish:read", "soonish:write"])).default(["soonish:read"]),
      }),
    );
    const token = await deps.oauthService.issuePat(c.get("userId"), label, scopes);
    return c.json({ token, scopes, note: "この画面を離れると再表示できません" }, 201);
  });

  /** リモート設定(設計書 §16)。アプリはこれをキャッシュして参照する */
  app.get("/flags", async (c) => {
    const flags = await new FeatureFlagRepo(deps.db).resolveAll(c.get("userId"));
    return c.json({ flags });
  });

  app.get("/connections", async (c) => {
    const rows = await new ConnectionRepo(deps.db, c.get("userId")).listConnections();
    return c.json({
      connections: rows.map((row) => ({
        id: row.id,
        service: row.service,
        status: row.status,
        writeMode: row.writeMode,
        connectedAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      })),
    });
  });

  /** AI からの変更をどう扱うか。既定は confirm(設計書 §12) */
  app.patch("/connections/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const { writeMode } = await parseJsonBody(
      c,
      z.object({ writeMode: z.enum(["confirm", "auto", "deny"]) }),
    );
    const updated = await new ConnectionRepo(deps.db, c.get("userId")).setWriteMode(id, writeMode);
    return c.json({ id: updated.id, writeMode: updated.writeMode });
  });

  app.delete("/connections/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    const userId = c.get("userId");
    const connections = new ConnectionRepo(deps.db, userId);

    const revoked = await connections.revoke(id);
    if (!revoked) throw new AppError("not_found", `接続が見つかりません: ${id}`);

    // 接続解除はトークンの失効まで済ませる。UI 上だけ消えて実際は繋がったまま、を防ぐ
    if (revoked.oauthClientId) {
      await new TokenRepo(deps.db).revokeAllForClient(userId, revoked.oauthClientId);
    }
    return c.body(null, 204);
  });

  // ---- 承認待ち(「AIからの更新」)----

  app.get("/pending-writes", async (c) => {
    const rows = await new ConnectionRepo(deps.db, c.get("userId")).listPending();
    return c.json({
      pendingWrites: rows.map((row) => ({
        id: row.id,
        operation: row.operation,
        payload: row.payload,
        itemId: row.itemId,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  app.post("/pending-writes/:id/approve", async (c) => {
    const id = parseUuidParam(c, "id");
    const userId = c.get("userId");
    const connections = new ConnectionRepo(deps.db, userId);

    const pending = await connections.findPending(id);
    if (!pending) throw new AppError("not_found", `承認待ちが見つかりません: ${id}`);

    await applyPendingWrite(deps, userId, pending);
    await connections.resolvePending(id, "approved");
    return c.json({ id, status: "approved" });
  });

  app.post("/pending-writes/:id/reject", async (c) => {
    const id = parseUuidParam(c, "id");
    const connections = new ConnectionRepo(deps.db, c.get("userId"));
    const pending = await connections.findPending(id);
    if (!pending) throw new AppError("not_found", `承認待ちが見つかりません: ${id}`);

    await connections.resolvePending(id, "rejected");
    return c.json({ id, status: "rejected" });
  });

  return app;
}

/**
 * 承認された操作を実際に適用する。
 * MCP のツール実装と同じ Domain Service を通すので、経路によって挙動が変わらない。
 */
async function applyPendingWrite(
  deps: ApiDeps,
  userId: string,
  pending: { operation: string; payload: unknown; itemId: string | null },
): Promise<void> {
  const payload = pending.payload as Record<string, unknown>;
  const actor = "ai:approved" as const;

  switch (pending.operation) {
    case "save_item": {
      const input = saveItemInputSchema.parse({
        id: crypto.randomUUID(),
        ...payload,
        source: { method: "ai" },
      });
      await deps.itemService.save(userId, input, actor);
      return;
    }
    case "add_note": {
      const { item_id, note } = z
        .object({ item_id: z.string().uuid(), note: z.string() })
        .parse(payload);
      await deps.itemService.patch(userId, item_id, { note }, actor);
      return;
    }
    case "set_status": {
      const { item_id, ...rest } = z
        .object({
          item_id: z.string().uuid(),
          status: z.enum(["planned", "done"]),
          planned_at: z.string().datetime().optional(),
        })
        .parse(payload);
      await deps.itemService.patch(
        userId,
        item_id,
        {
          status: rest.status,
          ...(rest.planned_at ? { plannedAt: rest.planned_at } : {}),
        },
        actor,
      );
      return;
    }
    case "save_outcome": {
      const parsed = z
        .object({ item_id: z.string().uuid() })
        .and(patchItemInputSchema.pick({ outcome: true }))
        .parse(payload);
      await deps.itemService.patch(userId, parsed.item_id, { outcome: parsed.outcome }, actor);
      return;
    }
    case "add_to_collection": {
      const { item_id, collection_id, collection_name } = z
        .object({
          item_id: z.string().uuid(),
          collection_id: z.string().uuid().optional(),
          collection_name: z.string().optional(),
        })
        .parse(payload);
      const repo = new CollectionRepo(deps.db, userId);
      let target = collection_id;
      if (!target && collection_name) {
        const existing = await repo.findByName(collection_name);
        target = (existing ?? (await repo.create({ id: crypto.randomUUID(), name: collection_name })))
          .id;
      }
      if (target) await repo.addItem(target, item_id, "ai");
      return;
    }
    default:
      throw new AppError("invalid_request", `未知の操作です: ${pending.operation}`);
  }
}
