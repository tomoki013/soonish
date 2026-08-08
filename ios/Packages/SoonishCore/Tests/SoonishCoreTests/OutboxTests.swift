import Foundation
import Testing
@testable import SoonishCore

@Suite("Outbox — 送信待ちキュー")
struct OutboxTests {
    /// 一時ディレクトリで動かす。App Group には触らない
    private func makeOutbox() -> (Outbox, URL) {
        let directory = URL(fileURLWithPath: NSTemporaryDirectory())
            .appending(path: "soonish-outbox-\(UUID().uuidString)")
        return (Outbox(directory: directory), directory)
    }

    private func saveRequest(_ title: String = "テスト") -> SaveRequest {
        SaveRequest(
            url: "https://example.com/\(title)",
            title: title,
            source: SaveSource(method: .shareExt)
        )
    }

    @Test("追加したものが取り出せる")
    func enqueueAndRead() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        try await outbox.enqueue(.save(saveRequest()))
        let pending = try await outbox.pending()

        #expect(pending.count == 1)
        if case let .save(request) = pending[0].operation {
            #expect(request.title == "テスト")
        } else {
            Issue.record("save 操作であるべき")
        }
    }

    @Test("作成順に取り出される(索引ファイルを持たずに順序を保つ)")
    func preservesOrder() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        for index in 1...5 {
            try await outbox.enqueue(.save(saveRequest("item\(index)")))
            // ファイル名は時刻ベース。同一ミリ秒に固まらないよう少しずらす
            try await Task.sleep(for: .milliseconds(2))
        }

        let titles = try await outbox.pending().compactMap { entry -> String? in
            guard case let .save(request) = entry.operation else { return nil }
            return request.title
        }
        #expect(titles == ["item1", "item2", "item3", "item4", "item5"])
    }

    @Test("送信済みを取り除ける")
    func removeEntry() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        try await outbox.enqueue(.save(saveRequest("a")))
        let entry = try await outbox.enqueue(.save(saveRequest("b")))
        await outbox.remove(entry)

        #expect(try await outbox.count() == 1)
    }

    @Test("失敗を数え、上限に達したら諦める(無限に溜め込まない)")
    func givesUpAfterMaxAttempts() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        var entry = try await outbox.enqueue(.save(saveRequest()))
        for _ in 0..<(Outbox.maxAttempts - 1) {
            try await outbox.recordFailure(entry)
            entry = try await outbox.pending()[0]
        }
        #expect(try await outbox.count() == 1)
        #expect(entry.attempts == Outbox.maxAttempts - 1)

        try await outbox.recordFailure(entry)
        #expect(try await outbox.count() == 0)
    }

    @Test("ディレクトリが無くても落ちない(初回起動)")
    func emptyWhenMissing() async throws {
        let (outbox, _) = makeOutbox()
        #expect(try await outbox.pending().isEmpty)
    }

    @Test("patch と delete も往復する")
    func encodesAllOperations() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        let id = UUID()
        try await outbox.enqueue(.patch(id: id, PatchRequest(note: "あとで足したメモ", status: .planned)))
        try await Task.sleep(for: .milliseconds(2))
        try await outbox.enqueue(.delete(id: id))

        let pending = try await outbox.pending()
        #expect(pending.count == 2)

        if case let .patch(patchId, request) = pending[0].operation {
            #expect(patchId == id)
            #expect(request.note == "あとで足したメモ")
            #expect(request.status == .planned)
        } else {
            Issue.record("patch 操作であるべき")
        }
        #expect(pending[1].operation == .delete(id: id))
    }

    @Test("壊れたファイルがあっても他の記録を読める")
    func toleratesCorruptFile() async throws {
        let (outbox, directory) = makeOutbox()
        defer { try? FileManager.default.removeItem(at: directory) }

        try await outbox.enqueue(.save(saveRequest("生きている")))
        try Data("これは JSON ではない".utf8)
            .write(to: directory.appending(path: "000000000000000-broken.json"))

        #expect(try await outbox.count() == 1)
    }
}
