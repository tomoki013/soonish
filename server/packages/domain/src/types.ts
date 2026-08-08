/**
 * API・MCP・iOS が共有するデータ表現(設計書 §5)。
 *
 * 最重要の約束: **ユーザーが入力したもの(userContext)と AI が推定したもの(aiInferred)を
 * キー名レベルで分離する。** AI が「推定値をユーザーの発言として扱う」ことを構造的に防ぐ。
 *
 * nullable なフィールドは optional(`?`)ではなく `| null` で表す。DB のカラムと 1:1 に
 * 対応させ、`exactOptionalPropertyTypes` 下での「未指定」と「明示的な null」の混同を避けるため。
 */
import { z } from "zod";

export const ITEM_TYPES = [
  "url",
  "place",
  "article",
  "product",
  "recipe",
  "video",
  "post",
  "image",
  "text",
  "idea",
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_STATUSES = ["saved", "planned", "done"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const INTENTS = [
  "want_to_go",
  "date_candidate",
  "travel_candidate",
  "read_later",
  "study",
  "reference",
  "want_to_buy",
  "compare",
  "gift_candidate",
  "design_reference",
  "try_cooking",
  "other",
] as const;
export type Intent = (typeof INTENTS)[number];

export const OUTCOMES = ["loved", "good", "ok", "not_for_me"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const itemTypeSchema = z.enum(ITEM_TYPES);
export const itemStatusSchema = z.enum(ITEM_STATUSES);
export const intentSchema = z.enum(INTENTS);
export const outcomeSchema = z.enum(OUTCOMES);

// ============================================================
// 出力 DTO
// ============================================================

/** ユーザー自身が明示した情報。AI はここを書き換えない */
export interface UserContextDto {
  titleOverride: string | null;
  note: string | null;
  intent: Intent | null;
  outcome: Outcome | null;
}

/** AI が推定した情報。ユーザーの発言として扱ってはいけない */
export interface AiInferredDto {
  category?: string;
  topics?: string[];
  entities?: string[];
  place?: { name?: string; area?: string };
  brand?: string;
  summary?: string;
  keywords?: string[];
  /** AI が推定した値であることを LLM 側に明示するためのラベル */
  confidenceNote: string;
}

export interface SavedItemDto {
  id: string;
  type: ItemType;
  status: ItemStatus;
  userContext: UserContextDto;
  displayTitle: string | null;
  displayImage: string | null;
  canonicalUrl: string | null;
  sourceService: string | null;
  plannedAt: string | null;
  doneAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** tombstone。null でなければクライアントはローカルから削除する */
  deletedAt: string | null;
}

/** 詳細取得のときだけ AI 推定値を添える(一覧では返さない = トークン節約) */
export interface SavedItemDetailDto extends SavedItemDto {
  aiInferred: AiInferredDto | null;
  originalUrl: string | null;
  relatedItems: SavedItemDto[];
}

export interface CollectionDto {
  id: string;
  name: string;
  kind: "manual" | "smart";
  itemCount: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

// ============================================================
// 入力スキーマ
// ============================================================

/** どこから来た保存か。provenance として SourceContext に永続化する */
export const saveSourceSchema = z.object({
  method: z.enum(["share_ext", "app", "import", "ai"]),
  /** 'instagram' | 'x' | 'safari' | ... 判別できたときだけ */
  service: z.string().max(64).optional(),
});
export type SaveSource = z.infer<typeof saveSourceSchema>;

/**
 * 保存リクエスト。
 * id はクライアント生成(オフライン保存と再送の冪等性。設計書 §3.4)。
 * url / text / title のどれか 1 つでもあればよく、必須入力はゼロ。
 */
export const saveItemInputSchema = z
  .object({
    id: z.string().uuid(),
    type: itemTypeSchema.optional(),
    url: z.string().max(4096).optional(),
    text: z.string().max(50_000).optional(),
    title: z.string().max(1024).optional(),
    note: z.string().max(10_000).optional(),
    intent: intentSchema.optional(),
    collectionId: z.string().uuid().optional(),
    capturedAt: z.string().datetime().optional(),
    source: saveSourceSchema,
    /** Import 経由のときの provider 側 ID(重複検出に使う) */
    originalId: z.string().max(256).optional(),
  })
  .refine((v) => Boolean(v.url ?? v.text ?? v.title), {
    message: "url / text / title のいずれかが必要です",
  });
export type SaveItemInput = z.infer<typeof saveItemInputSchema>;

/** 部分更新。省略したフィールドは変更しない。null を渡すと明示的にクリアする */
export const patchItemInputSchema = z.object({
  titleOverride: z.string().max(1024).nullable().optional(),
  note: z.string().max(10_000).nullable().optional(),
  intent: intentSchema.nullable().optional(),
  outcome: outcomeSchema.nullable().optional(),
  status: itemStatusSchema.optional(),
  plannedAt: z.string().datetime().nullable().optional(),
  archived: z.boolean().optional(),
});
export type PatchItemInput = z.infer<typeof patchItemInputSchema>;

export const syncQuerySchema = z.object({
  since: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type SyncQuery = z.infer<typeof syncQuerySchema>;

export interface SyncResult {
  items: SavedItemDto[];
  collections: CollectionDto[];
  /** 次回の since に渡す値 */
  cursor: string;
  hasMore: boolean;
}
