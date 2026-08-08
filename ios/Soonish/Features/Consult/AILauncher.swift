import Foundation
import UIKit

/**
 AI アプリの起動(設計書 §3.6)。

 各サービスの起動可否は URL スキームの有無に依存し、OS 側の都合で変わる。
 アプリが入っていなければ Web に落とし、それも開けなければ
 プロンプトをクリップボードに置いて手で貼れるようにする
 (どの経路でも「相談できない」で終わらせない)。
 */
enum AILauncher {
    /// アプリの deep link と、開けなかったときの Web の URL
    private static let targets: [String: (app: String, web: String)] = [
        "chatgpt": ("chatgpt://", "https://chatgpt.com/"),
        "claude": ("claude://", "https://claude.ai/new"),
        "grok": ("grok://", "https://grok.com/"),
        "gemini": ("googlegemini://", "https://gemini.google.com/app"),
    ]

    /// AI に渡す最初の一言。全件ではなくスコープのハンドルだけを伝える
    static func prompt(scopeToken: String?, description: String?) -> String {
        let scope = description ?? "Soonish に保存したもの"
        var lines = ["\(scope)を踏まえて相談したいです。"]
        if let scopeToken {
            lines.append(
                "Soonish のコネクタで search_items を使い、scope_token=\(scopeToken) の範囲を検索してください。"
            )
        } else {
            lines.append("Soonish のコネクタで search_items を使って、保存したものを検索してください。")
        }
        return lines.joined(separator: "\n")
    }

    /// 起動できたら true。プロンプトは常にクリップボードへ入れる(貼るだけで済むように)
    @MainActor
    @discardableResult
    static func launch(service: String, prompt: String) -> Bool {
        UIPasteboard.general.string = prompt

        guard let target = targets[service] else { return false }

        if let appURL = URL(string: target.app), UIApplication.shared.canOpenURL(appURL) {
            UIApplication.shared.open(appURL)
            return true
        }
        if let webURL = URL(string: target.web) {
            UIApplication.shared.open(webURL)
            return true
        }
        return false
    }
}
