/**
 * Source / Derived Context と Embedding のデータアクセス(設計書 §5)。
 *
 * item_id 経由なので、必ず「そのアイテムがこのユーザーのものか」を先に確かめること。
 * ここでは savedItems との join で user スコープを効かせる。
 */
import { and, eq, sql } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";

type SourceContextRow = typeof schema.sourceContexts.$inferSelect;
type DerivedContextRow = typeof schema.derivedContexts.$inferSelect;

export class ContextRepo extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  /** このユーザーのアイテムであることを確認する。false なら以降の書き込みをしない */
  private async owns(itemId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: schema.savedItems.id })
      .from(schema.savedItems)
      .where(this.owned(schema.savedItems, eq(schema.savedItems.id, itemId)))
      .limit(1);
    return rows.length > 0;
  }

  async getSource(itemId: string): Promise<SourceContextRow | undefined> {
    if (!(await this.owns(itemId))) return undefined;
    const rows = await this.db
      .select()
      .from(schema.sourceContexts)
      .where(eq(schema.sourceContexts.itemId, itemId))
      .limit(1);
    return rows[0];
  }

  /** 取得したメタデータを Source Context に追記する。生データは消さない */
  async mergeSourceMetadata(
    itemId: string,
    metadata: Record<string, unknown>,
    fields: { contentType?: string | null } = {},
  ): Promise<void> {
    if (!(await this.owns(itemId))) return;
    await this.db
      .update(schema.sourceContexts)
      .set({
        metadata: sql`${schema.sourceContexts.metadata} || ${JSON.stringify(metadata)}::jsonb`,
        ...(fields.contentType !== undefined ? { contentType: fields.contentType } : {}),
      })
      .where(eq(schema.sourceContexts.itemId, itemId));
  }

  async listDerived(itemId: string): Promise<DerivedContextRow[]> {
    if (!(await this.owns(itemId))) return [];
    return this.db
      .select()
      .from(schema.derivedContexts)
      .where(eq(schema.derivedContexts.itemId, itemId));
  }

  /**
   * Derived Context の書き込み。同じ (item, kind, generatedBy) は上書きする。
   * パイプラインを更新したら generatedBy が変わり、新しい世代として並ぶ。
   */
  async putDerived(
    itemId: string,
    generatedBy: string,
    values: Record<string, unknown>,
  ): Promise<void> {
    if (!(await this.owns(itemId))) return;

    const rows = Object.entries(values)
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([kind, value]) => ({ itemId, kind, value, generatedBy }));
    if (rows.length === 0) return;

    await this.db
      .insert(schema.derivedContexts)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          schema.derivedContexts.itemId,
          schema.derivedContexts.kind,
          schema.derivedContexts.generatedBy,
        ],
        set: { value: sql`excluded.value`, createdAt: sql`now()` },
      });
  }

  /** 古い世代の Derived Context を掃除する(再 enrich 後に呼ぶ) */
  async deleteDerivedExcept(itemId: string, keepGeneratedBy: string): Promise<void> {
    if (!(await this.owns(itemId))) return;
    await this.db
      .delete(schema.derivedContexts)
      .where(
        and(
          eq(schema.derivedContexts.itemId, itemId),
          sql`${schema.derivedContexts.generatedBy} <> ${keepGeneratedBy}`,
        ),
      );
  }

  /**
   * 語彙検索用の search_text を組み直す(設計書 §8)。
   *
   * ユーザー入力(title_override / note / intent)と Source / Derived を 1 本に束ねる。
   * 検索の対象としては混ぜてよい — 分離が必要なのは「AI に見せるとき」であって、
   * 「引っかける index」ではないため。
   *
   * SQL 1 文で完結させているのは、アプリ側で読んで書き戻すと
   * 並行する enrich と patch が互いの結果を踏むため。
   */
  async refreshSearchText(itemId: string): Promise<void> {
    if (!(await this.owns(itemId))) return;

    await this.db.execute(sql`
      update saved_items si
      set search_text = nullif(trim(concat_ws(' ',
        si.display_title,
        si.title_override,
        si.note,
        si.intent,
        sc.raw_title,
        left(coalesce(sc.raw_text, ''), 4000),
        sc.metadata ->> 'description',
        left(coalesce(sc.metadata ->> 'excerpt', ''), 4000),
        derived.text
      )), '')
      from (select 1) as _
      left join source_contexts sc on sc.item_id = ${itemId}
      left join lateral (
        select string_agg(
          case jsonb_typeof(dc.value)
            when 'string' then dc.value #>> '{}'
            when 'array'  then (select string_agg(elem #>> '{}', ' ')
                                from jsonb_array_elements(dc.value) elem
                                where jsonb_typeof(elem) = 'string')
            when 'object' then concat_ws(' ', dc.value ->> 'name', dc.value ->> 'area')
            else null
          end, ' ') as text
        from derived_contexts dc
        where dc.item_id = ${itemId}
      ) derived on true
      where si.id = ${itemId}
    `);
  }

  /** どの field の embedding が生成済みかを返す(検索の準備状況の確認とテスト用) */
  async listEmbeddingFields(itemId: string): Promise<string[]> {
    if (!(await this.owns(itemId))) return [];
    const rows = await this.db
      .select({ field: schema.embeddings.field })
      .from(schema.embeddings)
      .where(eq(schema.embeddings.itemId, itemId));
    return rows.map((row) => row.field);
  }

  async putEmbedding(
    itemId: string,
    field: "content" | "user_context",
    model: string,
    vector: number[],
  ): Promise<void> {
    if (!(await this.owns(itemId))) return;
    await this.db
      .insert(schema.embeddings)
      .values({ itemId, field, model, vector })
      .onConflictDoUpdate({
        target: [schema.embeddings.itemId, schema.embeddings.field],
        set: { vector: sql`excluded.vector`, model: sql`excluded.model`, createdAt: sql`now()` },
      });
  }
}
