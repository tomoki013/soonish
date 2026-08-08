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

        // 1. まず描く。ここに await を挟まない
        embed(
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

    private func embed<Content: View>(_ rootView: Content) {
        let hosting = UIHostingController(rootView: rootView)
        addChild(hosting)
        hosting.view.frame = view.bounds
        hosting.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(hosting.view)
        hosting.didMove(toParent: self)
    }

    private func close() {
        extensionContext?.completeRequest(returningItems: nil)
    }

    // MARK: - 受け取り

    /// `self` を掴まないよう static にしてある(拡張は寿命が短く、
    /// 読み込み中に破棄され得る)
    private static func extractPayload(from attachments: Attachments) async -> SharePayload {
        var payload = SharePayload()
        payload.title = attachments.title

        for provider in attachments.providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                payload.url = try? await provider.loadItem(
                    forTypeIdentifier: UTType.url.identifier
                ) as? URL
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                payload.text = try? await provider.loadItem(
                    forTypeIdentifier: UTType.plainText.identifier
                ) as? String
            }
            // 画像は共有先に出るために宣言しているだけで、拡張内では読み込まない
            // (メモリを食ううえ、保存の成立には不要)

            // URL かテキストが取れた時点で打ち切る。両方揃うまで回すと、
            // 添付が多い共有で無駄に待つことになる
            if payload.url != nil || payload.text != nil { break }
        }
        return payload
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

    /// 表示用のタイトル。無ければ URL、それも無ければテキストの先頭
    var displayTitle: String? {
        if let title, !title.isEmpty { return title }
        if let host = url?.host() { return host }
        return text.map { String($0.prefix(80)) }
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
