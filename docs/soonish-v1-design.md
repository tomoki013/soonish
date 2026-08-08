# Soonish v1 — System Design Document

作成日: 2026-08-08 / 最終更新: 2026-08-08
ステータス: **Approved for implementation**(設計承認済み。実装は §20 のハンドオフガイドに従うこと)

確定済みの意思決定(2026-08-08 ユーザー承認):
- バックエンドは **TypeScript / Hono**(比較検討は §19)
- タブは **4つ**(ホーム / ライブラリ / 検索 / プロフィール)。モックの「オート」タブは v1 スコープ外
- iOS は **Liquid Glass を前提に設計・実装**する(§3.5)

本ドキュメントは Product Brief(v1)に基づく新規設計であり、既存のスキャフォールドコードは前提としない。
UI の視覚的詳細は別途提供されるモック画像を Visual Source of Truth とし、本書は画面構成・情報設計・アーキテクチャのみを定義する。

---

## 0. 設計原則

すべての技術判断は UX 原則 **「2 taps to remember. 0 taps to use.」= ユーザーにやらせない** に従属する。

1. **保存は絶対に失敗させない・待たせない**
   共有シート表示の時点で保存は成立。ネットワーク・メタデータ取得・AI enrichment はすべて非同期・裏側。
2. **Context は自動で育つ**
   Source(元データ)→ Derived(AI推定)は全自動。User Context(Intent/Note等)は任意の+1操作。
3. **provenance の厳密な分離**
   「ユーザーが言ったこと」と「AIが推定したこと」はデータモデルレベルで別テーブルに分離し、混ざらない。
4. **AI 連携は Adapter で吸収**
   MCP 仕様の世代差・各 AI サービスのクライアント実装差は、コアに漏らさず Integration Adapter 層で吸収する。
5. **将来の拡張(Soonish Plus / Automatic Sync)は「入口だけ」作る**
   Feature Flag と Provider Adapter の抽象で、v1 コードを書き換えずに追加できる構造にする。

---

## 1. System Architecture(全体)

```
┌──────────────────────────── iOS ────────────────────────────┐
│  Soonish App (SwiftUI)          SoonishShare (Share Ext.)   │
│  ├ Features (Home/Library/…)    ├ 最小UI(保存完了+任意入力) │
│  ├ Local Store (SwiftData)      ├ Outbox (App Group)        │
│  ├ Sync Engine                  └ Background URLSession     │
│  └ API Client ──────────────┬───────────────┘               │
└─────────────────────────────┼───────────────────────────────┘
                              │ HTTPS (REST/JSON)
┌─────────────────────────────▼───────────────────────────────┐
│                    Soonish Backend (api.soonish.app)        │
│  ┌───────────┐ ┌────────────┐ ┌───────────┐ ┌────────────┐  │
│  │ REST API  │ │ MCP Server │ │ OAuth 2.1 │ │ Import     │  │
│  │ (iOS用)   │ │ (AI用)     │ │ AS + IdP  │ │ Pipeline   │  │
│  └─────┬─────┘ └─────┬──────┘ └─────┬─────┘ └─────┬──────┘  │
│        └─────────────┴──── Domain Services ───────┘         │
│  SavedItemService / ContextService / SearchService /        │
│  CollectionService / WritebackService / EntitlementService  │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Background Workers (enrichment / embedding / import) │   │
│  └──────────────────────────────────────────────────────┘   │
│  Postgres 16 (+pgvector +PGroonga) │ Object Storage (R2/S3) │
└─────────────────────────────────────────────────────────────┘
                              ▲ Streamable HTTP (MCP)
        ChatGPT / Claude / Gemini / Grok ── mcp.soonish.app
```

- **バックエンドが Source of Truth**。MCP 経由で AI がいつでも読めるため、データはサーバー側に常駐する。iOS はオフライン対応のローカルキャッシュ+差分同期。
- REST API と MCP Server は**同じ Domain Services** を呼ぶ。Context Layer は一つ。

### 技術スタック(決定)

| レイヤ | 選定 | 理由 |
|---|---|---|
| iOS | Swift 6 / SwiftUI, iOS 26+ | Liquid Glass は iOS 26 の標準マテリアル。最小 OS を上げて UI 実装を単純化 |
| ローカル永続化 | SwiftData(App Group コンテナ) | 標準・SwiftUI 統合。Share Extension は DB を開かない(§3.4) |
| Backend | TypeScript / Node.js / Hono | MCP・OAuth エコシステムが最も厚い。公式 MCP SDK(TS)を利用 |
| DB | Postgres 16 + pgvector + PGroonga | ベクトル検索と日本語全文検索を 1 DB で完結。運用対象を増やさない |
| ジョブキュー | Graphile Worker(Postgres ベース) | Redis 等を追加せず、トランザクショナルにジョブ投入できる |
| ストレージ | S3 互換(Cloudflare R2) | サムネイル・インポートファイル一時保管 |
| Enrichment LLM | Claude API(既定 `claude-opus-5`、structured outputs 使用) | パイプライン段ごとにモデルを設定可能にする。コスト最適化で `claude-haiku-4-5` へ切替可能(運用判断) |
| Embedding | EmbeddingProvider インターフェース(既定: OpenAI `text-embedding-3-small`, 1536次元) | Anthropic は embedding 非提供。多言語(日本語)対応必須。プロバイダ交換可能に |
| ホスティング | コンテナ(Fly.io / Cloud Run 等) | MCP の長寿命 HTTP ストリームと常駐ワーカーに serverless 制約を持ち込まない |

---

## 2. Database Schema

原則: すべて `user_id` でスコープ。全クエリはアプリ層の Repository で強制スコープ+Postgres RLS を二重に適用。

```sql
-- ============ ユーザー / 認証 ============
create table users (
  id            uuid primary key default gen_random_uuid(),
  apple_sub     text unique not null,          -- Sign in with Apple subject
  email         text,
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz                    -- 退会(全データ削除ジョブのトリガ)
);

create table entitlements (                    -- Soonish Plus 用
  user_id       uuid primary key references users(id) on delete cascade,
  plan          text not null default 'free',  -- 'free' | 'plus'
  valid_until   timestamptz,
  updated_at    timestamptz not null default now()
);

-- ============ SavedItem(コア) ============
create type item_type as enum
  ('url','place','article','product','recipe','video','post','image','text','idea');
create type item_status as enum ('saved','planned','done');

create table saved_items (
  id             uuid primary key,             -- クライアント生成UUID(オフライン保存・冪等性)
  user_id        uuid not null references users(id) on delete cascade,
  type           item_type not null default 'url',
  status         item_status not null default 'saved',
  -- ---- User Context(ユーザー明示。AI は書き換えない)----
  title_override text,                         -- ユーザーが直したタイトル
  note           text,
  intent         text,                         -- 'want_to_go' 等の内部キー(§6)
  outcome        text,                         -- 'loved'|'good'|'ok'|'not_for_me'
  planned_at     timestamptz,                  -- 「土曜行く」等、任意
  done_at        timestamptz,
  archived_at    timestamptz,                  -- NULL でなければアーカイブ(status と直交)
  -- ---- 表示用スナップショット(source/derived から昇格した非正規化)----
  display_title  text,
  display_image  text,                         -- object storage key
  canonical_url  text,
  source_service text,                         -- 'instagram'|'x'|'youtube'|'web'|...
  -- ---- 重複検出 ----
  dedupe_key     text,                         -- §9.4 で定義。正規化URL or provider:id
  -- ---- 同期・監査 ----
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz                   -- tombstone(同期用ソフトデリート)
);
create unique index idx_items_dedupe on saved_items(user_id, dedupe_key)
  where dedupe_key is not null and deleted_at is null;
create index idx_items_user_updated on saved_items(user_id, updated_at);

-- ============ Source Context(元データ・不変) ============
create table source_contexts (
  item_id      uuid primary key references saved_items(id) on delete cascade,
  original_url text,
  raw_title    text,
  raw_text     text,                           -- 共有されたテキスト/本文抜粋
  metadata     jsonb not null default '{}',    -- OGP / oEmbed / provider生データ
  content_type text,                           -- MIME 相当
  provenance   jsonb not null,                 -- {method:'share_ext'|'app'|'import', provider, import_job_id?, original_id?}
  captured_at  timestamptz not null default now()
);

-- ============ Derived Context(AI推定・再生成可能) ============
create table derived_contexts (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references saved_items(id) on delete cascade,
  kind         text not null,                  -- 'category'|'topics'|'entities'|'place'|'brand'|'summary'|'keywords'
  value        jsonb not null,
  confidence   real,
  generated_by text not null,                  -- モデルID+パイプラインver 例 'claude-opus-5/enrich-v1'
  created_at   timestamptz not null default now(),
  unique (item_id, kind, generated_by)
);

create table embeddings (
  item_id     uuid not null references saved_items(id) on delete cascade,
  field       text not null,                   -- 'content' | 'user_context'
  model       text not null,
  vector      vector(1536) not null,
  created_at  timestamptz not null default now(),
  primary key (item_id, field)
);
-- HNSW index: create index on embeddings using hnsw (vector vector_cosine_ops);

-- ============ Collections ============
create table collections (
  id          uuid primary key,
  user_id     uuid not null references users(id) on delete cascade,
  name        text not null,
  kind        text not null default 'manual',  -- 'manual' | 'smart'
  smart_rule  jsonb,                           -- kind='smart' のみ。§7.2
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table collection_items (
  collection_id uuid not null references collections(id) on delete cascade,
  item_id       uuid not null references saved_items(id) on delete cascade,
  added_by      text not null default 'user',  -- 'user' | 'ai' | 'import'
  added_at      timestamptz not null default now(),
  primary key (collection_id, item_id)
);

-- ============ AI Connections / Write-back ============
create table ai_connections (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  service        text not null,                -- 'chatgpt'|'claude'|'gemini'|'grok'|'other'
  oauth_client_id text,                        -- どの OAuth クライアント経由か
  status         text not null default 'connected', -- 'connected'|'revoked'
  write_mode     text not null default 'confirm',   -- 'confirm'|'auto'|'deny'
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz,
  unique (user_id, service, oauth_client_id)
);

create table pending_writes (                  -- write_mode='confirm' の承認キュー
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  connection_id uuid references ai_connections(id) on delete set null,
  operation    text not null,                  -- 'save_item'|'set_status'|'add_note'|'add_to_collection'|'save_outcome'
  payload      jsonb not null,
  item_id      uuid references saved_items(id) on delete cascade,
  status       text not null default 'pending', -- 'pending'|'approved'|'rejected'|'expired'
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);

-- ============ Import ============
create table import_jobs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  provider       text not null,                -- 'instagram'|'google'|'x'|'generic_json'|'generic_csv'
  mode           text not null default 'file', -- 'file'(v1) | 'sync'(将来)
  status         text not null default 'uploaded',
    -- 'uploaded'→'parsing'→'preview_ready'→'importing'→'done' | 'failed'
  file_key       text,                         -- object storage
  preview        jsonb,                        -- {total, byType:{...}, duplicates}
  imported_count int default 0,
  skipped_count  int default 0,
  error          jsonb,
  created_at     timestamptz not null default now(),
  finished_at    timestamptz
);

-- ============ OAuth 2.1 AS(MCP用) ============
create table oauth_clients (
  client_id      text primary key,
  method         text not null,                -- 'dcr' | 'cimd' | 'static'
  metadata       jsonb not null,               -- redirect_uris, client_name, application_type 等
  created_at     timestamptz not null default now()
);

create table oauth_grants (                    -- 認可コード+同意記録
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  client_id     text not null references oauth_clients(client_id),
  scopes        text[] not null,
  code_hash     text,                          -- 短命
  pkce_challenge text,
  expires_at    timestamptz not null
);

create table oauth_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  client_id     text not null,
  kind          text not null,                 -- 'access'|'refresh'|'pat'
  token_hash    text not null unique,          -- SHA-256。平文は保存しない
  scopes        text[] not null,
  expires_at    timestamptz,
  rotated_from  uuid,                          -- refresh rotation 系譜
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);

-- ============ 監査 / フラグ ============
create table activity_log (
  id         bigserial primary key,
  user_id    uuid not null,
  actor      text not null,                    -- 'user'|'ai:<service>'|'system'|'import'
  action     text not null,
  item_id    uuid,
  detail     jsonb,
  created_at timestamptz not null default now()
);

create table feature_flags (                   -- リモート設定(グローバル+ユーザー上書き)
  key        text not null,
  -- Postgres は PRIMARY KEY に式(coalesce 等)を許さないため、
  -- グローバル既定行は NULL ではなく番兵 UUID で表す(GLOBAL_FLAG_USER_ID)
  user_id    uuid not null default '00000000-0000-0000-0000-000000000000',
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (key, user_id)
);

-- 「相談」ボタンと MCP が共有する検索スコープのハンドル(§10.3 の実体)
create table scope_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  kind       text not null,                    -- 'everything'|'collection'|'query'
  query_def  jsonb not null default '{}',      -- 結果IDの凍結ではなくクエリ定義を保存
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- APNs 送信先(§12 の write-back 承認通知に使う)
create table devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  apns_token   text not null,
  environment  text not null default 'production',
  last_seen_at timestamptz not null default now(),
  unique (user_id, apns_token)
);
```

**実装上の補足(M0 で確定):**
- 実体は drizzle スキーマ(`server/packages/db/src/schema.ts`)が正。上記 SQL は読み物としての要約であり、変更時は両方を更新する。
- `CREATE EXTENSION vector / pgroonga` は drizzle-kit が生成しないため、`packages/db/src/migrate.ts` がマイグレーション前に実行する。
- ベクトル検索用の HNSW インデックス(`idx_embeddings_hnsw`, cosine)は M0 のマイグレーションに含む。**PGroonga のインデックスは検索実装と一体で調整するため M3 の手書きマイグレーションで追加する。**

### 2.1 モデリング上の決定

- **`archived_at` を status と直交にする**。Brief では `archived` を状態としているが、「行った(done)店をアーカイブ」は自然な操作であり、done 情報を失わずアーカイブできる必要がある。表示上は「アーカイブ」として扱い、内部は直交フラグ。
- **status ↔ 表示文言のマッピングはクライアント側の辞書**(`type × status → label`)。DB は共通 enum のみ。
- **User Context はカラム、Derived Context は行**。ユーザー入力は構造が固定的で少数(note/intent/outcome)、AI 推定は種類が増える・再生成される・複数世代が共存しうるため。`generated_by` で世代管理し、enrichment パイプライン更新時は再生成して置き換え。
- **`display_*` スナップショット**は一覧表示を JOIN なしで返すための非正規化。昇格規則: `title_override ?? derived(summary title) ?? raw_title`。

---

## 3. iOS Architecture

### 3.1 モジュール構成(SPM ローカルパッケージ)

```
SoonishApp (target)
├ Features/
│   Home, Library, Search, ItemDetail, SaveFlow,
│   Settings, ImportFlow, AIConnections
├ SoonishCore (package)
│   ├ Models        … SavedItem, Contexts, Collection(struct, Codable)
│   ├ Persistence   … SwiftData ModelContainer(App Group)
│   ├ SyncEngine    … 差分同期(§3.3)
│   ├ APIClient     … REST クライアント(async/await, 型付きエラー)
│   └ FeatureFlags  … リモートフラグのキャッシュと参照
├ SoonishUI (package) … Liquid Glass ベースの共通コンポーネント、色トークン
└ SoonishShare (share extension target) … SoonishCore の Outbox のみ利用
```

- パターンは **SwiftUI + @Observable の軽量 MVVM**。Feature ごとに `XxxScreen`(View)+ `XxxModel`(@Observable)。Redux 系は導入しない(v1 の規模に過剰)。
- デザイントークン(cream / sage green / muted olive / beige / soft blue)は `SoonishUI` に集約。**モック画像に従い、独自判断で変更しない**。sparkle・ロボット等の AI モチーフは使わない。AI 機能の文言は「相談」。

### 3.2 画面と責務(モック 2026-08-08 受領版に準拠)

タブバー: **ホーム / ライブラリ / 検索 / プロフィール の4タブ(確定)**。プロフィール画面モックに見える「オート」タブは v1 スコープ外(将来機能の可能性として §17 に留め置く)。
アプリ内の機能名はモックの日本語表記を正とする(内部名 → 表示名の対応を含む):

| 画面 | 内容(モック準拠) |
|---|---|
| ホーム | 「保存したものをもとに相談」カード(scope=Everything 固定)/「最近の保存」/「おすすめの再発見」(= Rediscover)/ すべて見る導線 |
| ライブラリ | コレクション一覧(件数バッジ+各カードに「このコレクションで相談」)/「すべての保存」。Smart Collections も同列に表示 |
| 検索 | 自然言語検索(§8)+フィルタチップ「すべて / メモ / Web / 画像」(= type フィルタ)。結果に intent ラベル表示。下部固定「この結果をもとに相談」 |
| 詳細 | 画像 / タイトル / intent チップ / source / メモ / ステータス / コレクション / 保存日 / Related。CTA「これについて相談」+ブックマーク・共有アイコン。内部 AI メタデータは出さない |
| 共有(Share Ext.) | 保存対象カードプレビュー+「メモを追加(任意)」+「コンテキスト(任意)」intent チップ(行きたい/参考/あとで読む/気になる)+「Soonish に保存」ボタン |
| プロフィール(= Settings) — **タブではなく各画面の右上から開く**(2026-08-09 変更) | アカウント /「**いつものAI**」(= AI Connections, §11)/「データを取り込む」(Instagram・Google・X・その他ファイル)/「自動同期(Soonish Plus・近日対応)」ロック付きセクション(Gmail・Notion・Dropbox 等のアイコン)/ 保存の設定 /「**AIからの更新**」(= write-back 承認設定, §12)/ 通知 / データ管理 / ヘルプ / プライバシー / 利用規約 |

**モックと Brief の整合メモ:**
- 共有画面に「Soonish に保存」ボタンがあるが、Brief の「共有先選択の時点で保存成立」原則を優先する: **シート表示時点で Outbox 書き込み済み**とし、ボタンは「任意入力の確定+閉じる」。ボタンを押さず閉じても保存は成立している(§3.4 と一致)。
- 「自動同期」の候補プロバイダとして Gmail / Notion / Dropbox がモックに登場 → 将来の SyncProvider 候補リストに追加(§17)。v1 はロック表示のみ。
- Rediscover の表示名は「おすすめの再発見」、AI Connections は「いつものAI」、write-back 設定は「AIからの更新」で実装する。
- デザイントークン(cream 背景 / sage green / 濃緑アクセント / セリフ見出し+手書き風アクセント)はモック画像から SoonishUI に抽出して定義する。数値は実装時にモックから採寸し、独自判断で変更しない。

**タブは 3 つ + 右上のプロフィール(2026-08-09 変更)。**

当初は 4 タブ(ホーム / ライブラリ / 検索 / プロフィール)だったが、
実機で触って次の 2 点から変更した:

1. **設定は「たまに開くもの」で、常時タブを 1 枠使う価値が無い。**
   保存物を見る導線(ホーム / ライブラリ / 検索)に枠を寄せる
2. **検索は `Tab(role: .search)` にする。** iOS 26 の検索タブは末尾に置かれ、
   タブバーの外観も検索に最適化される。モックの並び(検索が 3 番目)を
   優先して通常タブにしていたが、**システムの作法に合わせる方を採る**
   (§3.5「Liquid Glass はシステムコンポーネント優先」と整合)

プロフィールは各タブの右上のアイコンから開く(モーダル)。

### 3.3 オフラインと同期

- ローカル SwiftData はサーバーの**キャッシュ+書き込みバッファ**。
- **Pull**: `GET /v1/sync?since=<cursor>` — `updated_at` カーソルで items / collections / pending_writes の差分と tombstone を取得。
- **Push**: 変更はローカルに `pendingOps` として積み、到達時に順次送信。ID はクライアント生成 UUID なので再送は冪等(サーバーは upsert)。
- 競合解決: **last-write-wins(フィールド単位、`updated_at` 比較)**。v1 では単一ユーザー・少数デバイスであり CRDT は過剰。

### 3.4 Share Extension(最重要フロー)

拡張は**メモリ制約(~120MB)と起動速度**が支配的。DB を開かず、次のみ行う:

1. `NSItemProvider` から URL / text / image を取得(先頭数百 KB のみ)。
2. **即座に「保存しました」を表示**(この時点で保存成立)。
3. App Group コンテナの `outbox/` に JSON(+画像ファイル)を書く。クライアント UUID をここで発番。
4. Background URLSession(共有 identifier)で `POST /v1/items` を投げて終了。失敗しても outbox が残り、本体アプリ起動時・BGTask で再送。
5. 完了バナー上に任意の +1 操作(Intent チップ / Collection / Note)。**入力しなくても閉じてよい**。追加入力は同じ outbox レコードへの patch として積む。

メタデータ取得・enrichment はすべてサーバー側。拡張では一切行わない。

**共有シートに Soonish を出すための activation rule**(旧実装で踏んだ問題の申し送り):
`NSExtensionActivationSupportsWebURLWithMaxCount` と `...SupportsText` だけでは、URL に画像を同梱して共有するアプリ(マップ・写真など)で Soonish が共有先に現れない。`NSExtensionActivationSupportsImageWithMaxCount` も宣言すること(Brief §4 の Photo 保存にも必要)。`ios/project.yml` に設定済み。

### 3.5 Liquid Glass 適用方針(iOS 26)

原則: **「コンテンツ層は不透明な cream、ガラスはその上に浮くコントロール層だけ」**。Liquid Glass を装飾として乱用せず、システム標準の適用範囲に合わせる。

1. **システムコンポーネント優先**。`TabView` / `NavigationStack` / toolbar / `.searchable` は iOS 26 で自動的に Liquid Glass になる。**タブバー・ナビバー・検索バーを自作しない**こと(自動適用+アクセシビリティ対応〔透明度を下げる等〕を無償で得るため)。
   - タブ定義は `Tab` API。**検索タブは `Tab(role: .search)` を使わず通常タブで宣言する** — `role: .search` はシステムがタブバー末尾に配置するため、モックの並び(ホーム/ライブラリ/**検索**/プロフィール)と食い違うため。モックの検索タブは虫眼鏡アイコンの通常タブとして描かれており、モック優先の原則に従う。検索画面内の `.searchable` は従来どおりシステムのガラス検索フィールドになる。
   - コンテンツスクロール時のタブバー縮小は `.tabBarMinimizeBehavior(.onScrollDown)` を採用(保存物のブラウズが主目的のため画面を広く使う)。
2. **カスタムガラスは「相談」系 CTA に限定**。ホームの「保存したものをもとに相談」、検索結果・コレクションの下部固定「〜で相談」ボタンは `.buttonStyle(.glassProminent)`(tint = sage green)。複数のガラス要素が近接する場所(詳細画面のブックマーク/共有アイコン群など)は `GlassEffectContainer` でまとめ、`glassEffectID` で画面遷移時のモーフィングを付ける。
3. **カード類はガラスにしない**。保存アイテムカード・コレクションカードはモック通り不透明(白/cream)+ソフトシャドウ。ガラスはコンテンツの上に浮く操作要素の記号として予約する。
4. **詳細画面のヒーロー画像**は `backgroundExtensionEffect()` でナビバー背後まで拡張し、モックの没入感を再現。
5. **Share Extension** はシステム既定のシートマテリアルをそのまま使う(拡張内で独自ガラスを組まない)。
6. アクセシビリティ(透明度を下げる / 視差効果を減らす)はシステム API 経由なら自動追従。カスタム `glassEffect` を使う箇所も独自の透明表現を重ねないことで追従を保つ。
7. **ダークモードは v1 では出さない**(`RootView` で `.preferredColorScheme(.light)`)。モックは生成りベースのライトのみで、ダーク配色が定義されていない。勝手にダーク配色を発明することは「モックを独自判断で変更しない」に反するため、配色が提供されるまで固定する。

**カラー/タイポグラフィのトークンは `SoonishUI`(`SoonishColor` / `SoonishFont` / `SoonishSpacing` / `SoonishRadius`)に集約済み。** 画面側でハードコードした色を書かない。追加が必要ならまずトークンとして定義する。M0 時点の色値はモックからの目視採寸であり、確定値はデザイン確認時に差し替える。

### 3.6 Soonish → AI(AI ピッカー + 初回セットアップ)

「相談」を押したときの流れ(2026-08-08 のユーザー決定を反映):

```
[相談する] タップ
   ↓
AI ピッカー(シート)  ChatGPT / Claude / Grok / Gemini
   ↓                       ↓
接続済み                  未接続
   ↓                       ↓
AI アプリを起動        接続チュートリアル(そのサービス専用)
(prompt + scope_token)      ↓
                        接続後、そのまま起動
```

**なぜピッカーにするか**: 「普段使っている AI」は人によって違い、しかも複数を使い分ける。
既定の 1 つを設定させるより、その場で選ばせる方が操作は少ない(設定画面に行かせない)。

**なぜ初回をチュートリアルにするか**: MCP コネクタの登録は各 AI サービス側の UI でしか
できず、Soonish から自動化できない。**接続が必要になった瞬間に案内するのが最も理解しやすい**
(設定画面の奥に置くと、必要になったときに見つけられない)。これは Brief の
「ユーザーにやらせない」に対する現実的な妥協点であり、避けられない外部制約。

#### ピッカーの表示状態

`ai_connections` の状態をそのまま反映する。判定はサーバー(`GET /v1/connections`)。

| 状態 | 表示 | タップしたとき |
|---|---|---|
| 接続済み | サービス名 + チェック | AI アプリを起動 |
| 未接続 | サービス名 + 「接続する」 | 接続チュートリアル |
| 非対応(Gemini 個人アプリ) | グレーアウト + 「対応待ち」 | 理由を説明するシート(§10.0) |

#### 接続チュートリアル(サービス別)

手順は各社の UI に依存し変わるため、**文言と手順はリモート設定(feature_flags)から配信**し、
アプリ更新なしで差し替えられるようにする。アプリ側は「手順のリスト+コピーボタン」を描くだけ。

| サービス | 渡すもの | 手順の要点 |
|---|---|---|
| ChatGPT | MCP エンドポイント URL | 設定 → コネクタ → カスタムコネクタを追加 → URL を貼る(Plus 以上)。将来 Apps ディレクトリに載れば「検索して追加」に変わる(§10.5) |
| Claude | MCP エンドポイント URL | 設定 → コネクタ → カスタムコネクタを追加 → URL を貼る(Pro 以上) |
| Grok | **PAT**(その場で発行) | Soonish 側で PAT を発行してコピー → xAI 側の設定に貼る。OAuth ではなく Bearer 直指定のため(§10.0) |
| Gemini | — | 個人向けアプリはカスタムコネクタ非対応。対応時に feature flag で解放する |

チュートリアルは Profile →「いつものAI」からも同じものを開けるようにする(2 つの入口、1 つの実装)。

**検索は明示的な送信操作を求めない**(入力に追従して検索する)。日本語入力では Enter が
変換の確定に使われるため、送信ボタン方式だと Enter を 2 回押させることになる。
「ユーザーにやらせない」に反するので、350ms の待ち時間つきで自動的に投げる。

#### 起動と prompt

```
protocol AILauncher {
  var service: AIService { get }
  func canLaunch() -> Bool                    // URLスキーム可否 + feature flag
  func launch(prompt: String) -> Bool         // アプリ deep link、失敗時は web URL
}
```

- prompt には自然文+スコープ指示を埋める。例:
  `「Soonish に保存したもの(コレクション: 東京カフェ)を踏まえて相談したい。Soonish コネクタで scope_token=sc_xxx を使って検索して。」`
- `scope_token` はサーバー発行の短命ハンドル(§10.3)。AI は MCP ツール引数にこれを渡すだけで
  スコープ内検索ができる。**全件を LLM に送らない**ための仕組み。
- 各サービスの起動可否(URL スキーム / universal link / クリップボード フォールバック)は
  adapter + feature flag で吸収する。

## 4. Backend Architecture

```
apps/
  api/          Hono アプリ(REST + MCP + OAuth を単一デプロイに同居)
  worker/       Graphile Worker(enrichment / embedding / import / cleanup)
packages/
  domain/       Domain Services + Repositories(REST/MCP 共用)
  db/           スキーマ・マイグレーション(drizzle)
  adapters/
    import/     Provider Import Adapters(§9)
    ai/         Integration Adapters(AIサービス差異, §11)
    enrich/     LLM enrichment / EmbeddingProvider
  mcp/          MCP プロトコル層(§10)
```

- **Domain Services が唯一のビジネスロジック置き場**。REST ハンドラと MCP ツールは薄い変換層。
- Repository 層で `user_id` スコープを型で強制(`ScopedRepo(userId)` 以外に DB アクセス経路を作らない)。

### REST API(iOS 用、抜粋)

```
POST   /v1/items                     保存(冪等: client UUID)
PATCH  /v1/items/:id                 note/intent/status/outcome/collection
DELETE /v1/items/:id                 ソフトデリート
GET    /v1/items/:id                 詳細(+related)
GET    /v1/search?q=&scope=          セマンティック検索
GET    /v1/sync?since=               差分同期
POST   /v1/collections, PATCH/DELETE
POST   /v1/scopes                    scope_token 発行(相談ボタン用)
GET    /v1/pending-writes            承認待ち一覧
POST   /v1/pending-writes/:id/approve|reject
POST   /v1/imports                   ファイルアップロード開始(署名付きURL)
POST   /v1/imports/:id/commit        プレビュー確定→取り込み
GET    /v1/flags                     feature flags
```

認証: Sign in with Apple → 自前発行の JWT access(15分)+ refresh(rotation)。Keychain 保存。

---

## 5. Context Model

```
SavedItem
 ├─ SourceContext   1:1  不変。取得元の生データと provenance
 ├─ User Context    カラム group  note / intent / outcome / title_override / status系
 ├─ DerivedContext  1:N  AI生成。kind別・世代付き・再生成可能
 └─ Embeddings      1:N  field別ベクトル
```

- **AI へ渡すときの表現規則**(MCP `get_item` / 検索結果の共通シリアライズ):

```json
{
  "id": "…", "title": "…", "url": "…", "type": "place", "status": "saved",
  "user_context": { "note": "彼女と行きたい", "intent": "date_candidate" },
  "ai_inferred":  { "category": "cafe", "place": {"name":"…","area":"代々木"},
                    "summary": "…", "confidence_note": "AI推定値" }
}
```

キー名レベルで `user_context` / `ai_inferred` を分離し、AI が「ユーザーの発言」と「推定」を取り違えないようにする。これは Brief の最重要制約。

- enrichment は **Claude structured outputs**(`output_config.format` + JSON schema)で `derived_contexts` の各 kind を一括生成。プロンプトには Source Context のみを与え、User Context は与えない(推定の独立性を保つ)。

---

## 6. Intent

- 内部キーは共通 enum 的な text: `want_to_go / date_candidate / travel_candidate / read_later / study / reference / want_to_buy / compare / gift_candidate / design_reference / try_cooking / other`。
- **表示候補は `type` ごとにクライアント辞書で出し分け**(Place→行きたい/デート候補/… 等、Brief §6 の通り)。
- 入力は常に任意・1タップ(チップ)。自由入力 Intent は v1 では持たない(`note` で代替)。

## 7. Status / Outcome / Collections

### 5.5 AI 推定を端末で行う(2026-08-08 決定)

**Apple Foundation Models(iOS 26)で先に推定し、サーバーは取りこぼしを拾う。**

理由: enrichment は要約・分類・タグ付けで、3B 級のオンデバイスモデルが得意な領域。
無料・オンデバイスで済むぶん API コストが実質ゼロになり、プライバシーの立て付けとも合う。

```
保存 → fetch_metadata(サーバー)
      → 端末が GET /v1/enrich/pending で材料を取り、推定して POST /v1/enrich/items/:id
      → 猶予(既定 5 分)後に enrich ジョブ。すでに derived があれば何もせず終わる
```

**置き換えではなく併用にする理由 3 つ:**

1. Apple Intelligence 非対応の端末が必ずある(iOS 26 の対象より狭い)
2. MCP 経由で AI が保存したものは、アプリが起動していないと推定されない
3. Import の 2 万件をオンデバイスで回すのは現実的でない

**出所を必ず残す。** `derived_contexts.generated_by` に
`apple-on-device/device-v1` か `claude-*/enrich-v1` が入る。
これが無いと品質を比べることも世代を入れ替えることもできない。

**端末に渡す材料に User Context を入れない。** サーバー側と同じ原則(§5)。
`GET /v1/enrich/pending` はページ由来の情報しか返さない(テストで固定済み)。

`type` は端末に判定させない。`ItemType` の語彙はサーバー側の定義であり、
アプリの更新が遅れた端末が古い語彙を送ってくると壊れるため。

---

### 7.1 Status
- 遷移: `saved → planned → done`(任意の順スキップ可)。`archived_at` は直交。
- 表示文言は `type × status` 辞書(行く予定/行った、買う予定/買った、…)。
- Done 直後に Outcome シート(4択チップ、1タップ、スキップ可)。

### 7.2 Collections / Smart Collections
- manual: ユーザー作成。`collection_items.added_by` で AI 追加と区別。
- smart: `smart_rule` (jsonb) をサーバーで評価するクエリ定義:

```json
{ "all": [ {"field":"type","eq":"place"},
           {"field":"derived.place.area","in":["東京"]},
           {"field":"status","eq":"saved"} ] }
```

評価は検索基盤(§8)上の filter として実行し、実体化しない(常に動的)。v1 のルール語彙は type / status / intent / source_service / derived.category / derived.place / saved_at 範囲に限定。

**ルールは必ず zod で検証してから SQL にする。** `smart_rule` は jsonb なので、
語彙の外のフィールド名がそのまま列名として渡ると SQL インジェクションの口になる。
`smartRuleSchema` が field 名を上記の列挙に限定し、`buildSmartCondition()` は
その列挙からしか列を選ばない(文字列連結で列名を作らない)。

`all` / `any` / `not` を入れ子にできるが、**深さは 4 まで**。
ユーザーが書くものではなく AI が書く可能性があるため、
再帰の上限を持たないと 1 本のルールでプランナを潰せる。

**件数は同期に載せない。**
差分同期はコレクション行の `updated_at` を見るが、件数は**保存物の増減で変わる**ので、
行が変わらないまま件数だけ古くなる(アプリが 0 件と表示し続ける形で実際に踏んだ)。
smart に至っては都度評価なので、そもそもローカルに置ける種類の値ではない。
ライブラリ画面は `GET /v1/collections` で件数を取り直し、
取れなければ同期済みの値にフォールバックする。

### 7.3 Rediscover / Related Items
- **Rediscover**: スコアリングによる再浮上。`score = age_decay(saved_at) × status=saved × (1 + intent有り) × ノイズ`。Home に数件、日替わり。通知は v1 では出さない(設定だけ用意)。
- **Related Items**: embedding cosine 近傍(同一ユーザー内)+ 同一 derived.place / brand のブースト。Detail に最大 5 件。

---

## 8. Search / Vector Search

**ハイブリッド検索(v1 から)**:

1. **語彙検索**: PGroonga(日本語形態素/N-gram)で title / note / raw_text / derived keywords を対象に BM25 相当スコア。
2. **ベクトル検索**: クエリを embedding し、`embeddings.field='content'` と `'user_context'` に対し cosine 近傍。
3. **融合**: Reciprocal Rank Fusion(RRF)。件数が少ないユーザーでも破綻しない。
4. **構造フィルタ**: 検索前に軽量 LLM 呼び出し(または規則ベース)でクエリから `type / intent / source_service / area` を抽出し WHERE に反映。例「Instagramで保存した白っぽいカフェ」→ `source_service='instagram'` + 残りをハイブリッド検索。

- 対象フィールド: Title / Content / Note / Intent / Tags(keywords) / Collection / Source / Place / Derived / Embeddings — Brief §10 を網羅。
- 検索結果画面の「この結果をもとに相談」は `POST /v1/scopes` で **クエリ定義そのもの**(結果 ID リストではない)を scope_token 化する。AI 側はそのスコープ内で追加検索できる(§10.3)。

---

## 9. Import Architecture

### 9.1 フロー

```
Settings → データを取り込む → プロバイダ選択
  → [ファイルから取り込む](v1) | [自動同期](入口のみ・Plus予告)
  → 公式エクスポート手順の案内(プロバイダ別画面。トップには置かない)
  → ファイル選択 → アップロード(署名付きURL, ZIP/JSON/CSV)
  → worker: parse → normalize → dedupe → preview
  → プレビュー(「243件見つかりました / 重複21 / [222件を取り込む]」既定=全件)
  → commit → 取り込み → enrichment パイプラインへ
  → Import History に記録
```

### 9.2 Provider Adapter

```ts
interface ImportAdapter {
  provider: string;                        // 'instagram' | 'google' | 'x' | ...
  detect(files: FileEntry[]): boolean;     // ZIP内構造の自動判定
  parse(files: FileEntry[]): AsyncIterable<RawImportRecord>;
  normalize(r: RawImportRecord): NormalizedItem;  // → SavedItem + SourceContext
}
// v1 実装: InstagramImportAdapter / GoogleImportAdapter / XImportAdapter
//          / GenericJSONAdapter / GenericCSVAdapter
```

- 公開フォーマットは固定しない。`detect()` により ZIP を投げれば自動でアダプタが選ばれる。判定不能時は Generic 系にフォールバックし、フィールドマッピングを推定。
- 各社エクスポート手順の文言はリモート設定(feature_flags)から配信し、**仕様変更時にアプリ更新なしで差し替え可能**にする。実装時に各社最新仕様を確認する。

### 9.3 正規化と provenance

`NormalizedItem` は必ず `provenance = {method:'import', provider, import_job_id, original_id, exported_at}` を持つ。SourceContext.metadata に元レコード全体を保持(将来の再解釈に備える)。

### 9.4 Duplicate Detection

`dedupe_key` の生成規則(優先順):
1. `provider:original_id`(例 `instagram:media_123`)
2. 正規化 canonical URL(小文字ホスト、トラッキングパラメータ除去〔utm_* / fbclid / si 等の既知リスト〕、末尾スラッシュ統一、モバイル/短縮 URL の展開)
3. なし(text/idea/photo)→ dedupe しない

既存アイテムと一致した場合は **Context をマージ**: SourceContext.metadata に provider ブロックを追記、User Context は既存優先(上書きしない)、`skipped_count` に計上。

### 9.5 Import History

Settings 内に `import_jobs` の一覧(Provider / 日付 / Imported / Skipped)。

### 9.6 実装上の要点(踏んだ落とし穴)

- **アップロードの置き場は cwd 基準で解決しない。** API は `apps/api`、ワーカーは `apps/worker`
  から起動されるため、同じ `./.data/blobs` が別の場所を指し、ワーカーが
  「アップロードされたファイルが見つかりません」で失敗する(実際に踏んだ)。
  `defaultBlobStoreRoot()` がモジュール位置から解決するのはこのため。
  本番では `BLOB_STORE_PATH` に共有ボリュームの絶対パス、複数台なら S3/R2 実装に差し替える。
- **プレビューと commit は同じフィルタを通す。** `ItemService.save` は zod 検証済みの入力を
  前提としており(検証は API 層にある)、中身の無いレコードをそのまま渡すと
  「タイトルも URL も無いアイテム」が静かに増える。`hasContent()` を両方で通し、
  予告した件数と実際の取り込み件数がずれないようにする。
- **例外の文面をユーザーに出さない。** 内部のオブジェクトキーが履歴画面に露出した。
  `error.code` は機械可読、`error.message` は人間向けの文言に限る。
- **commit はプレビューのファイルを読み直す。** 中間結果のステージング表を持たない。
  アダプタは決定的なので、数万件の中間テーブルより読み直しの方が単純。
  ただし `fileKey` は commit が外すので、削除するキーは commit の前に控える。
- **ZIP から要らないものを最初に落とす。** Instagram の実物は大半が画像で、
  全部展開すると数 GB になる。`readArchive` は拡張子で絞ってから展開する。

---

## 10. MCP Server Architecture

### 10.0 仕様調査の結論(2026-08 時点)

| 事実 | 設計への含意 |
|---|---|
| 最新リビジョン **2026-07-28**: `initialize`/`Mcp-Session-Id` 廃止でステートレス化、`server/discover` 追加、サーバー発リクエストは **MRTR**(`resultType:"input_required"`)に置換、list系は `ttlMs/cacheScope` 必須、`Mcp-Method`/`Mcp-Name` ヘッダ必須化、SSE 再開(`Last-Event-ID`)廃止 | コアを**完全ステートレス**に設計すれば最新仕様と自然に一致。セッションが必要な旧世代はエミュレーション層で対応 |
| 旧リビジョン(2025-03-26 / 2025-06-18 / 2025-11-25)のクライアントが依然多数派。HTTP+SSE transport は deprecated だが Claude / xAI は受容 | **プロトコルバージョン折衝レイヤ**が必須。`initialize` が来たら旧世代モード、来なければ stateless モード |
| 認可: OAuth 2.1 + PKCE。2026-07-28 で **DCR(RFC 7591)は deprecated → Client ID Metadata Documents(CIMD)推奨**、RFC 9207 `iss` 検証必須化、資格情報は issuer 単位で管理 | AS は **DCR と CIMD の両方**を実装(ChatGPT は現在も DCR 必須のため外せない) |
| ChatGPT: Streamable HTTP + **OAuth 2.1 / DCR 必須**(Bearer 直指定不可)。Developer mode なしのコネクタは `search`/`fetch` ツールが必須。Plus 以上 | DCR 維持+`search`/`fetch` という名前のツールを提供(§10.2) |
| Claude: Streamable HTTP / SSE 両対応、OAuth ブラウザフロー、カスタムコネクタは Pro 以上 | 標準構成でそのまま対応 |
| Gemini: **個人向け Gemini アプリはカスタム MCP コネクタ非対応**(パートナー限定)。Gemini Enterprise のみ Streamable HTTP を自己設定可 | AI Connections 画面で `unsupported / platform limitation` 表示。feature flag `gemini.connect` を既定 off。対応開始時にフラグで解放 |
| Grok: xAI API は Streamable HTTP / SSE + **Bearer トークン**(`authorization` パラメータ)。OAuth 明記なし。コンシューマ Grok アプリの可否は流動的 | OAuth に加えて**スコープ付き PAT**(Personal Access Token)発行をサポートし Bearer 系クライアントに対応 |

### 10.1 プロトコル層の構成

```
mcp.soonish.app  (POST /mcp)
 ├ Transport: Streamable HTTP(POST+SSEレスポンス)。旧 HTTP+SSE(GET stream)も互換提供
 ├ VersionNegotiator
 │   ├ 2026-07-28 系: _meta.protocolVersion を読む / server/discover 応答 / resultType 付与
 │   └ 旧系: initialize ハンドシェイク応答、必要なら Mcp-Session-Id を発行
 │          (ただし中身は毎回 DB から復元できる「見せかけのセッション」= サーバーは実質 stateless)
 ├ Auth: Bearer 検証(OAuth access token or PAT)→ user_id 解決
 └ Tools → Domain Services
```

**設計方針: コアは常にステートレス。** すべてのツールは単発リクエストで完結し、継続状態は `scope_token` のような**サーバー発行ハンドルをツール引数として受け渡す**(2026-07-28 の SEP-2567 と同型)。これにより、どの仕様世代・どのトランスポートでも同じツール実装が動く。

- `tools/list` は決定的順序で返し、`ttlMs`(例 3600_000)/`cacheScope:"private"` を付与(新仕様クライアントのキャッシュ効率)。
- サーバー発の elicitation/sampling は**使わない**(クライアント対応が割れているため)。ユーザー確認が必要な書き込みは MRTR ではなく「pending_writes に積んで結果を返す」アプリケーションレベルの解決を採る(§12)。仕様差に依存しない。

### 10.2 ツール定義

**Read(scope: `soonish:read`)**

| tool | 引数 | 説明 |
|---|---|---|
| `search_items` | query, filters?, scope_token?, limit, cursor | ハイブリッド検索(§8 と同一基盤)。scope_token 指定時はその範囲内 |
| `get_item` | item_id | §5 のシリアライズ形式。user_context / ai_inferred 分離 |
| `list_collections` | — | id/name/件数 |
| `search_in_collection` | collection_id, query, … | コレクション内検索 |
| `find_related_items` | item_id, limit | Related(§7.3)と同一ロジック |
| `search` | query | **ChatGPT コネクタ互換エイリアス**(search_items の薄いラッパ、規定の results 形式で返す) |
| `fetch` | id | **ChatGPT コネクタ互換エイリアス**(get_item ラッパ) |

**Write(scope: `soonish:write`)** — 挙動は接続の `write_mode` に従う(§12)

| tool | 引数 |
|---|---|
| `save_item` | url? / text? / title?, note?, intent?, collection_id? |
| `add_note` | item_id, note(追記) |
| `add_to_collection` | item_id, collection_id or collection_name |
| `set_status` | item_id, status('planned'|'done'), planned_at? |
| `save_outcome` | item_id, outcome |

- **Delete・一括変更ツールは提供しない**(Brief §13)。
- 各ツールの description には「いつ呼ぶべきか」を明記(例: search_items —「ユーザーが過去に保存・ブックマークしたものに言及したら必ずまずこれで検索する」)。
- 検索結果はタイトル+抜粋+id のみの軽量表現で返し、詳細は `get_item` で個別取得させる(トークン節約と「全件送信しない」原則)。

### 10.3 scope_token

```
POST /v1/scopes  { kind: 'everything'|'collection'|'query', ref?, query_def? }
→ { scope_token: 'sc_…', expires_in: 86400 }
```

- サーバー側に **クエリ定義**として保存(結果 ID の凍結ではない)。AI は token を引数に追加検索・絞り込みができる。
- token は user_id に紐づき、他ユーザーのトークンは 404。

### 10.5 ChatGPT Apps ディレクトリへの掲載(将来オプション)

ユーザー検討事項(2026-08-08)。**v1 の必須ではない**が、実装済みの MCP + OAuth 2.1 が
そのまま要件を満たすため、道筋だけ残しておく。

掲載できると、ChatGPT 側の接続手順が「設定からカスタムコネクタを追加」から
「ディレクトリで Soonish を検索して追加」に変わり、§3.6 のチュートリアルが 1 手順で済む。
これは接続の離脱率に直結するので、優先度は高い。

**技術要件(すでに満たしているもの)**
- 公開 HTTPS の MCP エンドポイント(Streamable HTTP)
- **OAuth 2.1**。ChatGPT は API キーや mTLS を受け付けないため、これ一択
- `search` / `fetch` ツール(§10.2 のエイリアス)

**追加で必要なもの**
- **ドメイン所有の証明**: MCP を提供するのと同じドメインに `/.well-known/openai-apps` で
  検証トークンを置く。→ 実装済み(`OPENAI_APPS_VERIFICATION_TOKEN` を設定すると応答する)
- OpenAI Platform Dashboard での本人確認と、Apps Management の書き込み権限
- 公開URLとして生きているプライバシーポリシーと利用規約(プレースホルダや 404 は却下される)
- 正方形 PNG ロゴ、幅 706px(2x)のスクリーンショット、Web と モバイル両方を通したデモ動画
- ChatGPT の Web とモバイル両方でテストケースが通ること

**判断メモ**: Apps SDK にはウィジェット(独自 UI)を出す仕組みもあるが、
Soonish は「AI の中に UI を作る」プロダクトではない(Brief §12: Soonish 自身を
AI チャットアプリにしない)。**ツールのみの MCP アプリとして出す**のが設計と整合する。

### 10.7 ディレクトリ掲載(2026-08 再調査)

**「ユーザーが URL を貼る」以外に、各社のディレクトリに載せる道がある。**
そちらの方が体験は圧倒的に良い(ユーザーは探して有効にするだけ)。ただし審査がある。

| | ChatGPT アプリディレクトリ | Claude コネクタディレクトリ |
|---|---|---|
| 申請 | OpenAI Developer Platform から提出 | 自己申請 → Anthropic が審査 |
| 必須 | アイコン(64×64・5KB 未満)/ 名前 30 字 / 説明 / **プライバシーポリシー** / 利用規約 / スクリーンショット / **確認済みウェブサイト** / MCP サーバー | **全ツールの注釈**(read-only / destructive)/ **公開プライバシーポリシー** |
| 落ちる理由 | — | 注釈の欠落とポリシー不備が大半。ポリシー不備は即リジェクト |

**いま足りないもの: プライバシーポリシーと利用規約、独自ドメイン。**
ツール注釈は実装済み(`tools/list` の `annotations`)。

これは v1 の出荷条件ではないが、**「0 taps to use」を本当に満たすのはこちら**。
URL を貼る経路は、それまでの繋ぎと位置づける。

### 10.6 各 AI プロバイダー側で必要な手続き

**「MCP として使えるようにするために、各社に申請や登録が必要か」への答え:
ChatGPT・Claude・Grok については不要。ユーザーが自分の設定画面から URL を貼るだけ。**
必要なのは Soonish 側を公開 HTTPS で出すことだけである。

| クライアント | こちらで必要なこと | 相手に出す手続き |
|---|---|---|
| **Claude**(Web/デスクトップ) | 公開 HTTPS + OAuth 2.1。実装済み | **不要**。ユーザーが **カスタマイズ → コネクタ** に URL を貼る。無料プランでも 1 つは追加できる。**スマホのアプリからは追加できない**(2026-08 確認) |
| **ChatGPT**(コネクタ) | 公開 HTTPS + OAuth 2.1 + **DCR**(RFC 7591)。実装済み。`search`/`fetch` エイリアスも必須 | **不要**。ただしユーザー側の手間が重い: **パソコンのブラウザ**で開発者モードを有効化 → 「アプリとコネクタ」→ 作成。**スマホのアプリからは追加できない**(2026-08 確認) |
| **ChatGPT Apps ディレクトリ**に載せる場合 | ドメイン所有確認(`OPENAI_APPS_VERIFICATION_TOKEN`)+ 審査提出 | **必要**(§10.5)。ただし v1 の必須ではない |
| **Grok / xAI** | Bearer トークン(PAT)。アプリが発行してユーザーが貼る。実装済み | **不要** |
| **Gemini 個人アプリ** | — | **不可**。カスタムコネクタ非対応で、パートナーシップ以外の道がない。`ai.gemini.connect=off` で Unsupported 表示のまま出荷する |

つまり出荷前にこちら側でやるべきことは「**公開 HTTPS へのデプロイ**」と
「Sign in with Apple の疎通」の 2 つで、AI 各社への申請は(Apps ディレクトリを狙わない限り)無い。

### 10.4 レートリミット / 安全

- 接続(token)単位で read 60 req/min、write 10 req/min。
- write は 1 リクエスト 1 アイテム。バルク不可。
- すべての MCP 呼び出しを `activity_log` に記録(actor='ai:<service>')。

---

## 11. OAuth / Authentication

### 11.1 二系統の認証

| 用途 | 方式 |
|---|---|
| iOS アプリ ↔ API | Sign in with Apple → 自前 JWT(access 15min / refresh rotation, Keychain) |
| AI ↔ MCP | 自前 OAuth 2.1 Authorization Server + PAT |

### 11.2 OAuth 2.1 AS(MCP 用)要件

- **メタデータ**: RFC 8414(`/.well-known/oauth-authorization-server`)+ RFC 9728(`/.well-known/oauth-protected-resource` — MCP RS として AS を指す)。
- **クライアント登録**: DCR(RFC 7591, ChatGPT 用に必須)+ **CIMD(https URL を client_id として受理)** の両対応。DCR では `application_type` を要求(2026-07-28 準拠)。既知クライアント(Claude 等)の redirect URI は静的許可リストでも登録可。
- **フロー**: authorization code + PKCE(S256)のみ。implicit / password 不可。`iss` パラメータを返す(RFC 9207)。resource indicator(RFC 8707)受理。
- **同意画面**: Soonish のユーザー(Apple ログイン済みセッション)に、クライアント名と要求スコープ(read / write)を表示。ここで `ai_connections` レコードを作成し、初期 `write_mode='confirm'` を設定。
- **トークン**: opaque(ランダム 256bit)、DB にはハッシュのみ。access 1h / refresh 30d rotation(再利用検知で系譜ごと失効)。scope は `soonish:read` `soonish:write`。
- **PAT**: 設定画面から発行できるスコープ付き長命トークン(Grok xAI API のような Bearer 直指定クライアント用)。一覧・失効 UI を AI Connections 内に持つ。

### 11.3 AI Connections 画面との対応

- 接続状態はサーバーの `ai_connections` を表示。`service` の推定は OAuth クライアント名/CIMD ドメインから行い、判別不能なら 'other' として表示。
- 各サービス行の表示は feature flag で制御:
  `chatgpt.connect=on / claude.connect=on / grok.connect=on(PAT手順) / gemini.connect=off(unsupported表示)`。
- Connect ボタンは「接続手順ガイド」を開く(各 AI アプリ側でコネクタ URL を追加する手順。プラットフォーム側 UI からしか開始できないサービスが多いため、Soonish 側からは手順提示+URL コピーが正)。Disconnect はサーバー側 token 失効。

---

## 12. AI Write-back Permissions

- 接続ごとの `write_mode`: `confirm`(既定)/ `auto` / `deny`。
- 実行パス:

```
AI が write ツール呼び出し
 ├ deny    → isError: "この接続では書き込みが許可されていません"
 ├ auto    → 即時実行 → 結果返却 + activity_log
 └ confirm → pending_writes に積む
             → ツール結果: "保存リクエストを受け付けました。Soonish アプリでの承認後に反映されます"
             → iOS へ push 通知(APNs)。アプリ内・通知から 1 タップで承認/却下
             → 72h で expired
```

- MRTR / elicitation に依存しない(クライアント実装差が大きい)。AI 側には常に即座に確定的な応答を返し、確認はアプリ側で完結させる。これは「AI→Soonish で Soonish 側操作 0」原則の唯一の例外であり、既定が確認制である以上避けられない(auto に切り替えれば 0 操作)。
- `save_item` の write-back も dedupe(§9.4)を通す。既存アイテムに一致したら新規作成せず Context マージ。

---

## 13. Background Processing

Graphile Worker のジョブ(すべて冪等・ステージ独立):

| job | trigger | 内容 |
|---|---|---|
| `fetch_metadata` | item 作成 | OGP/oEmbed/HTML 取得(SSRF ガード付き fetcher)、canonical URL 確定、dedupe 再判定 |
| `cache_image` | fetch_metadata 後 | 画像取得→リサイズ→R2 保存→display_image 更新 |
| `enrich` | fetch_metadata 後 | Claude で DerivedContext 生成(structured outputs、バッチ化可) |
| `embed` | enrich 後 / note 更新時 | EmbeddingProvider でベクトル生成 |
| `import_parse` / `import_commit` | import フロー | §9 |
| ~~`evaluate_smart`~~ | — | **廃止**(下記) |
| `cleanup` | cron | 期限切れの pending_writes / scope / OAuth 認可コード、孤児になった Import アップロード |

**`evaluate_smart` を持たない理由(2026-08-08 の実装時判断)。**
§7.2 が「実体化しない(常に動的)」と定めている以上、キャッシュすべきものが無い。
件数だけをキャッシュすると、メンバーシップは動的なのに件数だけ古いという
最悪の組み合わせになる(「3件」と出ているのに開くと 5 件)。
Smart Collection は `smartRule` を SQL 条件に翻訳して都度評価する
(`packages/domain/src/services/smart-collection.ts`)。件数が重くなったら、
そのときに素直なマテビューを検討する。

**HTML から題名が取れない提供元がある(2026-08-09 調査)。**

| 共有元 | 題名 | 備考 |
|---|---|---|
| Google マップ | ❌ どの地点でも「Google Maps」 | **URL のパス**(`/maps/place/<名前>`)から拾う |
| YouTube / X / 食べログ / Wikipedia | ✅ OGP から取れる | |
| Instagram | ⚠️ 未確認 | ログイン壁の可能性 |

Google マップは地点名を JavaScript で描くので、HTML を取得しても出てこない。
スクレイピングではなく URL から取る(壊れにくく、相手にも負荷をかけない)。
`recoverTitle()` は**題名が提供元共通の文言だったときだけ**動く。

**iOS 17 以降、Google マップは共有時に URL しか渡さない**(iOS 16 まではテキストも
渡していた)。つまり地点名は端末側に存在せず、サーバーで補うしかない。
だから**共有拡張はホスト名を題名として送らない** — 送るとサーバー側の補完が
「ユーザーが付けた題名」と見なされて上書きされない。

- リトライ: 指数バックオフ最大 5 回 → ジョブごとの failure ハンドラで `derived_contexts` 不在のまま許容(**enrichment 失敗は保存の失敗にしない**)。
- LLM/embedding 呼び出しはユーザー単位の同時実行制限とデイリー予算カウンタを持つ(暴走コスト防止)。

---

## 14. Security / Privacy

- **データ分離**: 全 Repository が userId 必須+Postgres RLS。MCP/REST/Worker すべて同一経路。
- **トークン**: サーバー側は全トークンをハッシュ保存。iOS は Keychain(access group で本体/拡張共有)。
- **MCP 最小権限**: read/write スコープ分離、delete 非公開、レートリミット、PAT はスコープ付き・失効可能。
- **AI へ送るデータの最小化**: 検索結果は軽量表現、embedding・内部スコア・他アイテムの note 等は返さない。enrichment プロンプトにも他アイテムの情報を混ぜない。
- **SSRF 対策**: metadata fetcher は private IP / link-local への解決を拒否、リダイレクト上限、サイズ上限。
- **provenance 保持**: import 元・AI 書き込み元を SourceContext / activity_log に永続化。
- **削除**: 退会 → 30 日猶予付き完全削除ジョブ(R2 オブジェクト含む)。
- APNs トークン等のデバイス情報は `devices` テーブル(user_id, apns_token, last_seen)で管理し、失効を掃除。

---

## 15. Error Handling

- **API エラー封筒**: `{ error: { code, message, retryable, details? } }`。コードは安定文字列(`item_not_found` 等)。iOS は code→ユーザー文言辞書。
- **iOS**: 保存系はローカル成立が先なのでエラー UI をほぼ出さない。同期失敗はサイレントリトライ+Settings に控えめなステータス。致命的(認証失効)のみ明示。
- **MCP**: プロトコルエラーは JSON-RPC error、ツール実行の失敗は `isError: true` + AI が回復できる文面(「item_id が見つかりません。search_items で再検索してください」)。
- **Import**: ステージ別 status と `error` jsonb。部分成功を許す(パース不能レコードは skipped に計上して続行)。
- **Worker**: 前述リトライ+dead-letter(`error` 記録)。enrichment 系は失敗しても製品機能(保存・閲覧)を阻害しない。

---

## 16. Feature Flags

- `feature_flags` テーブル(グローバル+ユーザー上書き)→ `GET /v1/flags` → iOS はキャッシュして参照。
- v1 で定義するフラグ:

```
ai.chatgpt.connect / ai.claude.connect / ai.gemini.connect / ai.grok.connect
ai.gemini.reason = 'platform_limitation'      // unsupported 表示の理由文言
import.instagram / import.google / import.x / import.generic
import.sync.instagram / … (= 常に off, Plus 入口の表示制御)
mcp.protocol.2026_07_28 / mcp.legacy_sse      // プロトコル互換の kill switch
enrich.model / embed.model                    // モデル切替(サーバー側のみ)
rediscover.enabled / plus.paywall.visible
```

- 方針: **外部依存(AI サービス仕様・各社エクスポート仕様)に接する機能はすべてフラグ化**し、障害時・仕様変更時にリリースなしで無効化できる。

---

## 17. Soonish Plus / 将来拡張

- **Automatic Sync**: `import_jobs.mode='sync'` と `ImportAdapter` と対になる `SyncProvider` インターフェース(OAuth 接続・差分取得・webhook)だけを定義しておく。v1 では UI の「自動同期」入口 → Plus 予告シートのみ。
- **entitlements** チェックは `EntitlementService` に集約(UI 側は `plus.paywall.visible` フラグ)。課金は StoreKit 2 + サーバー検証(App Store Server API)を Plus 実装時に追加。
- MCP ツール・スキーマは additive に進化させる(ツール削除・引数破壊変更をしない)。プロトコル新リビジョンは VersionNegotiator への追加で対応。

---

## 18. 未決事項 / 実装前に必要なもの

1. ~~モック画像が未提供~~ → **2026-08-08 受領・§3.2 に反映済み**。~~「オート」タブの扱い~~ → **4タブで確定**(ユーザー決定)。残る確認事項:
   - 「保存の設定」「AIからの更新」画面の詳細モックが未提供(項目レベルの設計は §12 で代替可能)。
2. ドメイン(api.soonish.app / mcp.soonish.app)と App Group / Bundle ID の確定。
3. Embedding プロバイダの最終選定(既定案: OpenAI。日本語検索品質の比較評価を実装初期に 1 日で実施)。
4. 各社 Import エクスポート仕様の実装時点での再確認(Instagram / Google Takeout / X)。
5. Grok コンシューマアプリ・Gemini 個人アプリの MCP 対応状況は流動的 — 実装時に再調査し、feature flag 初期値を決める。

---

## 19. 付録: Backend スタック比較(TypeScript / Go / Rust / Cloudflare Workers)

前提の整理: §1 の「Cloudflare」は **R2(オブジェクトストレージ)のみ**であり、コンピュートは Cloudflare ではなくコンテナ(Fly.io / Cloud Run 等)を想定している。R2 は S3 互換 API なのでコンピュートの選択と独立。

### 比較表

評価軸は v1 の実装対象(多世代 MCP サーバー / OAuth 2.1 AS(DCR+CIMD)/ Import アダプタ群 / LLM enrichment)に対する適合度。

| 軸 | TypeScript (Hono/Node) | Go | Rust | Cloudflare Workers ネイティブ |
|---|---|---|---|---|
| MCP 公式SDK | **Tier 1**・最も機能完備、2026-07-28 対応済 | **Tier 1**(Google と共同メンテ)、2026-07-28 対応済 | Tier 2(rmcp)。2026-07-28 対応は beta | Agents SDK / `workers-oauth-provider` あり(TS) |
| OAuth 2.1 AS 自作(DCR+CIMD) | ライブラリ・参照実装が最多。実装コスト最小 | fosite 等はあるが DCR/CIMD は手組み多め | エコシステム薄い。ほぼフルスクラッチ | `workers-oauth-provider` が MCP 向け OAuth を提供(ただし CIMD 等は要確認) |
| LLM / Embedding SDK | Anthropic・各社とも第一級 | 公式 SDK あり(十分) | 公式 SDK が薄い領域あり | TS と同じ |
| Import パイプライン(大 ZIP 解析) | stream 処理で可。CPU バウンドは worker プロセス分離 | **得意**(並行処理・メモリ効率) | 得意 | **不利**: メモリ 128MB・CPU 時間制限。Instagram エクスポート(数百MB ZIP)の解析が制約に正面衝突 |
| 日本語検索(PGroonga)との組合せ | 外部 Postgres で自由 | 同左 | 同左 | D1 不可。外部 Postgres + Hyperdrive 必須(PGroonga 対応マネージド Postgres は選択肢が狭い) |
| ジョブ基盤 | Graphile Worker(Postgres 完結) | River / 自前 goroutine | 自前 | Queues + Durable Objects(設計を CF 前提に作り直し) |
| 実行時性能 / メモリ | 十分(v1 はユーザー単位の小規模データ。ボトルネックは LLM/DB) | 優秀 | 最高 | エッジ低レイテンシ(ただし DB が単一リージョンなら無意味) |
| 型安全・保守 | 中(strict TS + zod で補強) | 高 | 最高 | 中 |
| 開発速度(1人〜少人数) | **最速** | 中 | 低 | 中(CF 固有概念の学習コスト) |
| デプロイ | コンテナ | 単一バイナリ(最楽) | 単一バイナリ | 最楽(ただし上記制約内で) |

### 判断

**結論: TypeScript / Hono を維持(コンテナ実行)。** 理由:

1. v1 のボトルネックは実行性能ではなく **統合面積**(MCP 多世代対応・OAuth AS・各社 Import・LLM)。ここは TS エコシステムが最厚で、MCP TS SDK は「最も機能完備」な Tier 1 実装。
2. 性能要件はユーザー単位の数百〜数万アイテム規模で、支配項は LLM API と Postgres。言語の実行速度差は現れない。
3. Rust は SDK 成熟度(Tier 2 / 2026-07-28 beta)と開発速度の両面で v1 に見合わない。
4. **Go は正当な次点**。MCP Go SDK も Tier 1 であり、もし将来 Import/Sync パイプラインが CPU バウンドで肥大化したら、**worker だけ Go に切り出す**のが現実的な進化経路(API/MCP は TS のまま)。モノレポの `apps/worker` を差し替えるだけで済むよう、ジョブの入出力は DB テーブル経由に保っておく(現設計のまま)。
5. **Cloudflare Workers フルネイティブは v1 では不採用**。MCP + OAuth の道具立て自体は充実しているが、(a) 大容量 ZIP の Import 解析がメモリ/CPU 制限と衝突、(b) PGroonga を使える外部 Postgres + Hyperdrive 構成になり「エッジの利点」が消える、(c) ジョブ基盤を Queues/DO 前提に再設計することになる。
   ただし **Hono は Workers 互換**なので、将来 MCP エンドポイントだけを Workers に載せ替える(読み取り系をエッジ化する)選択肢は温存される。これも TS 維持の追加理由。

---

## 19.5 デプロイ構成(2026-08-08 検討)

### Cloudflare だけでは完結しない。理由は 1 つ

**PGroonga。** 日本語の語彙検索(§8)の中核で、「彼女と行きたくて保存した東京のお店」が
引けるかどうかがこれで決まる。そして PGroonga は:

- Cloudflare D1(SQLite)には入らない。pgvector も入らない
- Neon / Supabase / RDS などのマネージド Postgres にも**入らない**(拡張の追加を許していない)
- 拡張を入れた Postgres を自分で動かすしかない(`docker/postgres/Dockerfile` がそれ)

加えて Graphile Worker は Postgres の LISTEN/NOTIFY を掴んだ常駐プロセスを前提にする。
Workers の実行モデル(リクエスト単位)とは噛み合わない。

### 採る構成

| 層 | 置き場所 |
|---|---|
| DNS / TLS / CDN | **Cloudflare** |
| アップロード置き場 | **Cloudflare R2**(`S3BlobStore`。実装済み) |
| API + Worker | **Fly.io(東京 nrt)**。1 アプリ 2 process group |
| Postgres 17 + pgvector + PGroonga | **Fly.io(東京 nrt)**。`docker/postgres/Dockerfile` |

**Fly.io を選んだ理由は東京リージョン。** 保存のたびにサーバーへ往復するので、
レイテンシが体感に直結する。Railway / Render はどちらも最寄りがシンガポール以遠で
100ms 以上乗る。手順は `docs/deploy.md`。

**API とワーカーは 1 つのアプリの 2 つの process group にする。** 同じイメージから
立ち上がるので版がずれない。別アプリにすると、同じ Domain Services を共有しているのに
片方だけ古い状態になり、型では気づけないまま挙動だけが食い違う。

Cloudflare は使う。ただし**計算と DB は Cloudflare の外**に置く。

### 全部 Workers に載せる場合に必要な作り替え(v1 では採らない)

1. Postgres は結局外部。Hyperdrive 経由になるだけで、PGroonga 入りの Postgres は自前で要る
2. Graphile Worker → Cloudflare Queues への置き換え(`JobQueue` ポートがあるので差し替え自体は局所)
3. Import の ZIP 展開が Workers の CPU 時間に収まるかの検証
4. `node:crypto` / `node:fs` 依存の棚卸し

**1 が消えない以上、2〜4 を払っても「Cloudflare だけ」にはならない。** だから v1 では採らない。
将来 PGroonga を捨てる判断をするなら、そのときに再検討する。

---

## 20. 実装ハンドオフガイド(実装担当エージェント向け)

このセクションは、設計者と別のエージェント/開発者が実装を引き継ぐことを前提に書かれている。**実装前に本ドキュメント全体を読むこと。迷ったら §0 の設計原則に立ち返る。**

### 20.1 最初に知るべきこと

- **既存コードは前提にしない**。リポジトリ内の既存 `Soonish/` / `SoonishShare/` スキャフォールドは本設計の対象外であり、参照せず置き換える(流用するかは実装者の判断だが、設計との整合が優先)。
- **モック画像が UI の正**。レイアウト・配色・文言はモックに従い、独自判断で変えない。不明点は実装を止めず「モック準拠の最小解釈」を選び、TODO コメントで明示する。
- **Brief の UX 原則が全判断の上位**: 保存は2操作以内・必須入力ゼロ、保存はローカルで即成立、AI 推定とユーザー入力は絶対に混ぜない。
- 用語対応: AI Connections=「いつものAI」、write-back 設定=「AIからの更新」、Rediscover=「おすすめの再発見」、Settings=「プロフィール」。

### 20.2 リポジトリ構成(目標形)

```
soonish/
├ docs/soonish-v1-design.md      ← 本書(Source of Truth)
├ ios/
│   ├ Soonish.xcodeproj
│   ├ Soonish/                   ← アプリ target(Features/)
│   ├ SoonishShare/              ← Share Extension target
│   └ Packages/
│       ├ SoonishCore/           ← Models / Persistence / SyncEngine / APIClient / FeatureFlags
│       └ SoonishUI/             ← デザイントークン・共通コンポーネント(§3.5 準拠)
└ server/                        ← pnpm workspace
    ├ apps/api/                  ← Hono(REST + MCP + OAuth)
    ├ apps/worker/               ← Graphile Worker
    └ packages/{domain,db,adapters,mcp}/
```

### 20.3 実装順(マイルストーン)

各マイルストーンは「動くもの+完了条件(DoD)」を持つ。**縦に薄く通す**こと(全レイヤを少しずつ)。

| M | 内容 | DoD | 状態(2026-08-08) |
|---|---|---|---|
| M0 | モノレポ整備: server workspace(strict TS, drizzle, マイグレーション, CI)、ios プロジェクト再構成(4タブ骨格+SoonishUI トークン) | `pnpm test` と Xcode ビルドが CI で通る | ✅ 完了 |
| M1 | **保存の縦串**: SIWA 認証 → `POST /v1/items` → SwiftData 表示。Share Extension(Outbox→BG URLSession→再送)。`GET /v1/sync` 差分同期 | 実機で Safari 共有→2操作で保存→ホームに表示。機内モードでも保存成立し復帰後同期 | 🟢 **サーバー・iOS とも実装済み**(SIWA の疎通のみ未確認) |
| M2 | **Context の縦串**: fetch_metadata / cache_image / enrich / embed ワーカー、Detail 画面、intent/note/status/outcome 編集 | 保存後 <30s で画像+DerivedContext が付く。enrichment 失敗でも保存は無傷 | 🟡 **サーバー完了 / iOS の詳細画面が未着手** |
| M3 | **検索とコレクション**: PGroonga+pgvector ハイブリッド検索(RRF)、検索画面、Collections / Smart Collections、Rediscover / Related | §8 の日本語例クエリ3つが期待アイテムを上位に返す | 🟡 **サーバー完了(Smart Collections の評価器のみ未実装)/ iOS 未着手** |
| M4 | **MCP + OAuth**: AS(DCR+CIMD+PKCE)、MCP サーバー(stateless コア+VersionNegotiator)、read ツール一式+`search`/`fetch` エイリアス、scope_token、「相談」ボタン | Claude と ChatGPT(Developer mode)から接続し `search_items`→`get_item` が通る | 🟢 **サーバー完了 + iOS の AI ピッカー/接続チュートリアル実装済み** / 実クライアント接続の確認のみ未実施(公開デプロイが要る) |
| M5 | **Write-back**: write ツール、write_mode 分岐、pending_writes+APNs 通知+承認 UI(「AIからの更新」) | AI の「土曜行くことにした」→ confirm フロー→アプリ承認→ status=planned | 🟡 **サーバー完了(承認まで通しで検証済み)/ APNs 送信と iOS の承認 UI 未着手** |
| M6 | **Import**: アップロード→adapter 判定→プレビュー→commit→履歴。Instagram/Google/X/Generic | 実データの Instagram エクスポート ZIP が dedupe 込みで取り込める | ✅ 完了(実データ ZIP は未検証) |
| M7 | 仕上げ: feature flags 配線、Plus 入口(ロック表示)、アクセシビリティ確認、TestFlight | Brief §19 の v1 スコープ表と突合して欠落ゼロ | ⚠️ TestFlight 以外は完了 |

### 20.4 実装規約

- **Server**: TypeScript strict。入出力は zod スキーマで検証し、型は zod から導出。エラーは §15 の封筒形式のみ。DB アクセスは `ScopedRepo(userId)` 経由以外を lint で禁止。LLM 呼び出しは structured outputs(§5)を使い、プロンプトは `packages/adapters/enrich/prompts/` にバージョン付きで置く。
- **iOS**: SwiftUI + @Observable。ナビゲーション・タブ・検索はシステム API(§3.5 の Liquid Glass 方針を厳守)。文字列はモックの日本語をそのまま `String Catalog` に登録。
- **テスト**: Domain Services と Import Adapter はユニットテスト必須(実エクスポートのサンプルを fixtures に)。MCP は各プロトコル世代(2025-06-18 / 2025-11-25 / 2026-07-28)ごとの結合テストを持つ。
- **マイグレーション**は §2 のスキーマをそのまま初期マイグレーションにする(改変時は本書も更新)。
- **本書の更新義務**: 設計と実装が乖離する判断をした場合、コードではなく先に本書を直し、コミットに `[design]` を付ける。

### 20.5 ハマりどころ(設計時調査からの申し送り)

- ChatGPT 接続は **DCR 必須・Bearer 直指定不可**。DCR を CIMD に「整理」して消さないこと(§10.0)。
- ChatGPT の非 Developer mode コネクタは `search` / `fetch` という**ツール名そのもの**を要求する。エイリアスを削らない。
- MCP の旧世代クライアントは `initialize` を送ってくる。VersionNegotiator が応答しても**サーバー状態は持たない**(見せかけセッション)。状態はすべて scope_token 等のハンドル経由。
- Share Extension でメタデータ取得や DB オープンをしたくなるが、**しない**(メモリ制約と起動速度。§3.4)。
- enrichment の失敗を保存のエラーにしない。`derived_contexts` 不在は正常系。
- Gemini 個人アプリは接続不可のまま出荷する(`ai.gemini.connect=off`、Unsupported 表示)。対応を「実装」しようとしない。
- **iOS をシミュレータで動かすときは `CODE_SIGN_IDENTITY="-"`(アドホック署名)でビルドする。**
  `CODE_SIGNING_ALLOWED=NO` だと entitlement が付かず、Keychain が
  `errSecMissingEntitlement`(-34018)を返してサインインごと失敗する。CI のビルド確認は
  署名なしのままでよい(起動しないため)。
- **共有が要らないものを共有コンテナ / 共有 Keychain に置かない。** SwiftData を App Group に
  置くと entitlement 不在時に fatalError で即死し、Keychain のアクセスグループを指定すると
  -34018 になる。どちらも「Share Extension は Outbox しか触らない」という設計から不要で、
  外した方が壊れ方ごと消える(両方とも実際に踏んだ)。

### 20.6 現在の実装状況(2026-08-08)

#### できているもの

```
server/                       pnpm workspace。213 テスト全通過(うち約140件は実 Postgres)
  packages/db/                drizzle スキーマ + マイグレーション + 統合テスト基盤
  packages/domain/            エラー封筒 / ScopedRepo / dedupe / 各 Repo / 各 Service
                              Item, Sync, Search, Discovery, Scope, OAuth, AiSetup, FeatureFlag
  packages/adapters/          SSRF ガード付き fetch / OGP 抽出 / Claude enrich / embedding
                              Import アダプタ(Instagram/Google/X/Generic JSON/CSV)+ BlobStore
  packages/mcp/               ステートレスコア + 世代折衝 + ツール 12 種
  apps/api/                   REST + MCP トランスポート + OAuth 2.1 AS
  apps/worker/                fetch_metadata / cache_image / enrich / embed / import_parse /
                              import_commit / cleanup
docker/postgres/              pgvector + PGroonga 入りの Postgres イメージ

ios/                          ビルド警告ゼロ。SoonishCore 32 テスト通過
  Packages/SoonishCore/       Outbox(ファイルベース)/ APIClient / SwiftData /
                              SyncEngine / ItemStore / Keychain / AI セットアップ型
  Packages/SoonishUI/         デザイントークン + カード + IntentChip + ConsultButton
  Soonish/                    4タブ / ホーム(実データ表示)/ AI ピッカー + 接続チュートリアル /
                              詳細 / 検索 / 承認 / ファイルから取り込む(手順→選択→プレビュー→履歴)/
                              コレクション(作成・改名・削除・出し入れ・smart の自動評価)
  SoonishShare/               共有シート(表示時点で保存成立 → Outbox へ)
```

**通しで検証済みの経路**(ローカルの実サーバー + 実 Postgres に対して実行):

| 経路 | 結果 |
|---|---|
| `POST /v1/items` → 保存 | intent / sourceService まで正しく格納 |
| 同じ id で再送 | 200(重複を作らない) |
| `GET /v1/sync` → カーソル → 再取得 | 1件 → 0件(取りこぼしも重複もなし) |
| `PATCH` で status=planned | plannedAt が自動で入る |
| `GET /v1/search?q=カフェ` | PGroonga で日本語ヒット |
| MCP `server/discover` | 4世代を告知 |
| MCP `tools/list`(2026-07-28) | 12ツール + resultType/ttlMs/cacheScope |
| MCP `initialize`(2025-06-18) | 旧世代として折衝が成立 |
| MCP `search_items`(日本語) | メモ付きで 1 件返る |
| MCP `set_status`(confirm) | 承認待ちに積まれ、即時反映されない |
| アプリから承認 | status=done に反映、承認待ちが空になる |
| iOS アプリ起動 → 相談 → AI ピッカー | シートが開き、未サインイン状態を正しく表示 |
| Import: ZIP アップロード → プレビュー | Instagram の ZIP を自動判定、3件・重複0 を表示 |
| Import: commit | 3件が保存物として増え、検索に載る |
| Import: 同じ ZIP を再投入 | 重複 3 / 取り込み可能 0(増えない) |
| iOS からファイル選択 → プレビュー → 取り込む | 5件が取り込まれ、履歴に「5 件を取り込みました」 |
| smart コレクション作成(source_service=instagram) | 保存済みの 8 件が自動で入る |
| smart のルールに語彙外フィールドを入れる | 400。SQL に到達しない |
| manual コレクションにアイテムを追加 | 件数が 1 になる(以前は常に 0 だった) |
| コレクション画面から「このコレクションで相談」 | その範囲に閉じた scope が発行され、検索が 8 件に絞られる |

#### 未着手・未確認

| 項目 | 状態 | 理由 |
|---|---|---|
| **本番デプロイ** | ✅ 完了(2026-08-08) | Fly.io 東京。`https://soonish.fly.dev`。API 2 台 + ワーカー 1 台 + Postgres(PGroonga 4.0.6 / pgvector 0.8.6)。OAuth ディスカバリ・MCP の 401+`WWW-Authenticate`・dev-auth 封鎖を確認済み |
| **Sign in with Apple の疎通** | 未確認 | Apple Developer アカウントと App ID / Services ID / キーが要る。iOS 側のボタンと検証ロジックは実装済みで、**開発用サインイン(`DEV_AUTH_ENABLED=1`、localhost 限定)で迂回して開発を進められる状態**にしてある |
| MCP の実クライアント接続 | 未確認 | ChatGPT / Claude から繋ぐには公開 HTTPS デプロイが必要。プロトコル層はテストと手動で検証済み |
| APNs 送信 | 未実装 | 証明書が要る。承認キューと承認 UI は動作確認済み |
| Smart Collections の評価器 | 未実装 | `smart_rule` の格納までは実装済み |
| コレクションの作成・編集 UI | 未実装 | サーバー API は動作済み(`POST /v1/collections` ほか) |
| Import: 実データでの検証 | 未確認 | 各社の実エクスポート ZIP は個人情報の塊でリポジトリに置けない。構造の癖(JS 代入文・GeoJSON・string_map_data・文字化け・BOM)は合成データで固定済み。**実物を 1 回通したら、ずれた箇所をアダプタに反映すること** |
| Import: 自動同期(Plus) | 入口のみ | `import_jobs.mode='sync'` は未使用 |
| TestFlight 配信 | 未着手 | Apple Developer アカウントが要る |
| 退会 API | 未実装 | 削除ロジック(`CleanupService.purgeDeletedUsers`)とテストは用意済み。呼び出し口が無いだけ |
| `cleanup` の定期実行 | 未設定 | ジョブは実装済み。cron の登録は運用側(デプロイ時) |
| M7 仕上げ | 一部 | feature flags は動作。Plus 入口とアクセシビリティ確認が残り |
| 画像の R2 複製 | 未実装 | `ObjectStore` インターフェースのみ。未設定時は元 URL を使う |
| 「相談」からのスコープ絞り込み | 一部 | ホーム(everything)は実装済み。コレクション/検索結果を指すスコープは AIPickerSheet に渡す配線が残り |

#### 開発コマンド

```bash
# DB(どちらか)
docker compose -f docker/compose.yaml up -d
cd server && ./scripts/setup-db.sh               # Homebrew の Postgres を使う場合

cd server
pnpm install && pnpm typecheck && pnpm test
DATABASE_URL=postgres://soonish:soonish@localhost:5432/soonish_dev \
  pnpm --filter @soonish/db db:migrate
DATABASE_URL=postgres://soonish:soonish@localhost:5432/soonish_dev \
  JWT_SIGNING_SECRET=dev-only-secret-at-least-16-chars pnpm dev:api

cd ios && xcodegen generate && open Soonish.xcodeproj
cd ios/Packages/SoonishCore && swift test
```

#### 次の着手点

1. **Sign in with Apple**(最優先)。App ID と Services ID を作り、`api.signInWithApple(identityToken:email:)`
   に繋ぐ。開発用サインインはあくまで迂回路で、これが通るまで出荷できない。
2. **公開 HTTPS へのデプロイと MCP の実接続**。ChatGPT / Claude から実際に繋いで、
   DCR・OAuth 同意画面・`search`/`fetch` エイリアスまで通しで確認する。
   ここを通すまで「0 taps to use」は成立していない。
3. **実エクスポートでの Import 検証**。自分のアカウントの Instagram / Google / X の ZIP を
   1 回ずつ通し、ずれた箇所をアダプタに反映する(§9.2 の detect/parse)。
4. コレクションの作成・編集 UI と、「相談」のスコープ絞り込みの配線。
5. M7 の残り(Plus 入口の表示、アクセシビリティ確認、TestFlight)。
