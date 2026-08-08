/**
 * SavedItem のデータアクセス。すべて ScopedRepo 経由で user_id が強制される(設計書 §14)。
 */
import { and, asc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";
import type { ItemStatus, ItemType, SavedItemDto } from "../types.js";

type SavedItemRow = typeof schema.savedItems.$inferSelect;

/** DB 行 → API 表現。ユーザー入力と AI 推定を分離した形にする(設計書 §5) */
export function toSavedItemDto(row: SavedItemRow): SavedItemDto {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    userContext: {
      titleOverride: row.titleOverride,
      note: row.note,
      intent: (row.intent as SavedItemDto["userContext"]["intent"]) ?? null,
      outcome: (row.outcome as SavedItemDto["userContext"]["outcome"]) ?? null,
    },
    displayTitle: row.displayTitle,
    displayImage: row.displayImage,
    canonicalUrl: row.canonicalUrl,
    sourceService: row.sourceService,
    plannedAt: row.plannedAt?.toISOString() ?? null,
    doneAt: row.doneAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

export interface InsertSavedItem {
  id: string;
  type: ItemType;
  note?: string | null;
  intent?: string | null;
  displayTitle?: string | null;
  canonicalUrl?: string | null;
  sourceService?: string | null;
  dedupeKey?: string | null;
  createdAt?: Date;
}

export interface UpdateSavedItem {
  /** enrich が保存時の暫定推定を訂正するときに使う(§13) */
  type?: ItemType;
  titleOverride?: string | null;
  note?: string | null;
  intent?: string | null;
  outcome?: string | null;
  status?: ItemStatus;
  plannedAt?: Date | null;
  doneAt?: Date | null;
  archivedAt?: Date | null;
  displayTitle?: string | null;
  displayImage?: string | null;
  canonicalUrl?: string | null;
  sourceService?: string | null;
  dedupeKey?: string | null;
}

export interface ListItemsOptions {
  limit?: number;
  status?: ItemStatus;
  includeArchived?: boolean;
}

export class SavedItemRepo extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  /**
   * クライアント生成 UUID による冪等な作成。
   * 同じ id で再送されても重複を作らず、既存行を返す(Share Extension の再送対策)。
   * 既存行のユーザー入力は上書きしない。
   */
  async insertIfAbsent(input: InsertSavedItem): Promise<{ row: SavedItemRow; created: boolean }> {
    const inserted = await this.db
      .insert(schema.savedItems)
      .values({
        id: input.id,
        userId: this.userId,
        type: input.type,
        note: input.note ?? null,
        intent: input.intent ?? null,
        displayTitle: input.displayTitle ?? null,
        canonicalUrl: input.canonicalUrl ?? null,
        sourceService: input.sourceService ?? null,
        dedupeKey: input.dedupeKey ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .onConflictDoNothing({ target: schema.savedItems.id })
      .returning();

    const first = inserted[0];
    if (first) return { row: first, created: true };

    const existing = await this.findById(input.id);
    if (!existing) {
      // id が他ユーザーのものだった場合。存在は伏せて「作れなかった」として扱う
      throw new Error(`item ${input.id} is not accessible`);
    }
    return { row: existing, created: false };
  }

  async findById(id: string): Promise<SavedItemRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(this.owned(schema.savedItems, eq(schema.savedItems.id, id)))
      .limit(1);
    return rows[0];
  }

  /** dedupe キーが一致する生存アイテム。Import と AI write-back の重複防止に使う(設計書 §9.4) */
  async findByDedupeKey(dedupeKey: string): Promise<SavedItemRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, eq(schema.savedItems.dedupeKey, dedupeKey)))
      .limit(1);
    return rows[0];
  }

  /**
   * 与えたキーのうち、既に存在するものだけを返す。
   * Import のプレビューで数千件を 1 往復で数えるために使う
   * (1 件ずつ findByDedupeKey を呼ぶと件数分のクエリになる)。
   */
  async existingDedupeKeys(keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();

    const found = new Set<string>();
    // プレースホルダ上限に当たらないよう分割する
    const CHUNK = 1000;
    for (let i = 0; i < keys.length; i += CHUNK) {
      const chunk = keys.slice(i, i + CHUNK);
      const rows = await this.db
        .select({ dedupeKey: schema.savedItems.dedupeKey })
        .from(schema.savedItems)
        .where(this.alive(schema.savedItems, inArray(schema.savedItems.dedupeKey, chunk)));
      for (const row of rows) if (row.dedupeKey) found.add(row.dedupeKey);
    }
    return found;
  }

  async update(id: string, patch: UpdateSavedItem): Promise<SavedItemRow | undefined> {
    const rows = await this.db
      .update(schema.savedItems)
      .set({ ...patch, updatedAt: new Date() })
      .where(this.alive(schema.savedItems, eq(schema.savedItems.id, id)))
      .returning();
    return rows[0];
  }

  /** tombstone を立てるだけ。差分同期でクライアントに削除を伝えるため物理削除しない */
  async softDelete(id: string): Promise<boolean> {
    const now = new Date();
    const rows = await this.db
      .update(schema.savedItems)
      .set({ deletedAt: now, updatedAt: now })
      .where(this.alive(schema.savedItems, eq(schema.savedItems.id, id)))
      .returning({ id: schema.savedItems.id });
    return rows.length > 0;
  }

  async list(options: ListItemsOptions = {}): Promise<SavedItemRow[]> {
    const conditions = [
      options.status ? eq(schema.savedItems.status, options.status) : undefined,
      options.includeArchived ? undefined : isNull(schema.savedItems.archivedAt),
    ];
    return this.db
      .select()
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, ...conditions))
      .orderBy(sql`${schema.savedItems.createdAt} desc`)
      .limit(options.limit ?? 50);
  }

  async findManyByIds(ids: string[]): Promise<SavedItemRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, inArray(schema.savedItems.id, ids)));
  }

  /**
   * 差分同期。(updated_at, id) の複合カーソルで安定した順序を保つ。
   * updated_at だけだと同一ミリ秒の行を取りこぼす/重複させるため。
   */
  async listChangedSince(
    since: { updatedAt: Date; id: string } | null,
    limit: number,
  ): Promise<SavedItemRow[]> {
    const cursorCondition = since
      ? or(
          gt(schema.savedItems.updatedAt, since.updatedAt),
          and(eq(schema.savedItems.updatedAt, since.updatedAt), gt(schema.savedItems.id, since.id)),
        )
      : undefined;

    // tombstone も返す必要があるので alive() ではなく owned() を使う
    return this.db
      .select()
      .from(schema.savedItems)
      .where(this.owned(schema.savedItems, cursorCondition))
      .orderBy(asc(schema.savedItems.updatedAt), asc(schema.savedItems.id))
      .limit(limit);
  }

  /** 再発見の候補(設計書 §7.3)。しばらく触っていない saved のものを浮かせる */
  async findRediscoveryCandidates(olderThan: Date, limit: number): Promise<SavedItemRow[]> {
    return this.db
      .select()
      .from(schema.savedItems)
      .where(
        this.alive(
          schema.savedItems,
          eq(schema.savedItems.status, "saved"),
          isNull(schema.savedItems.archivedAt),
          lt(schema.savedItems.createdAt, olderThan),
        ),
      )
      .orderBy(asc(schema.savedItems.updatedAt))
      .limit(limit);
  }

  async countSince(since: Date): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, gte(schema.savedItems.createdAt, since)));
    return rows[0]?.count ?? 0;
  }
}
