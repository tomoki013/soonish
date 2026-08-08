/**
 * AI 接続と承認待ちキュー(設計書 §11.3, §12)。
 * UI 上は「いつものAI」と「AIからの更新」。
 */
import { and, desc, eq, lt } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { ScopedRepo } from "../scoped-repo.js";

export type WriteMode = "confirm" | "auto" | "deny";

type ConnectionRow = typeof schema.aiConnections.$inferSelect;
type PendingWriteRow = typeof schema.pendingWrites.$inferSelect;

/** 承認待ちの有効期限。放置されたリクエストは自動で失効させる */
export const PENDING_WRITE_TTL_MS = 72 * 60 * 60 * 1000;

export class ConnectionRepo extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  async listConnections(): Promise<ConnectionRow[]> {
    return this.db
      .select()
      .from(schema.aiConnections)
      .where(this.owned(schema.aiConnections))
      .orderBy(desc(schema.aiConnections.createdAt));
  }

  async findByClientId(clientId: string): Promise<ConnectionRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.aiConnections)
      .where(this.owned(schema.aiConnections, eq(schema.aiConnections.oauthClientId, clientId)))
      .limit(1);
    return rows[0];
  }

  async setWriteMode(connectionId: string, mode: WriteMode): Promise<ConnectionRow> {
    const rows = await this.db
      .update(schema.aiConnections)
      .set({ writeMode: mode })
      .where(this.owned(schema.aiConnections, eq(schema.aiConnections.id, connectionId)))
      .returning();
    const row = rows[0];
    if (!row) throw new AppError("not_found", `接続が見つかりません: ${connectionId}`);
    return row;
  }

  /** 接続解除。トークンの失効は TokenRepo 側で別途行う */
  async revoke(connectionId: string): Promise<ConnectionRow | undefined> {
    const rows = await this.db
      .update(schema.aiConnections)
      .set({ status: "revoked" })
      .where(this.owned(schema.aiConnections, eq(schema.aiConnections.id, connectionId)))
      .returning();
    return rows[0];
  }

  async touch(clientId: string): Promise<void> {
    await this.db
      .update(schema.aiConnections)
      .set({ lastUsedAt: new Date() })
      .where(this.owned(schema.aiConnections, eq(schema.aiConnections.oauthClientId, clientId)));
  }

  // ---- 承認待ち(設計書 §12)----

  async queueWrite(input: {
    connectionId: string | null;
    operation: string;
    payload: Record<string, unknown>;
    itemId: string | null;
  }): Promise<PendingWriteRow> {
    const rows = await this.db
      .insert(schema.pendingWrites)
      .values({
        userId: this.userId,
        connectionId: input.connectionId,
        operation: input.operation,
        payload: input.payload,
        itemId: input.itemId,
      })
      .returning();
    return rows[0]!;
  }

  async listPending(): Promise<PendingWriteRow[]> {
    return this.db
      .select()
      .from(schema.pendingWrites)
      .where(this.owned(schema.pendingWrites, eq(schema.pendingWrites.status, "pending")))
      .orderBy(desc(schema.pendingWrites.createdAt));
  }

  async findPending(id: string): Promise<PendingWriteRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.pendingWrites)
      .where(
        this.owned(
          schema.pendingWrites,
          eq(schema.pendingWrites.id, id),
          eq(schema.pendingWrites.status, "pending"),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async resolvePending(id: string, status: "approved" | "rejected"): Promise<void> {
    await this.db
      .update(schema.pendingWrites)
      .set({ status, resolvedAt: new Date() })
      .where(this.owned(schema.pendingWrites, eq(schema.pendingWrites.id, id)))
      .returning({ id: schema.pendingWrites.id });
  }

  /** 72 時間放置されたものを失効させる(cleanup ジョブ) */
  async expireStale(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(schema.pendingWrites)
      .set({ status: "expired", resolvedAt: now })
      .where(
        and(
          eq(schema.pendingWrites.status, "pending"),
          lt(schema.pendingWrites.createdAt, new Date(now.getTime() - PENDING_WRITE_TTL_MS)),
        ),
      )
      .returning({ id: schema.pendingWrites.id });
    return rows.length;
  }
}
