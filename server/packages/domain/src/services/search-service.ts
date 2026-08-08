/**
 * ハイブリッド検索(設計書 §8)。
 *
 * 語彙検索(PGroonga)とベクトル検索(pgvector)を別々に走らせ、
 * Reciprocal Rank Fusion(RRF)で融合する。RRF を選ぶ理由:
 *   - スコアの絶対値ではなく順位だけを使うので、2 つの尺度を正規化しなくてよい
 *   - 保存が数十件しかないユーザーでも破綻しない
 *
 * 自然文のクエリからは、先に構造フィルタ(サービス名・状態・意図)を抜いてから
 * 残りを検索にかける。「Instagram で保存した白っぽいカフェ」のようなクエリを
 * そのままベクトルに投げると、サービス名がノイズになるため。
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";
import { CollectionRepo } from "../repos/collection-repo.js";
import { toSavedItemDto } from "../repos/saved-item-repo.js";
import type { Intent, ItemStatus, ItemType, SavedItemDto } from "../types.js";

/** RRF の平滑化定数。小さいほど上位の順位を重く見る。60 は一般的な既定値 */
const RRF_K = 60;
/** 融合前に各手法から取る件数。最終的な件数より多めに取る */
const CANDIDATE_LIMIT = 50;

export interface SearchFilters {
  type?: ItemType;
  status?: ItemStatus;
  intent?: Intent;
  sourceService?: string;
  collectionId?: string;
  includeArchived?: boolean;
}

export interface SearchQuery {
  text: string;
  filters?: SearchFilters;
  limit?: number;
  /** 対象アイテムを明示的に絞る(scope_token 経由。設計書 §10.3) */
  itemIds?: string[];
}

export interface SearchHit {
  item: SavedItemDto;
  score: number;
  /** どちらの手法で拾えたか。デバッグと「なぜこれが出たか」の説明に使う */
  matchedBy: ("lexical" | "vector")[];
}

/** 検索クエリのベクトル化。実装は adapters 側 */
export interface QueryEmbedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** 自然文から抜き出せる構造フィルタ。抜けた分はクエリ文字列から取り除く */
export interface AnalyzedQuery {
  text: string;
  filters: SearchFilters;
}

const SERVICE_PATTERNS: [RegExp, string][] = [
  [/instagram|インスタ(グラム)?/i, "instagram"],
  [/\b(x|twitter)\b|ツイッター|エックス/i, "x"],
  [/youtube|ユーチューブ/i, "youtube"],
  [/tiktok|ティックトック/i, "tiktok"],
  [/reddit/i, "reddit"],
];

const INTENT_PATTERNS: [RegExp, Intent][] = [
  [/行きたく?て?|行きたい/, "want_to_go"],
  [/デート/, "date_candidate"],
  [/旅行/, "travel_candidate"],
  [/あとで読/, "read_later"],
  [/参考/, "reference"],
  [/欲し(い|くて)|買いたい/, "want_to_buy"],
  [/ギフト|贈り物|プレゼント/, "gift_candidate"],
  [/作りたい|作ってみたい/, "try_cooking"],
];

const STATUS_PATTERNS: [RegExp, ItemStatus][] = [
  [/行った|買った|読んだ|見た|作った|済み/, "done"],
  [/予定/, "planned"],
];

/**
 * 「保存する」という行為そのものを指す言い回し。検索語としては意味を持たない。
 * これを残したまま PGroonga に渡すと AND 条件が増えて何も当たらなくなる
 * (「Instagramで保存したカフェ」→「保存」を含む文書が無い)。
 */
const NOISE_PATTERNS: RegExp[] = [
  /(で|に|から)?保存(して(た|る|おいた)?|した|済み)?/g,
  /(前に|以前|たしか|確か|なんか|そういえば)/g,
  /(ために|ような|みたいな|っぽい)/g,
  /(もの|やつ)$/g,
];

/**
 * 規則ベースのクエリ解析。
 * v1 では LLM を呼ばない — 検索のたびに 1 往復増えるのは
 * 「0 taps to use」の体験に対して割に合わないため。
 */
export function analyzeQuery(raw: string): AnalyzedQuery {
  let text = raw;
  const filters: SearchFilters = {};

  for (const [pattern, service] of SERVICE_PATTERNS) {
    if (pattern.test(text)) {
      filters.sourceService = service;
      text = text.replace(pattern, " ");
      break;
    }
  }
  for (const [pattern, status] of STATUS_PATTERNS) {
    if (pattern.test(text)) {
      filters.status = status;
      break; // 状態語は検索語としても意味があるので text からは消さない
    }
  }
  for (const [pattern, intent] of INTENT_PATTERNS) {
    if (pattern.test(text)) {
      filters.intent = intent;
      break;
    }
  }

  for (const pattern of NOISE_PATTERNS) {
    text = text.replace(pattern, " ");
  }

  const cleaned = text.replace(/\s+/g, " ").trim();
  // 削りすぎて空になったら元のクエリに戻す(何も返らないより良い)
  return { text: cleaned.length > 0 ? cleaned : raw.trim(), filters };
}

export class SearchService extends ScopedRepo {
  constructor(
    db: Database,
    userId: string,
    private readonly embedder: QueryEmbedder | null,
  ) {
    super(db, userId);
  }

  async search(query: SearchQuery): Promise<SearchHit[]> {
    const limit = query.limit ?? 20;
    const analyzed = analyzeQuery(query.text);
    const filters = { ...analyzed.filters, ...query.filters };

    const scopedIds = await this.resolveScope(query, filters);
    if (scopedIds?.length === 0) return [];

    const [lexical, vector] = await Promise.all([
      this.lexicalSearch(analyzed.text, filters, scopedIds),
      this.vectorSearch(analyzed.text, filters, scopedIds),
    ]);

    return this.fuse(lexical, vector, limit);
  }

  /** コレクション指定や scope_token による対象限定。null は「全体」 */
  private async resolveScope(
    query: SearchQuery,
    filters: SearchFilters,
  ): Promise<string[] | null> {
    if (query.itemIds) return query.itemIds;
    if (!filters.collectionId) return null;

    // manual と smart の分岐は CollectionRepo に閉じている(設計書 §7.2)
    return new CollectionRepo(this.db, this.userId).itemIdsIn(filters.collectionId);
  }

  private baseConditions(filters: SearchFilters, scopedIds: string[] | null) {
    return [
      filters.type ? eq(schema.savedItems.type, filters.type) : undefined,
      filters.status ? eq(schema.savedItems.status, filters.status) : undefined,
      filters.intent ? eq(schema.savedItems.intent, filters.intent) : undefined,
      filters.sourceService
        ? eq(schema.savedItems.sourceService, filters.sourceService)
        : undefined,
      filters.includeArchived ? undefined : isNull(schema.savedItems.archivedAt),
      scopedIds ? inArray(schema.savedItems.id, scopedIds) : undefined,
    ];
  }

  /** PGroonga の全文検索。&@~ はクエリ構文(OR / - など)を解釈する */
  private async lexicalSearch(
    text: string,
    filters: SearchFilters,
    scopedIds: string[] | null,
  ): Promise<{ id: string; rank: number }[]> {
    if (text.trim().length === 0) return [];

    const rows = await this.db
      .select({
        id: schema.savedItems.id,
        score: sql<number>`pgroonga_score(${schema.savedItems}.tableoid, ${schema.savedItems}.ctid)`,
      })
      .from(schema.savedItems)
      .where(
        and(
          this.alive(schema.savedItems, ...this.baseConditions(filters, scopedIds)),
          sql`${schema.savedItems.searchText} &@~ ${text}`,
        ),
      )
      .orderBy(sql`2 desc`)
      .limit(CANDIDATE_LIMIT);

    return rows.map((row, index) => ({ id: row.id, rank: index + 1 }));
  }

  /** pgvector の cosine 近傍。content と user_context の両方を対象にする */
  private async vectorSearch(
    text: string,
    filters: SearchFilters,
    scopedIds: string[] | null,
  ): Promise<{ id: string; rank: number }[]> {
    if (!this.embedder || text.trim().length === 0) return [];

    const [queryVector] = await this.embedder.embed([text]);
    if (!queryVector) return [];
    const literal = `[${queryVector.join(",")}]`;

    const rows = await this.db
      .select({
        id: schema.savedItems.id,
        distance: sql<number>`min(${schema.embeddings.vector} <=> ${literal}::vector)`,
      })
      .from(schema.savedItems)
      .innerJoin(schema.embeddings, eq(schema.embeddings.itemId, schema.savedItems.id))
      .where(this.alive(schema.savedItems, ...this.baseConditions(filters, scopedIds)))
      .groupBy(schema.savedItems.id)
      .orderBy(sql`2 asc`)
      .limit(CANDIDATE_LIMIT);

    return rows.map((row, index) => ({ id: row.id, rank: index + 1 }));
  }

  /** Reciprocal Rank Fusion。順位だけを使うのでスコアの正規化が要らない */
  private async fuse(
    lexical: { id: string; rank: number }[],
    vector: { id: string; rank: number }[],
    limit: number,
  ): Promise<SearchHit[]> {
    const scores = new Map<string, { score: number; matchedBy: Set<"lexical" | "vector"> }>();

    const accumulate = (
      results: { id: string; rank: number }[],
      label: "lexical" | "vector",
    ): void => {
      for (const { id, rank } of results) {
        const entry = scores.get(id) ?? { score: 0, matchedBy: new Set<"lexical" | "vector">() };
        entry.score += 1 / (RRF_K + rank);
        entry.matchedBy.add(label);
        scores.set(id, entry);
      }
    };
    accumulate(lexical, "lexical");
    accumulate(vector, "vector");

    const ranked = [...scores.entries()]
      .sort(([, a], [, b]) => b.score - a.score)
      .slice(0, limit);
    if (ranked.length === 0) return [];

    const rows = await this.db
      .select()
      .from(schema.savedItems)
      .where(this.owned(schema.savedItems, inArray(schema.savedItems.id, ranked.map(([id]) => id))));
    const byId = new Map(rows.map((row) => [row.id, row]));

    return ranked
      .map(([id, entry]) => {
        const row = byId.get(id);
        if (!row) return null;
        return {
          item: toSavedItemDto(row),
          score: entry.score,
          matchedBy: [...entry.matchedBy],
        } satisfies SearchHit;
      })
      .filter((hit): hit is SearchHit => hit !== null);
  }
}
