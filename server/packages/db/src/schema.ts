/**
 * Soonish v1 データベーススキーマ
 *
 * 設計書: docs/soonish-v1-design.md §2
 *
 * 重要な不変条件:
 *  - すべての行は user_id でスコープされる(RLS + アプリ層の ScopedRepo で二重に強制)
 *  - User Context(ユーザーが明示した情報)と Derived Context(AI推定)は別テーブル。混ぜない
 *  - 削除は tombstone(deleted_at)。同期のため物理削除しない
 *  - timestamptz はすべて precision 3(ミリ秒)。Postgres の既定はマイクロ秒だが、
 *    JS の Date も Swift の Date(の JSON 表現)もミリ秒までしか持てない。
 *    既定のままだと差分同期のカーソルが往復で精度を落とし、同じ行を延々と返す
 *    (実際に統合テストで踏んだ)。表現できない精度は最初から持たせない。
 */
import { sql } from "drizzle-orm";
import {
  bigserial,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

/** feature_flags のグローバル既定行を表す番兵 UUID(NULL は PK に使えないため) */
export const GLOBAL_FLAG_USER_ID = "00000000-0000-0000-0000-000000000000";

/** Embedding の次元数。EmbeddingProvider を差し替える場合はマイグレーションが必要 */
export const EMBEDDING_DIMENSIONS = 1536;

// ============================================================
// Enums
// ============================================================

export const itemTypeEnum = pgEnum("item_type", [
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
]);

export const itemStatusEnum = pgEnum("item_status", ["saved", "planned", "done"]);

// ============================================================
// ユーザー / 認証
// ============================================================

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Sign in with Apple の subject */
  appleSub: text("apple_sub").notNull().unique(),
  email: text("email"),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  /** 退会。30日後に完全削除ジョブが走る(設計書 §14) */
  deletedAt: timestamp("deleted_at", { withTimezone: true, precision: 3 }),
});

/** Soonish Plus の権利状態(設計書 §17) */
export const entitlements = pgTable("entitlements", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** 'free' | 'plus' */
  plan: text("plan").notNull().default("free"),
  validUntil: timestamp("valid_until", { withTimezone: true, precision: 3 }),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
});

/** APNs 送信先(write-back の承認通知に使う) */
export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    apnsToken: text("apns_token").notNull(),
    /** 'sandbox' | 'production' */
    environment: text("environment").notNull().default("production"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("idx_devices_token").on(t.userId, t.apnsToken)],
);

// ============================================================
// SavedItem(コア)
// ============================================================

export const savedItems = pgTable(
  "saved_items",
  {
    /** クライアント生成 UUID。オフライン保存と再送の冪等性のためサーバーでは採番しない */
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: itemTypeEnum("type").notNull().default("url"),
    status: itemStatusEnum("status").notNull().default("saved"),

    // ---- User Context(ユーザーが明示した情報。AI は上書きしない)----
    titleOverride: text("title_override"),
    note: text("note"),
    /** 内部キー。設計書 §6 の enum 相当(表示文言はクライアント辞書) */
    intent: text("intent"),
    /** 'loved' | 'good' | 'ok' | 'not_for_me' */
    outcome: text("outcome"),
    plannedAt: timestamp("planned_at", { withTimezone: true, precision: 3 }),
    doneAt: timestamp("done_at", { withTimezone: true, precision: 3 }),
    /** status と直交。done のままアーカイブできる(設計書 §2.1) */
    archivedAt: timestamp("archived_at", { withTimezone: true, precision: 3 }),

    // ---- 表示用スナップショット(source/derived から昇格した非正規化)----
    displayTitle: text("display_title"),
    /** object storage のキー */
    displayImage: text("display_image"),
    canonicalUrl: text("canonical_url"),
    /** 'instagram' | 'x' | 'youtube' | 'web' | ... */
    sourceService: text("source_service"),

    // ---- 重複検出(設計書 §9.4)----
    dedupeKey: text("dedupe_key"),

    /**
     * 語彙検索用に、検索対象テキストを 1 本に束ねたもの(設計書 §8)。
     * タイトル・メモ・intent・本文抜粋・AI 推定キーワードを連結して worker が更新する。
     * 正規化を崩す非正規化だが、複数テーブルに PGroonga インデックスを張って
     * 実行時に join するより、この 1 列を引く方が単純で速い。
     */
    searchText: text("search_text"),

    // ---- 同期・監査 ----
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** tombstone。差分同期でクライアントに削除を伝えるため物理削除しない */
    deletedAt: timestamp("deleted_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [
    // 生存中のアイテムだけが重複判定の対象
    uniqueIndex("idx_items_dedupe")
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null and ${t.deletedAt} is null`),
    // GET /v1/sync のカーソル走査
    index("idx_items_user_updated").on(t.userId, t.updatedAt),
    index("idx_items_user_status").on(t.userId, t.status),
    // 日本語の語彙検索。PGroonga は形態素/N-gram を内蔵しているので
    // tsvector のように言語別の設定を用意しなくてよい
    index("idx_items_search_text").using("pgroonga", t.searchText),
  ],
);

/** Source Context: 取得元の生データ。不変(設計書 §5) */
export const sourceContexts = pgTable("source_contexts", {
  itemId: uuid("item_id")
    .primaryKey()
    .references(() => savedItems.id, { onDelete: "cascade" }),
  originalUrl: text("original_url"),
  rawTitle: text("raw_title"),
  /** 共有されたテキスト / 本文抜粋 */
  rawText: text("raw_text"),
  /** OGP / oEmbed / provider の生メタデータ */
  metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
  contentType: text("content_type"),
  /** {method:'share_ext'|'app'|'import', provider?, importJobId?, originalId?} */
  provenance: jsonb("provenance").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
});

/** Derived Context: AI が推定した情報。再生成可能。ユーザー入力と絶対に混ぜない(設計書 §5) */
export const derivedContexts = pgTable(
  "derived_contexts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => savedItems.id, { onDelete: "cascade" }),
    /** 'category'|'topics'|'entities'|'place'|'brand'|'summary'|'keywords' */
    kind: text("kind").notNull(),
    value: jsonb("value").notNull(),
    confidence: real("confidence"),
    /** モデルID + パイプラインver 例 'claude-opus-5/enrich-v1' */
    generatedBy: text("generated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idx_derived_unique").on(t.itemId, t.kind, t.generatedBy),
    index("idx_derived_item_kind").on(t.itemId, t.kind),
  ],
);

/**
 * ハイブリッド検索のベクトル側(設計書 §8)。
 *
 * 語彙側(PGroonga のインデックス)は検索実装と一体で調整するため M3 の
 * 手書きマイグレーションで追加する。ここはベクトル側のみ。
 */
export const embeddings = pgTable(
  "embeddings",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => savedItems.id, { onDelete: "cascade" }),
    /** 'content' | 'user_context' */
    field: text("field").notNull(),
    model: text("model").notNull(),
    vector: vector("vector", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.field] }),
    // cosine 距離での近傍探索。件数が少ないユーザーでも劣化しないよう HNSW を使う
    index("idx_embeddings_hnsw").using("hnsw", t.vector.op("vector_cosine_ops")),
  ],
);

// ============================================================
// Collections
// ============================================================

export const collections = pgTable(
  "collections",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** 'manual' | 'smart' */
    kind: text("kind").notNull().default("manual"),
    /** kind='smart' のときのみ。設計書 §7.2 のルール定義 */
    smartRule: jsonb("smart_rule"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [index("idx_collections_user_updated").on(t.userId, t.updatedAt)],
);

export const collectionItems = pgTable(
  "collection_items",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => savedItems.id, { onDelete: "cascade" }),
    /** 'user' | 'ai' | 'import' — AI が追加したものを区別する */
    addedBy: text("added_by").notNull().default("user"),
    addedAt: timestamp("added_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.itemId] }),
    index("idx_collection_items_item").on(t.itemId),
  ],
);

// ============================================================
// AI Connections / Write-back(設計書 §11, §12)
// ============================================================

export const aiConnections = pgTable(
  "ai_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 'chatgpt'|'claude'|'gemini'|'grok'|'other' */
    service: text("service").notNull(),
    oauthClientId: text("oauth_client_id"),
    /** 'connected' | 'revoked' */
    status: text("status").notNull().default("connected"),
    /** 'confirm'(既定) | 'auto' | 'deny' */
    writeMode: text("write_mode").notNull().default("confirm"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [uniqueIndex("idx_ai_conn_unique").on(t.userId, t.service, t.oauthClientId)],
);

/** write_mode='confirm' のときの承認キュー。UI 上は「AIからの更新」 */
export const pendingWrites = pgTable(
  "pending_writes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => aiConnections.id, {
      onDelete: "set null",
    }),
    /** 'save_item'|'set_status'|'add_note'|'add_to_collection'|'save_outcome' */
    operation: text("operation").notNull(),
    payload: jsonb("payload").notNull(),
    itemId: uuid("item_id").references(() => savedItems.id, { onDelete: "cascade" }),
    /** 'pending'|'approved'|'rejected'|'expired' */
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [index("idx_pending_writes_user_status").on(t.userId, t.status)],
);

// ============================================================
// Import(設計書 §9)
// ============================================================

export const importJobs = pgTable(
  "import_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 'instagram'|'google'|'x'|'generic_json'|'generic_csv' */
    provider: text("provider").notNull(),
    /** 'file'(v1) | 'sync'(将来の Soonish Plus) */
    mode: text("mode").notNull().default("file"),
    /** 'uploaded'→'parsing'→'preview_ready'→'importing'→'done' | 'failed' */
    status: text("status").notNull().default("uploaded"),
    fileKey: text("file_key"),
    /** {total, byType:{...}, duplicates} */
    preview: jsonb("preview"),
    importedCount: integer("imported_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    error: jsonb("error"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true, precision: 3 }),
  },
  (t) => [index("idx_import_jobs_user").on(t.userId, t.createdAt)],
);

// ============================================================
// OAuth 2.1 Authorization Server(MCP 用。設計書 §11)
// ============================================================

export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  /** 'dcr'(ChatGPT が要求) | 'cimd'(2026-07-28 推奨) | 'static' */
  method: text("method").notNull(),
  /** redirect_uris, client_name, application_type 等 */
  metadata: jsonb("metadata").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
});

/** 認可コード + 同意記録 */
export const oauthGrants = pgTable("oauth_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  /**
   * 承認されるまで null。認可リクエストを受け付けた時点では
   * まだ「誰が承認するか」が決まっていないため(設計書 §11.2)。
   */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId),
  scopes: text("scopes").array().notNull(),
  /** 短命。ハッシュのみ保存 */
  codeHash: text("code_hash"),
  pkceChallenge: text("pkce_challenge"),
  expiresAt: timestamp("expires_at", { withTimezone: true, precision: 3 }).notNull(),
});

export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    /** 'access'|'refresh'|'pat' — pat は Grok 等の Bearer 直指定クライアント用 */
    kind: text("kind").notNull(),
    /** SHA-256。平文は保存しない(設計書 §14) */
    tokenHash: text("token_hash").notNull().unique(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, precision: 3 }),
    /** refresh rotation の系譜。再利用検知で系譜ごと失効させる */
    rotatedFrom: uuid("rotated_from"),
    revokedAt: timestamp("revoked_at", { withTimezone: true, precision: 3 }),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index("idx_oauth_tokens_user").on(t.userId, t.kind)],
);

/** 「相談」ボタンと MCP が共有する検索スコープのハンドル(設計書 §10.3) */
export const scopeTokens = pgTable(
  "scope_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** 'everything' | 'collection' | 'query' */
    kind: text("kind").notNull(),
    /** 結果 ID の凍結ではなく「クエリ定義」を保存する */
    queryDef: jsonb("query_def").notNull().default(sql`'{}'::jsonb`),
    expiresAt: timestamp("expires_at", { withTimezone: true, precision: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index("idx_scope_tokens_user").on(t.userId)],
);

// ============================================================
// 監査 / フィーチャーフラグ
// ============================================================

export const activityLog = pgTable(
  "activity_log",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    userId: uuid("user_id").notNull(),
    /** 'user'|'ai:<service>'|'system'|'import' */
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    itemId: uuid("item_id"),
    detail: jsonb("detail"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index("idx_activity_user_created").on(t.userId, t.createdAt)],
);

/**
 * リモート設定(設計書 §16)。
 * 設計書の擬似SQLでは PK に coalesce 式を使っていたが、Postgres は PK に式を許さない。
 * グローバル既定行は user_id = GLOBAL_FLAG_USER_ID(番兵UUID)で表す。
 */
export const featureFlags = pgTable(
  "feature_flags",
  {
    key: text("key").notNull(),
    userId: uuid("user_id").notNull().default(GLOBAL_FLAG_USER_ID),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.key, t.userId] })],
);
