import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";
import { safeSmartCondition } from "../services/smart-collection.js";
import type { CollectionDto } from "../types.js";

type CollectionRow = typeof schema.collections.$inferSelect;

export function toCollectionDto(row: CollectionRow, itemCount = 0): CollectionDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === "smart" ? "smart" : "manual",
    itemCount,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

export class CollectionRepo extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  async create(input: {
    id: string;
    name: string;
    kind?: "manual" | "smart";
    smartRule?: unknown;
  }): Promise<CollectionRow> {
    const rows = await this.db
      .insert(schema.collections)
      .values({
        id: input.id,
        userId: this.userId,
        name: input.name,
        kind: input.kind ?? "manual",
        smartRule: input.smartRule ?? null,
      })
      .onConflictDoNothing({ target: schema.collections.id })
      .returning();

    const created = rows[0];
    if (created) return created;

    const existing = await this.findById(input.id);
    if (!existing) throw new Error(`collection ${input.id} is not accessible`);
    return existing;
  }

  async findById(id: string): Promise<CollectionRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.collections)
      .where(this.owned(schema.collections, eq(schema.collections.id, id)))
      .limit(1);
    return rows[0];
  }

  async findByName(name: string): Promise<CollectionRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.collections)
      .where(this.alive(schema.collections, eq(schema.collections.name, name)))
      .limit(1);
    return rows[0];
  }

  async rename(id: string, name: string): Promise<CollectionRow | undefined> {
    const rows = await this.db
      .update(schema.collections)
      .set({ name, updatedAt: new Date() })
      .where(this.alive(schema.collections, eq(schema.collections.id, id)))
      .returning();
    return rows[0];
  }

  async softDelete(id: string): Promise<boolean> {
    const now = new Date();
    const rows = await this.db
      .update(schema.collections)
      .set({ deletedAt: now, updatedAt: now })
      .where(this.alive(schema.collections, eq(schema.collections.id, id)))
      .returning({ id: schema.collections.id });
    return rows.length > 0;
  }

  /**
   * 件数つきの一覧。ライブラリ画面がこれ 1 本で描ける。
   *
   * smart は都度評価する(設計書 §7.2「実体化しない」)。件数だけキャッシュすると
   * 「3件と出ているのに開くと 5 件」という一番分かりにくい壊れ方をする。
   */
  async listWithCounts(): Promise<CollectionDto[]> {
    const rows = await this.db
      .select()
      .from(schema.collections)
      .where(this.alive(schema.collections))
      .orderBy(asc(schema.collections.sortOrder), asc(schema.collections.createdAt));

    // 件数は相関サブクエリではなく別クエリ + JS 側の突き合わせにする。
    // sql`` の中に ${schema.collections.id} を書くと、テーブル文脈が無いため
    // 修飾なしの "id" に展開され、別テーブルの id と突き合わされて常に 0 になる
    // (この形で実際に壊れていた)。
    const counts = await this.manualCounts();

    return Promise.all(
      rows.map(async (row) => {
        if (row.kind !== "smart") return toCollectionDto(row, counts.get(row.id) ?? 0);
        return toCollectionDto(row, await this.countSmart(row.smartRule));
      }),
    );
  }

  /** manual コレクションの件数を 1 クエリでまとめて数える */
  private async manualCounts(): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        collectionId: schema.collectionItems.collectionId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.collectionItems)
      .innerJoin(schema.savedItems, eq(schema.savedItems.id, schema.collectionItems.itemId))
      .innerJoin(
        schema.collections,
        eq(schema.collections.id, schema.collectionItems.collectionId),
      )
      .where(this.alive(schema.savedItems))
      .groupBy(schema.collectionItems.collectionId);

    return new Map(rows.map((row) => [row.collectionId, row.count]));
  }

  private async countSmart(smartRule: unknown): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, safeSmartCondition(smartRule)));
    return row?.count ?? 0;
  }

  /**
   * コレクションに入っているアイテムの id。manual と smart のどちらでも同じ形で返す。
   * 呼び出し側が kind を意識しなくて済むように、分岐はここに閉じる。
   */
  async listItems(collectionId: string, limit = 200): Promise<string[]> {
    const collection = await this.findById(collectionId);
    if (!collection || collection.deletedAt) return [];

    if (collection.kind === "smart") {
      const rows = await this.db
        .select({ id: schema.savedItems.id })
        .from(schema.savedItems)
        .where(this.alive(schema.savedItems, safeSmartCondition(collection.smartRule)))
        .orderBy(desc(schema.savedItems.createdAt))
        .limit(limit);
      return rows.map((r) => r.id);
    }

    const rows = await this.db
      .select({ itemId: schema.collectionItems.itemId })
      .from(schema.collectionItems)
      .innerJoin(schema.savedItems, eq(schema.savedItems.id, schema.collectionItems.itemId))
      .where(this.alive(schema.savedItems, eq(schema.collectionItems.collectionId, collectionId)))
      .orderBy(desc(schema.collectionItems.addedAt))
      .limit(limit);
    return rows.map((r) => r.itemId);
  }

  /** smart のルール差し替え */
  async updateRule(id: string, smartRule: unknown): Promise<CollectionRow | undefined> {
    const rows = await this.db
      .update(schema.collections)
      .set({ smartRule, updatedAt: new Date() })
      .where(this.alive(schema.collections, eq(schema.collections.id, id)))
      .returning();
    return rows[0];
  }

  async listChangedSince(
    since: { updatedAt: Date; id: string } | null,
    limit: number,
  ): Promise<CollectionRow[]> {
    const cursorCondition = since
      ? or(
          gt(schema.collections.updatedAt, since.updatedAt),
          and(
            eq(schema.collections.updatedAt, since.updatedAt),
            gt(schema.collections.id, since.id),
          ),
        )
      : undefined;

    return this.db
      .select()
      .from(schema.collections)
      .where(this.owned(schema.collections, cursorCondition))
      .orderBy(asc(schema.collections.updatedAt), asc(schema.collections.id))
      .limit(limit);
  }

  /** アイテムの所属追加。誰が追加したか(user / ai / import)を残す */
  async addItem(
    collectionId: string,
    itemId: string,
    addedBy: "user" | "ai" | "import" = "user",
  ): Promise<void> {
    // 所有権チェック: どちらもこのユーザーのものであることを確認してから紐づける
    const [collection, item] = await Promise.all([
      this.findById(collectionId),
      this.db
        .select({ id: schema.savedItems.id })
        .from(schema.savedItems)
        .where(this.owned(schema.savedItems, eq(schema.savedItems.id, itemId)))
        .limit(1),
    ]);
    if (!collection || item.length === 0) return;

    await this.db
      .insert(schema.collectionItems)
      .values({ collectionId, itemId, addedBy })
      .onConflictDoNothing();
  }

  async removeItem(collectionId: string, itemId: string): Promise<void> {
    const collection = await this.findById(collectionId);
    if (!collection) return;
    await this.db
      .delete(schema.collectionItems)
      .where(
        and(
          eq(schema.collectionItems.collectionId, collectionId),
          eq(schema.collectionItems.itemId, itemId),
        ),
      );
  }

  /** scope_token の解決などで使う。smart も含めて「今このコレクションにあるもの」 */
  async itemIdsIn(collectionId: string): Promise<string[]> {
    return this.listItems(collectionId, 1000);
  }

  /** アイテムの行そのものが欲しいとき(コレクション詳細画面) */
  async itemRowsIn(collectionId: string, limit = 200) {
    const ids = await this.listItems(collectionId, limit);
    if (ids.length === 0) return [];

    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, inArray(schema.savedItems.id, ids)));

    // listItems の並び(新しい順)を保つ。in 句は順序を保証しない
    const order = new Map(ids.map((id, index) => [id, index]));
    return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
}
