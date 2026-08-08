/**
 * AI 推定の受け口(設計書 §5, §13)。
 *
 * 推定は 2 経路ある:
 *   1. **端末(Apple Foundation Models)** — 無料・オンデバイス。対応端末のみ
 *   2. **サーバー(Claude)** — 端末が付けなかったものの取りこぼしを拾う
 *
 * どちらを通っても書き込み先は同じ `derived_contexts` で、
 * `generated_by` に**どちらが書いたか**が残る。これが無いと、
 * あとから品質を比べることも、世代を入れ替えることもできない。
 *
 * 絶対に守ること: **ここは User Context(note / intent / outcome)に触らない。**
 * 推定はいつでも捨てて作り直せるが、ユーザーが書いた言葉は取り戻せない。
 */
import { desc, eq, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { ContextRepo } from "../repos/context-repo.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { ScopedRepo } from "../scoped-repo.js";
import { itemTypeSchema } from "../types.js";

/** 端末が推定した内容。サーバー側(EnrichResult)と同じ語彙に揃える */
export const deviceEnrichmentSchema = z.object({
  type: itemTypeSchema.optional(),
  category: z.string().max(64).optional(),
  topics: z.array(z.string().max(64)).max(8).optional(),
  entities: z.array(z.string().max(128)).max(12).optional(),
  place: z
    .object({
      name: z.string().max(200).nullable(),
      area: z.string().max(120).nullable(),
    })
    .nullable()
    .optional(),
  brand: z.string().max(120).nullable().optional(),
  summary: z.string().max(600).optional(),
  keywords: z.array(z.string().max(48)).max(12).optional(),
  /** 端末側のモデル識別子。`generated_by` に埋めて出所を残す */
  modelId: z.string().max(120),
});
export type DeviceEnrichment = z.infer<typeof deviceEnrichmentSchema>;

/** 端末が推定するために必要な材料。**ユーザーの言葉は入れない** */
export interface EnrichmentCandidate {
  itemId: string;
  title: string | null;
  description: string | null;
  excerpt: string | null;
  url: string | null;
  siteName: string | null;
}

/** 端末側パイプラインの版。サーバー側(enrich-v1)と区別する */
export const DEVICE_PIPELINE_VERSION = "device-v1";

export class EnrichmentService extends ScopedRepo {
  constructor(db: Database, userId: string) {
    super(db, userId);
  }

  /**
   * まだ推定が付いていないアイテム。端末はこれを取りに来る。
   *
   * メタデータ取得(`fetch_metadata`)が終わったものだけを返す。
   * タイトルも説明も無い状態で推定させても、何も出てこない。
   */
  async pending(limit = 20): Promise<EnrichmentCandidate[]> {
    const rows = await this.db
      .select({
        itemId: schema.savedItems.id,
        rawTitle: schema.sourceContexts.rawTitle,
        rawText: schema.sourceContexts.rawText,
        originalUrl: schema.sourceContexts.originalUrl,
        metadata: schema.sourceContexts.metadata,
        displayTitle: schema.savedItems.displayTitle,
      })
      .from(schema.savedItems)
      .innerJoin(
        schema.sourceContexts,
        eq(schema.sourceContexts.itemId, schema.savedItems.id),
      )
      .where(
        this.alive(
          schema.savedItems,
          // 1 件でも推定が付いていれば対象外(端末とサーバーで二重に走らせない)
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(schema.derivedContexts)
              .where(eq(schema.derivedContexts.itemId, schema.savedItems.id)),
          ),
        ),
      )
      .orderBy(desc(schema.savedItems.createdAt))
      .limit(limit);

    return rows.map((row) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      return {
        itemId: row.itemId,
        title: row.displayTitle ?? row.rawTitle,
        description: asString(metadata["description"]),
        excerpt: (asString(metadata["excerpt"]) ?? row.rawText)?.slice(0, 2000) ?? null,
        url: row.originalUrl,
        siteName: asString(metadata["siteName"]),
      };
    });
  }

  /**
   * 端末が出した推定を取り込む。
   *
   * `type` だけは SavedItem 本体も訂正する(保存時の推定は暫定なので)。
   * ただし**ユーザーが触ったフィールドには一切書かない**。
   */
  async applyFromDevice(itemId: string, input: DeviceEnrichment): Promise<void> {
    const items = new SavedItemRepo(this.db, this.userId);
    const item = await items.findById(itemId);
    if (!item || item.deletedAt) throw AppError.notFound("item_not_found", itemId);

    const contexts = new ContextRepo(this.db, this.userId);
    const generatedBy = `${input.modelId}/${DEVICE_PIPELINE_VERSION}`;

    await contexts.putDerived(itemId, generatedBy, {
      category: input.category,
      topics: input.topics,
      entities: input.entities,
      place: input.place,
      brand: input.brand,
      summary: input.summary,
      keywords: input.keywords,
    });

    if (input.type && input.type !== item.type) {
      await items.update(itemId, { type: input.type });
    }

    // 推定語が検索に載るように貼り直す
    await contexts.refreshSearchText(itemId);
  }

  /** 既に推定が付いているか。サーバー側のジョブが二度手間を避けるために見る */
  async hasDerived(itemId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(schema.derivedContexts)
      .where(eq(schema.derivedContexts.itemId, itemId))
      .limit(1);
    return row !== undefined;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
