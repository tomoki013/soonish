import Foundation

/**
 各社のエクスポート手順(設計書 §9.1)。

 手順の文言は**アプリ更新なしで差し替えられるようにする**のが設計上の意図で、
 最終的には feature_flags 経由の配信に置き換える。
 v1 はここに埋め込んだ内容を既定値として持ち、配信が始まったら上書きする。
 各社の画面はよく変わるので、手順は「どこを探すか」に留め、
 ボタン名の完全一致に依存しない書き方にしてある。
 */
enum ImportProviderGuide: String, CaseIterable, Identifiable {
    case instagram
    case google
    case x
    case other

    var id: String {
        switch self {
        case .instagram: "instagram"
        case .google: "google"
        case .x: "x"
        // サーバー側は中身を見て generic_json / generic_csv を選ぶ。
        // ここで送る値はあくまでヒント
        case .other: "generic_json"
        }
    }

    var title: String {
        switch self {
        case .instagram: "Instagram"
        case .google: "Google マップの保存済み"
        case .x: "X(Twitter)"
        case .other: "その他のファイル"
        }
    }

    var subtitle: String {
        switch self {
        case .instagram: "保存した投稿"
        case .google: "行きたい場所・お気に入り"
        case .x: "ブックマークといいね"
        case .other: "JSON・CSV ファイル"
        }
    }

    var icon: String {
        switch self {
        case .instagram: "camera"
        case .google: "mappin.and.ellipse"
        case .x: "bookmark"
        case .other: "doc"
        }
    }

    /// エクスポートを依頼してからダウンロードできるまで時間がかかる、という予告
    var waitNote: String? {
        switch self {
        case .instagram: "申請してからメールが届くまで、数時間〜1 日ほどかかります。"
        case .google: "作成に数分〜数時間かかります。完了するとメールが届きます。"
        case .x: "リクエストしてから 24 時間ほどかかります。"
        case .other: nil
        }
    }

    var steps: [String] {
        switch self {
        case .instagram:
            [
                "Instagram アプリで プロフィール → 設定 を開きます",
                "「アカウントセンター」→「あなたの情報とアクセス許可」に進みます",
                "「あなたの情報をダウンロード」を選びます",
                "形式は必ず **JSON** を選びます(HTML だと取り込めません)",
                "届いた ZIP をダウンロードして、下のボタンから選びます",
            ]
        case .google:
            [
                "ブラウザで takeout.google.com を開きます",
                "「選択をすべて解除」を押してから「マップ(自分の場所)」だけを選びます",
                "エクスポートを作成し、届いた ZIP をダウンロードします",
                "下のボタンからその ZIP を選びます",
            ]
        case .x:
            [
                "X アプリで 設定とプライバシー →「アカウント」を開きます",
                "「データのアーカイブをダウンロード」をリクエストします",
                "届いた ZIP をダウンロードして、下のボタンから選びます",
            ]
        case .other:
            [
                "URL の列がある JSON か CSV を用意します",
                "列名は日本語でも構いません。URL らしい列は自動で見つけます",
                "下のボタンからファイルを選びます",
            ]
        }
    }

    /// サーバーが返す provider 名 → 表示名。履歴に使う
    static func label(for provider: String) -> String {
        switch provider {
        case "instagram": "Instagram"
        case "google": "Google マップの保存済み"
        case "x": "X(Twitter)"
        case "generic_csv": "CSV ファイル"
        default: "JSON ファイル"
        }
    }
}
