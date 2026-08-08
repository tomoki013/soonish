# Soonish — 実装エージェント向けガイド

## まず読むもの

**`docs/soonish-v1-design.md` が唯一の Source of Truth。** 実装判断はすべてこの設計書に従うこと。
特に §0(設計原則)、§3.5(Liquid Glass 方針)、§20(実装ハンドオフガイド)、
**§20.6(現在の実装状況と次の着手点)**。

## 前提

- Soonish = 「あとで使いたいもの」を最少操作で保存し、ChatGPT/Claude/Gemini/Grok から MCP 経由で利用できる個人 Context Layer。UX 原則は **「2 taps to remember. 0 taps to use.」**
- UI はユーザー提供のモック画像が正。配色は cream / sage green / muted olive。AI 的表現(sparkle・ロボット)は禁止、AI 機能の文言は「相談」。

## 現在地(2026-08-08)

**M1〜M7 まで実装済み(TestFlight 配信を除く)。**
サーバー 213 テスト / iOS SoonishCore 32 テスト通過、ビルド警告ゼロ。
「保存 → 同期 → 検索 → MCP → 書き戻し承認」「Import(ZIP → プレビュー → 取り込み)」
「コレクション(manual / smart)→ 範囲を絞った相談」をローカル実環境で通しで検証済み
(設計書 §20.6 に結果)。

**本番は稼働中: `https://soonish.fly.dev`**(Fly.io 東京。手順は `docs/deploy.md`)。
アプリの接続先は**シミュレータ=ローカル / 実機=本番**に自動で切り替わる
(`SOONISH_API_BASE_URL[sdk=...]`)。構成で分けると Xcode の Run が既定で Debug を使うため、
実機が localhost を向いて繋がらなくなる。

**残っているのは実機とアカウントが要るもの。**
1. Sign in with Apple の疎通(実機から)
2. ChatGPT / Claude からの MCP 実接続
3. 端末側 AI の推論(シミュレータに Apple Intelligence が無い)
4. R2 のバケット作成(未設定。Import だけが動かない)

なお **MCP を使えるようにするために各 AI 社への申請は要らない**(ChatGPT Apps
ディレクトリに載せる場合を除く)。根拠と各社の要件は設計書 §10.6。

```
server/   pnpm workspace。apps/{api,worker} + packages/{db,domain,adapters,mcp}
ios/      XcodeGen。SoonishCore(Outbox/APIClient/SwiftData/Sync)+ SoonishUI + 4タブ + 共有シート
docker/   pgvector + PGroonga 入りの Postgres イメージ
```

```bash
cd server && ./scripts/setup-db.sh     # または docker compose -f docker/compose.yaml up -d
cd server && pnpm typecheck && pnpm test
pnpm --filter @soonish/db db:generate  # schema.ts を変えたら必須。CI が差分で落ちる
cd ios && xcodegen generate            # Soonish.xcodeproj は生成物、コミットしない

# シミュレータで起動するときはアドホック署名。CODE_SIGNING_ALLOWED=NO だと
# entitlement が付かず、Keychain が -34018 でサインインごと失敗する
xcodebuild build -project ios/Soonish.xcodeproj -scheme Soonish \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=NO
```

## 確定済みの意思決定(再検討しない)

- バックエンド: **TypeScript / Hono + Postgres(pgvector + PGroonga)+ Graphile Worker**、コンテナ実行(比較検討は設計書 §19)。
- デプロイ: **Fly.io(東京)+ Cloudflare R2**。手順は `docs/deploy.md`(設計書 §19.5)。
  Cloudflare は DNS / TLS / R2 まで。計算と DB は外。
  PGroonga がマネージド Postgres にも D1 にも入らないため、Workers に全部載せても
  「Cloudflare だけ」にはならない。アップロードは `S3BlobStore` で R2 に置く。
- iOS のバンドル ID は **`io.tmkch.soonish`**(`com.soonish.app` は他所が取得済みで登録できない)。
  App Group は `group.io.tmkch.soonish`。Team は `7GU925RQ99`。
- iOS: Swift 6 / SwiftUI / iOS 26+、**Liquid Glass はシステムコンポーネント優先**(タブバー・ナビバー・検索バーを自作しない)。
  タブは **3 つ(ホーム / ライブラリ / 検索)+ 右上のプロフィール**(2026-08-09 変更。§3.2)。
  検索は `Tab(role: .search)`。
- MCP: ステートレスコア + プロトコル世代折衝。**ChatGPT 向けの DCR と `search`/`fetch` エイリアスは削除禁止**(消すと ChatGPT から繋がらなくなる)。
- Gemini 個人アプリは接続不可のまま出荷(feature flag off)。
- AI 推定値(derived_contexts)とユーザー入力(note/intent 等)はデータモデル・API 表現の両方で分離。混ぜない。
- Smart Collection は**実体化しない**(設計書 §7.2)。だから `evaluate_smart` ジョブは持たない。
  件数だけキャッシュすると「3件と出ているのに開くと 5 件」になる。
- AI 推定は**端末(Apple Foundation Models)が先、サーバー(Claude)が取りこぼしを拾う**(§5.5)。
  置き換えない — 非対応端末・MCP 経由の保存・Import が穴になる。
  出所は `derived_contexts.generated_by` に必ず残す。

## 規約(要点)

- Server: strict TS + zod。エラーは設計書 §15 の封筒形式。**DB アクセスは `ScopedRepo(userId)` 経由のみ** — 他人のデータが混ざる事故を型と実装の両方で防ぐ。
- ジョブは冪等。**enrichment の失敗を保存の失敗にしない**(DerivedContext 不在は正常系)。
- 統合テストは実 Postgres を使う。`fileParallelism: false`(DB を共有するため)。
  **`afterAll` はファイルのトップレベルに置く。** describe の中に置くと最初の describe の
  終了で接続が閉じ、後続が CONNECTION_ENDED で落ちる(3 回踏んだ)。
- **API とワーカーで共有するパスを cwd 基準で解決しない。** 起動ディレクトリが違うので
  同じ相対パスが別の場所を指す(Import のアップロードで踏んだ。設計書 §9.6)。
- ユーザーに見せるエラー文面に例外の `String(error)` を混ぜない。内部のキーが露出する。
- **`sql\`\`` の中にカラム参照を書かない。** テーブル文脈が無いので修飾なしの `"id"` に展開され、
  別テーブルの同名列と突き合わされて黙って 0 件になる(コレクション件数で実際に踏んだ)。
  相関サブクエリが要るときは、別クエリ + JS 側の突き合わせにする。
- **`displayTitle` は機械が作るスナップショット。上書きしてよい。**
  ユーザーが付けた題名は `titleOverride` という別の列に入る(§5)。
  上書きを避けると、共有時の暫定の題名が永久に残る。
- **「端末が推定済みならスキップ」は `enrich` にだけ置く。** `fetch_metadata` に置くと、
  推定が付いているアイテムの題名と画像が一切取得されなくなる(実際に踏んだ)。
- **同期カーソルの id を空文字にしない。** `id > ?` の比較で uuid 列に空文字が渡り、
  `invalid input syntax for type uuid` で落ちる。一度でも空のカーソルを返すと
  クライアントが保存して送り返すので、**以降の同期がすべて 500 になる**(本番で踏んだ)。
  「まだ何も無い」はゼロ UUID で表す。
- **導出値(件数など)を差分同期に載せない。** 行の `updated_at` が変わらないまま
  中身だけ古くなる。画面側で取り直す(設計書 §7.2)。
- iOS: **Share Extension は DB を開かない。** Outbox(App Group 上のファイル)に書くだけ(§3.4)。
  SwiftData は App Group に置かない(entitlement 不在時に fatalError で即死するため。§20.6)。
- **`NSExtensionPrincipalClass` は必ずモジュール名で修飾する**(`$(PRODUCT_MODULE_NAME).X`)。
  裸のクラス名だと実行時に principal class が見つからず、共有シートが真っ白のまま固まる。
  エラーはアプリのログではなく extensionkit のログにしか出ないので気づけない。
  確認: `xcrun simctl spawn <device> log show --predicate 'process CONTAINS "SoonishShare"'`
- **共有された添付の型を決め打ちしない。** 同じ `public.url` でも提供元によって
  `URL` / `String` / `Data` のどれで返すかが違う。`as? URL` だけで見ていたため、
  Google マップからの共有が空になり、**空のまま保存されて誰にも見えず消えた**。
  取れなかったら保存せず、その場で失敗を伝える。
- **`aspectRatio(.fill)` に高さだけ与えない。** 画像の実寸に応じてビューの横幅が広がり、
  画面がはみ出す。`clipShape` は見た目を切るだけでレイアウトは縮まない。
  `Color.clear` に固定サイズを与えて `overlay` に画像を置き、`clipped()` する。
- **Xcode を開いたまま `xcodegen generate` しない。** プロジェクトを丸ごと書き直すので、
  Xcode が古い状態を掴んだままビルドが壊れる。閉じてから生成する。
- **拡張の UI は何も待たずに描く。** 添付の読み込み(`loadItem`)や保存を await してから
  画面を組み立てると、返ってこない提供元でシートが固まる。内容は後追いで埋める。
- シートの「閉じる/決める」は**バツとチェックで統一**(`DismissButton` / `ConfirmButton`)。
  ただし**ヘッダーを自前の `HStack` で組まない。** `NavigationStack` + `.toolbar` に任せる。
  自前だと余白も字面もシステムと揃わず、アイコンだけが浮いて見える。
- **共有シートは `UISheetPresentationController` に載せる**(全画面で埋めない)。
  iPhone 標準のシートと見え方を揃える。
- **共有拡張からホスト名を題名として送らない。** 送るとサーバーの補完が
  「ユーザーが付けた題名」と見なされ上書きされない(Google マップが
  `maps.app.goo.gl` のままになっていた)。本物の題名が無ければ空で渡す。
- **共有された値を 1 つ取れた時点で打ち切らない。** Google マップは「店名」と「URL」を
  別々に渡すので、URL で止めると店名を捨てる。題名も**ホストよりテキストを優先**する
  (`maps.app.goo.gl` が題名になり「情報が 0」に見えた)。
- **一覧の行は必ず開けるようにする。** シェブロンがあるのに押せない行は、壊れているのと
  見分けがつかない。まだ中身が無いなら「準備中」と言葉で伝えて、押せる見た目をやめる。
- **下部固定ボタンは `safeAreaInset` だけでは足りない。** スクロール余白にならず最後の行が
  ボタンの下に潜るので、`contentMargins(.bottom, _, for: .scrollContent)` も併せて指定する。
- 端末側 AI の推論は **MainActor に置かない**。UI と同じアクターで回すと画面が引っかかる。
- iOS: @Observable MVVM、文言はモックの日本語を String Catalog に登録。
- 設計と実装が乖離する判断をしたら、**先に設計書を更新**してから実装する(コミットに `[design]`)。
