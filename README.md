# Soonish

Web・SNS・写真・メモで見つけた「あとで使いたいもの」を最少操作で保存し、
普段使っている AI(ChatGPT / Claude / Gemini / Grok)から使えるようにする、**個人 Context Layer**。

Soonish 自身は AI チャットアプリにならない。ユーザーは「AI 用のデータベースを作っている」という感覚を持たず、
普通に保存しているだけで Context が育つ — それが目指す体験。

> **2 taps to remember. 0 taps to use.**

## ドキュメント

| | |
|---|---|
| **設計書(Source of Truth)** | [`docs/soonish-v1-design.md`](docs/soonish-v1-design.md) |
| 実装ガイド(マイルストーン・規約・ハマりどころ) | 設計書 §20 |
| 実装エージェント向け要約 | [`CLAUDE.md`](CLAUDE.md) |

実装判断はすべて設計書に従う。設計と実装が乖離する判断をしたときは、**先に設計書を更新**してから実装する。

## 構成

```
docs/         設計書
server/       TypeScript / Hono + Postgres(pgvector + PGroonga)+ Graphile Worker
  apps/api        REST(iOS 用)+ MCP Server(AI 用)+ OAuth 2.1 AS
  apps/worker     メタデータ取得 / enrichment / embedding / Import
  packages/db     drizzle スキーマ・マイグレーション
  packages/domain Domain Services(REST と MCP が共有)
ios/          Swift 6 / SwiftUI / iOS 26+(Liquid Glass)
  Soonish         アプリ本体(ホーム / ライブラリ / 検索 / プロフィール)
  SoonishShare    共有シート拡張(保存は2操作以内)
  Packages/       SoonishCore(モデル・同期)/ SoonishUI(デザイントークン)
legacy-v0/    旧スキャフォールド(別プロダクト)。設計書 §20.6 参照
```

## 開発

### 必要なもの

- Node 24 / pnpm 11
- Xcode 26 以上(iOS 26 / Swift 6.2 tools)
- XcodeGen (`brew install xcodegen`)
- Postgres 16 + pgvector + PGroonga(サーバーを動かす場合)

### サーバー

```bash
# Postgres(pgvector + PGroonga)。どちらか一方
docker compose -f docker/compose.yaml up -d
cd server && ./scripts/setup-db.sh   # Homebrew の Postgres を使う場合

cd server
pnpm install
pnpm typecheck
pnpm test
pnpm dev:api                              # http://localhost:8787/health
```

スキーマ(`packages/db/src/schema.ts`)を変更したら必ずマイグレーションを再生成する。
忘れると CI が差分を検出して落ちる。

```bash
pnpm --filter @soonish/db db:generate
DATABASE_URL=postgres://... pnpm --filter @soonish/db db:migrate
```

### iOS

`Soonish.xcodeproj` は XcodeGen の生成物なのでリポジトリに入れない。

```bash
cd ios
xcodegen generate
open Soonish.xcodeproj

cd Packages/SoonishCore && swift test
```

## 進捗

設計書 §20.3 のマイルストーン順に、縦に薄く通して実装する。

**サーバーは M1〜M5 相当まで実装済み(129 テスト)。iOS は保存の縦串と AI ピッカーまで。**
「保存 → 同期 → 検索 → MCP 経由で AI が読む → 書き戻しを承認」までローカル実環境で通しで検証済み。
詳細・検証結果・次の着手点は設計書 §20.6。

- [x] **M0** モノレポ整備(server workspace / iOS 骨格 / デザイントークン / CI)
- [x] **M1** 保存の縦串(保存 / 差分同期 / Outbox / Share Extension)— SIWA の疎通のみ未確認
- [x] **M2** Context の縦串 — サーバー(メタデータ取得 / enrichment / embedding)/ ⬜ iOS 詳細画面
- [x] **M3** 検索とコレクション — サーバー(ハイブリッド検索 / 再発見 / 関連)/ ⬜ iOS 画面・Smart Collections 評価器
- [x] **M4** MCP + OAuth(ステートレス MCP / OAuth 2.1 AS / AI ピッカー + 接続チュートリアル)/ ⬜ 実クライアント接続確認
- [x] **M5** Write-back(write ツール / 承認キュー / 承認 API)/ ⬜ APNs・iOS 承認 UI
- [ ] **M6** Import(Instagram / Google / X / 汎用ファイル)
- [ ] **M7** 仕上げ(Plus 入口 / アクセシビリティ / TestFlight)

**次の最優先は Sign in with Apple。** ここが通ると iOS から実データが見えるようになり、
残りの画面実装が一気に進む(サーバー API は全て動いている)。
