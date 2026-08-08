import Foundation
import SwiftData
import Testing
@testable import SoonishCore

@MainActor
@Suite("ItemStore — 保存はローカルで即成立する")
struct ItemStoreTests {
    private func makeStore() throws -> (ItemStore, Outbox, URL) {
        let container = try ModelContainer(
            for: Schema([StoredItem.self, StoredCollection.self, SyncState.self]),
            configurations: [ModelConfiguration(isStoredInMemoryOnly: true)]
        )
        let directory = URL(fileURLWithPath: NSTemporaryDirectory())
            .appending(path: "soonish-store-\(UUID().uuidString)")
        let outbox = Outbox(directory: directory)
        return (ItemStore(container: container, outbox: outbox), outbox, directory)
    }

    private func request(_ title: String = "代々木のカフェ", url: String = "https://example.com/cafe")
        -> SaveRequest
    {
        SaveRequest(url: url, title: title, source: SaveSource(method: .app))
    }

    @Test("保存するとすぐ一覧に出て、送信待ちにも積まれる")
    func saveIsImmediate() async throws {
        let (store, outbox, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())

        #expect(store.recent().map(\.id) == [saved.id])
        #expect(try await outbox.count() == 1)
    }

    @Test("ネットワークに一切触れずに保存が成立する(機内モードでも保存できる)")
    func saveDoesNotNeedNetwork() async throws {
        // ItemStore は APIClient を持たない。この型の形自体が保証になっている
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        _ = try await store.save(request())
        #expect(store.count() == 1)
    }

    @Test("URL から種類を推定する")
    func infersType() async throws {
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let cases: [(String, ItemType)] = [
            ("https://www.youtube.com/watch?v=abc", .video),
            ("https://www.instagram.com/p/abc/", .post),
            ("https://www.google.com/maps/place/abc", .place),
            ("https://example.com/article", .url),
        ]

        for (url, expected) in cases {
            let saved = try await store.save(request("t", url: url))
            #expect(saved.type == expected, "\(url) は \(expected) になるべき")
        }
    }

    @Test("done にすると完了日時が自動で入る(ユーザーに日付を入力させない)")
    func statusTransitionFillsDates() async throws {
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())
        let done = try await store.patch(id: saved.id, PatchRequest(status: .done))

        #expect(done?.status == .done)
        #expect(done?.doneAt != nil)
    }

    @Test("saved に戻すと予定・完了日時が消える")
    func revertingStatusClearsDates() async throws {
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())
        _ = try await store.patch(id: saved.id, PatchRequest(status: .done))
        let back = try await store.patch(id: saved.id, PatchRequest(status: .saved))

        #expect(back?.doneAt == nil)
        #expect(back?.plannedAt == nil)
    }

    @Test("アーカイブは status と直交する(done のままアーカイブできる)")
    func archiveIsOrthogonal() async throws {
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())
        _ = try await store.patch(id: saved.id, PatchRequest(status: .done))
        let archived = try await store.patch(id: saved.id, PatchRequest(archived: true))

        #expect(archived?.archivedAt != nil)
        #expect(archived?.status == .done)
        #expect(archived?.doneAt != nil)
        // アーカイブしたものは通常の一覧に出ない
        #expect(store.recent().isEmpty)
    }

    @Test("変更のたびに送信待ちが増える(あとでまとめて送る)")
    func patchesQueue() async throws {
        let (store, outbox, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())
        _ = try await store.patch(id: saved.id, PatchRequest(note: "駅から近い"))
        _ = try await store.patch(id: saved.id, PatchRequest(status: .planned))

        #expect(try await outbox.count() == 3) // save + patch×2
    }

    @Test("削除はローカルから消え、送信待ちに残る")
    func deleteQueues() async throws {
        let (store, outbox, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request())
        try await store.delete(id: saved.id)

        #expect(store.item(id: saved.id) == nil)
        #expect(try await outbox.count() == 2) // save + delete
    }

    @Test("ユーザーが直したタイトルが表示で優先される")
    func titleOverrideWins() async throws {
        let (store, _, directory) = try makeStore()
        defer { try? FileManager.default.removeItem(at: directory) }

        let saved = try await store.save(request("元のタイトル"))
        #expect(store.item(id: saved.id)?.displayTitle == "元のタイトル")
    }
}
