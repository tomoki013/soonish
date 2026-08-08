import Foundation
import Observation
import SoonishCore

/**
 共有シートの状態(設計書 §3.4)。

 **UI は添付の読み込みを待たない。** 待つと、`loadItem` が返ってこない提供元
 (実際にある)でシートが真っ白のまま固まる。先に空のまま描いて、
 内容は届き次第あとから埋める。
 */
@MainActor
@Observable
final class ShareModel {
    /// 共有された内容。読み込みが終わるまでは空
    private(set) var payload = SharePayload()
    private(set) var state: SaveState = .saving

    /// クライアント生成 UUID。あとから来る任意入力もこの id への patch になる
    let itemId = UUID()

    enum SaveState: Equatable {
        case saving
        case saved
        /// 保存できなかった。**成功したふりをしない**
        case failed(String)
    }

    /// 添付の読み込みに与える猶予。これを超えたら諦めて、取れた分だけで保存する
    private let extractionTimeout: Duration = .seconds(3)

    func start(extracting extract: @escaping @Sendable () async -> SharePayload) {
        Task { @MainActor in
            payload = await withTimeout(extractionTimeout, fallback: SharePayload(), operation: extract)
            await save()
        }
    }

    private func save() async {
        // **中身が無いなら保存しない。**
        // サーバーは url / text / title のどれも無いリクエストを 400 で弾く。
        // それを Outbox に積むと、UI は「保存した」と言ったまま裏で消える
        // (Google マップからの共有で実際に起きた)。ここで正直に止める。
        guard payload.url != nil || payload.text != nil || payload.title != nil else {
            // 何が届いていたかを添える。これが無いと原因を追えない
            let types = payload.offeredTypes.isEmpty
                ? "(何も届いていません)"
                : payload.offeredTypes.joined(separator: ", ")
            state = .failed("共有された内容を読み取れませんでした\n受け取った形式: \(types)")
            return
        }

        do {
            let outbox = try Outbox()
            let request = SaveRequest(
                id: itemId,
                url: payload.url?.absoluteString,
                text: payload.text,
                title: payload.titleForSave,
                source: SaveSource(method: .shareExt)
            )
            _ = try await outbox.enqueue(.save(request))
            state = .saved
        } catch {
            // App Group の設定ミスはここに出る。黙って握ると
            // 「保存しました」と出したまま何も残らない、最悪の壊れ方になる
            state = .failed(error.localizedDescription)
        }
    }

    /// あとから足された任意入力。同じ id への patch として積む
    func attachOptionalInput(note: String, intent: Intent?) async {
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || intent != nil else { return }
        guard case .saved = state else { return }

        guard let outbox = try? Outbox() else { return }
        _ = try? await outbox.enqueue(
            .patch(
                id: itemId,
                PatchRequest(
                    note: trimmed.isEmpty ? nil : .some(trimmed),
                    intent: intent.map { .some($0) }
                )
            )
        )
    }
}

/**
 期限付きで待つ。

 `NSItemProvider.loadItem` はコールバックが呼ばれない場合があり、
 await したまま永久に戻らないことがある。拡張ではそれが即
 「シートが固まる」になるので、必ず上限を切る。
 */
func withTimeout<T: Sendable>(
    _ duration: Duration,
    fallback: T,
    operation: @escaping @Sendable () async -> T
) async -> T {
    await withTaskGroup(of: T?.self) { group in
        group.addTask { await operation() }
        group.addTask {
            try? await Task.sleep(for: duration)
            return nil
        }

        // 先に終わった方を採る。nil はタイムアウト側
        let first = await group.next() ?? nil
        group.cancelAll()
        return first ?? fallback
    }
}
