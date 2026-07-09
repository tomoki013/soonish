# Soonish

やりたいことを残す、ローカル保存の小さな棚アプリ（iOS / SwiftUI / SwiftData）。

設計書: `soonish_design_spec_wireframes.md`（v0.1 Draft）に準拠。

## 構成

- **UI:** SwiftUI（iOS 17+）
- **保存:** SwiftData（端末内のみ、サーバー送信なし）
- **ローカライズ:** String Catalog（英語デフォルト / 日本語）
- **バックアップ:** JSON 書き出し / 追加読み込み

```
Soonish/
  App/           SoonishApp, RootView（起動画面 → メイン切替）
  Models/        WantItem, ShelfCategory, WantStatus, WantFeeling, ShelfColor
  Views/
    Launch/      毎回表示する起動画面（0.9秒フェード）
    Shelf/       棚一覧（2カラムカード + 棚板ライン + 最近のこしたもの）
    Add/         のこすシート（棚チップ / 気になる度 / URL / Mapsリンク）
    Category/    棚の中身（背景にカテゴリ色をうっすら）
    ShelfEdit/   棚の追加・名前変更・色変更・並び替え・削除
    Item/        アイテムカード / 詳細 / 編集
    Find/        さがす（タイトル・メモ・URL・棚名の単純検索）
    Library/     やったもの / しまったもの
    Settings/    設定・バックアップ・プライバシー
  Components/    下部固定ナビ、空状態、控えめグラス
  Services/      初期棚シード、JSONバックアップ、Google Mapsリンク検証
  Localization/  Localizable.xcstrings
```

## Xcode プロジェクトの生成（Mac で実行）

このリポジトリはソース一式 + [XcodeGen](https://github.com/yonaskolb/XcodeGen) の `project.yml` を含みます。

```sh
brew install xcodegen
xcodegen generate
open Soonish.xcodeproj
```

XcodeGen を使わない場合は、Xcode で新規 iOS App（SwiftUI / SwiftData なしテンプレートで可）を作成し、`Soonish/` フォルダの中身をターゲットに追加してください。日本語ローカライズはプロジェクト設定の Localizations に Japanese を追加すると有効になります。

## 実装メモ（設計書との対応）

- 起動画面は毎回約0.9秒表示してフェードアウト（§11）
- 下部ナビは固定・アイコンのみ・上端に薄い境界線・中央の＋のみ軽く強調（§5.3）
- 棚削除時、中のアイテムは内部システム棚「未分類」へ移動（§8.5）。未分類はアイテムがある時だけ棚画面に表示
- Google Mapsリンク欄は `google.com/maps` / `maps.google.com` / `maps.app.goo.gl` のみ受け付け、それ以外は「Google Mapsのリンクだけ入れられます。」を表示（§9.2）
- バックアップは `soonish-backup-YYYY-MM-DD.json`、読み込みは追加インポートで既存IDはスキップ（§21）
- 色は `colorId` 経由で解決し、将来のダークモード対応に備えてハードコードしない（§25.2）
- ダークモード切替UI・通知・Widget・Share Extension・AIは v1 スコープ外（§2.4）

## 追加実装（v1スコープ外だが体験を変えないもの）

- **システム追従のダークモード**（§27.4）: 切替UIは方針どおり出さず、`ShelfColor` がライト/ダークで色を出し分け。その他はシステムカラーで自動対応
- **棚別の空状態文言**（§22.3）: 初期名のままの棚にはその棚専用の文言、名前を変えた棚・自作の棚には共通文言
- **「のこしました」トースト**（§13.2 で任意扱い）: 保存後に下部へ静かにフェード表示（約1.4秒、音・バウンドなし）

## 設計書からの意図的な簡略化

- 設定内のプライバシーポリシーURLとお問い合わせ先はプレースホルダ。App Store 提出前に差し替えてください
