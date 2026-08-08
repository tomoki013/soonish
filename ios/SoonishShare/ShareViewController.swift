import SwiftUI
import UIKit
import UniformTypeIdentifiers
import SoonishCore

/**
 共有シートの入口(設計書 §3.4)。

 最重要の制約:
   - **DB を開かない。App Group の outbox に書くだけ**
   - メタデータ取得も enrichment もしない(すべてサーバー側)
   - **UI は何も待たずに出す。** 添付の読み込みや保存を待ってから
     画面を組み立てると、`loadItem` が返らない提供元でシートが
     真っ白のまま固まる(実際に踏んだ)。読み込みは後追いで埋める

 拡張はメモリ(~120MB)と起動速度が支配的なので、
 受け取った添付は先頭だけを見て、重い処理は一切しない。
 */
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()

        // 背景は透ける。シートの外側は共有元が見える標準の見え方になる
        view.backgroundColor = .clear

        // 1. まず出す。ここに await を挟まない
        present(
            ShareRootView(
                model: model,
                onFinish: { [weak self] note, intent in
                    guard let self else { return }
                    Task { await self.model.attachOptionalInput(note: note, intent: intent) }
                    self.close()
                },
                onCancel: { [weak self] in self?.close() }
            )
        )

        // 2. 中身の取得と保存は後追い。上限つきで待つ。
        //    添付はここ(メインアクター上)で取り出してから渡す
        let attachments = Attachments(from: extensionContext)
        model.start { await Self.extractPayload(from: attachments) }
    }

    /**
     iPhone 標準のシートとして出す。

     拡張の root を全画面で埋めると、システムの共有シートと見え方が揃わない。
     `UISheetPresentationController` に載せて、下から出る普通のシートにする。
     */
    private func present<Content: View>(_ rootView: Content) {
        let hosting = UIHostingController(rootView: rootView)
        hosting.isModalInPresentation = true   // 下スワイプで消して保存が宙に浮くのを防ぐ

        if let sheet = hosting.sheetPresentationController {
            // 内容が少ないので中くらいから。伸ばしたい人は引き上げられる
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
            sheet.preferredCornerRadius = 28
        }
        present(hosting, animated: true)
    }

    private func close() {
        extensionContext?.completeRequest(returningItems: nil)
    }

    // MARK: - 受け取り

    /**
     共有された内容を取り出す。

     **型を決め打ちしない。** 提供元によって同じ `public.url` でも
     `URL` / `String` / `Data` のどれで返すかが違う。`as? URL` だけで見ていたため、
     Google マップからの共有が丸ごと空になり、しかも空のまま保存されていた
     (サーバーで 400 になり、ユーザーには何も見えないまま消えた)。

     `self` を掴まないよう static にしてある(拡張は寿命が短く、
     読み込み中に破棄され得る)。
     */
    private static func extractPayload(from attachments: Attachments) async -> SharePayload {
        var payload = SharePayload()
        payload.title = attachments.title
        // 取れなかったときに「何が届いていたのか」を見せるために控える。
        // これが無いと、共有元ごとの差を推測でしか追えない
        payload.offeredTypes = attachments.providers.flatMap(\.registeredTypeIdentifiers)

        // **URL が取れても打ち切らない。** Google マップは「店名」と「URL」を
        // 別々に渡してくるので、URL で止めると店名を捨てることになる
        // (保存物の題名が maps.app.goo.gl になっていた)。
        // 暴走しないよう、両方揃った時点でだけ抜ける。全体の上限は ShareModel 側。
        for provider in attachments.providers {
            for type in candidateTypes where provider.hasItemConformingToTypeIdentifier(type) {
                let loaded = try? await provider.loadItem(forTypeIdentifier: type)
                let (url, text) = coerce(loaded)

                if payload.url == nil { payload.url = url }
                if payload.text == nil, let text, !text.isEmpty { payload.text = text }
                if payload.url != nil, payload.text != nil { break }
            }
            // 画像は共有先に出るために宣言しているだけで、拡張内では読み込まない
            // (メモリを食ううえ、保存の成立には不要)
            if payload.url != nil, payload.text != nil { break }
        }

        // Google マップは「店名\nhttps://maps.app.goo.gl/...」のように
        // URL をテキストに混ぜて渡してくる。URL 型では出てこない
        if payload.url == nil, let text = payload.text {
            payload.url = firstURL(in: text)
        }
        return payload
    }

    /// 見る型。左から順に試す
    private static let candidateTypes: [String] = [
        UTType.url.identifier,
        UTType.text.identifier,
        UTType.plainText.identifier,
    ]

    /// 返ってきた値を URL とテキストに寄せる
    private static func coerce(_ item: NSSecureCoding?) -> (URL?, String?) {
        switch item {
        case let url as URL:
            // ファイル URL は保存対象にしない(共有元のサンドボックス内を指す)
            return url.isFileURL ? (nil, nil) : (url, nil)
        case let string as String:
            return fromString(string)
        case let attributed as NSAttributedString:
            return fromString(attributed.string)
        case let data as Data:
            return fromString(String(decoding: data, as: UTF8.self))
        case let string as NSString:
            return fromString(string as String)
        default:
            return (nil, nil)
        }
    }

    private static func fromString(_ raw: String) -> (URL?, String?) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return (nil, nil) }
        let url = URL(string: trimmed).flatMap { $0.scheme != nil ? $0 : nil }
        return (url, trimmed)
    }

    /// テキストに混ざった最初の URL
    private static func firstURL(in text: String) -> URL? {
        guard
            let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        else { return nil }

        let range = NSRange(text.startIndex..., in: text)
        return detector.firstMatch(in: text, range: range)?.url
    }
}

/**
 共有元から受け取った添付。

 `NSItemProvider` は Apple のドキュメント上スレッドセーフだが `Sendable` 宣言が無い。
 拡張の寿命の中で読むだけなので、ここで明示的に包んで境界を 1 箇所に閉じ込める。
 */
struct Attachments: @unchecked Sendable {
    let title: String?
    let providers: [NSItemProvider]

    init(from context: NSExtensionContext?) {
        let item = context?.inputItems.first as? NSExtensionItem
        title = item?.attributedContentText?.string
        providers = item?.attachments ?? []
    }
}

/// 共有された内容。拡張はここまでしか見ない
struct SharePayload: Sendable {
    var url: URL?
    var text: String?
    var title: String?
    /// 共有元が提示した型。取り出せなかったときの手がかりとして残す
    var offeredTypes: [String] = []

    /**
     表示用のタイトル。

     **ホストより共有されたテキストを優先する。** Google マップは
     「店名 + 改行 + 短縮 URL」で渡してくるので、ホストを先に見ると
     題名が `maps.app.goo.gl` になり、店名を捨ててしまう(実際に踏んだ)。
     ホストは最後の手段。
     */
    var displayTitle: String? {
        titleForSave ?? url?.host()
    }

    /**
     サーバーに送る題名。

     **ホスト名は送らない。** 送ると `displayTitle` が埋まった扱いになり、
     サーバーがメタデータから良い題名を入れようとしても上書きされない
     (Google マップの保存物が `maps.app.goo.gl` のままになっていた)。
     本物の題名が無いなら空のまま渡し、サーバーに任せる。
     */
    var titleForSave: String? {
        if let title, !title.isEmpty { return title }
        return meaningfulTextLine
    }

    /// テキストのうち、URL そのものではない最初の行
    private var meaningfulTextLine: String? {
        guard let text else { return nil }
        let line = text
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty && URL(string: $0)?.scheme == nil }
        return line.map { String($0.prefix(120)) }
    }

    /// intent の候補を出すための種類推定
    var inferredType: ItemType {
        guard let host = url?.host()?.lowercased() else { return text != nil ? .text : .idea }
        if host.contains("youtube.com") || host.contains("youtu.be") { return .video }
        if host.contains("instagram.com") || host == "x.com" { return .post }
        if host.contains("google.com") { return .place }
        return .url
    }
}
