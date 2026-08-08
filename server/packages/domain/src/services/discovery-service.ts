/**
 * 再発見(Rediscover)と関連アイテム(Related)— 設計書 §7.3。
 *
 * どちらも「ユーザーに探させない」ための機能なので、
 * 設定や操作を増やさず、保存物の分布から自動で出す。
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";
import { toSavedItemDto } from "../repos/saved-item-repo.js";
import type { SavedItemDto } from "../types.js";

/** これより新しいものは「まだ覚えている」とみなして再発見に出さない */
const REDISCOVERY_MIN_AGE_DAYS = 14;

export class DiscoveryService extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  /**
   * 再発見の候補。
   * 日付をシードにした決定的な並びにするので、同じ日に何度開いても同じ顔ぶれになる
   * (更新のたびに入れ替わると「見た気がするのに消えた」という体験になる)。
   */
  async rediscover(limit = 4, today = new Date()): Promise<SavedItemDto[]> {
    const cutoff = new Date(today.getTime() - REDISCOVERY_MIN_AGE_DAYS * 86_400_000);
    const seed = `${today.getUTCFullYear()}-${today.getUTCMonth()}-${today.getUTCDate()}`;

    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(
        this.alive(
          schema.savedItems,
          eq(schema.savedItems.status, "saved"),
          isNull(schema.savedItems.archivedAt),
          sql`${schema.savedItems.createdAt} < ${cutoff.toISOString()}::timestamptz`,
        ),
      )
      // 古いものほど出やすくしつつ、日替わりのシードで散らす
      .orderBy(
        sql`md5(${schema.savedItems.id}::text || ${seed}) asc`,
      )
      .limit(limit);

    return rows.map(toSavedItemDto);
  }

  /**
   * 関連アイテム。embedding の近傍を基本に、同じ場所・ブランドを持つものを優先する。
   * embedding がまだ無いアイテムでは、Derived Context の一致だけで出す。
   */
  async related(itemId: string, limit = 5): Promise<SavedItemDto[]> {
    const target = await this.db
      .select({ id: schema.savedItems.id })
      .from(schema.savedItems)
      .where(this.alive(schema.savedItems, eq(schema.savedItems.id, itemId)))
      .limit(1);
    if (target.length === 0) return [];

    const neighbours = await this.db
      .select({
        id: schema.savedItems.id,
        distance: sql<number>`min(target.vector <=> ${schema.embeddings.vector})`,
      })
      .from(schema.embeddings)
      .innerJoin(schema.savedItems, eq(schema.savedItems.id, schema.embeddings.itemId))
      .innerJoin(
        sql`(select vector from embeddings where item_id = ${itemId} and field = 'content') as target`,
        sql`true`,
      )
      .where(
        this.alive(
          schema.savedItems,
          ne(schema.savedItems.id, itemId),
          isNull(schema.savedItems.archivedAt),
        ),
      )
      .groupBy(schema.savedItems.id)
      .orderBy(sql`2 asc`)
      .limit(limit);

    if (neighbours.length === 0) return this.relatedByDerived(itemId, limit);

    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(
        this.owned(
          schema.savedItems,
          inArray(schema.savedItems.id, neighbours.map((n) => n.id)),
        ),
      );

    const order = new Map(neighbours.map((n, index) => [n.id, index]));
    return rows
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map(toSavedItemDto);
  }

  /** embedding が無いときの代替。同じ場所・ブランドの推定値でつなぐ */
  private async relatedByDerived(itemId: string, limit: number): Promise<SavedItemDto[]> {
    const rows = await this.db
      .select({ item: schema.savedItems })
      .from(schema.savedItems)
      .innerJoin(schema.derivedContexts, eq(schema.derivedContexts.itemId, schema.savedItems.id))
      .where(
        and(
          this.alive(schema.savedItems, ne(schema.savedItems.id, itemId)),
          inArray(schema.derivedContexts.kind, ["place", "brand", "category"]),
          sql`${schema.derivedContexts.value} in (
            select value from derived_contexts
            where item_id = ${itemId} and kind in ('place','brand','category')
          )`,
        ),
      )
      .limit(limit);

    const seen = new Set<string>();
    return rows
      .filter(({ item }) => (seen.has(item.id) ? false : seen.add(item.id)))
      .map(({ item }) => toSavedItemDto(item));
  }
}
