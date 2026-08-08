import Foundation
import SwiftData

/**
 差分同期(設計書 §3.3)。

 - **push が先、pull が後。** 逆にすると、ローカルの未送信変更をサーバーの
   古い値で上書きしてしまう。
 - Outbox は Share Extension が書いたものも含む。本体が起動したときに拾って送る。
 - 競合はフィールド単位の last-write-wins。v1 は単一ユーザー・少数デバイスなので
   CRDT は過剰(設計書 §3.3)。
 */
@MainActor
public final class SyncEngine {
    private let api: APIClient
    private let outbox: Outbox
    private let container: ModelContainer

    public init(api: APIClient, outbox: Outbox, container: ModelContainer) {
        self.api = api
        self.outbox = outbox
        self.container = container
    }

    public struct Result: Sendable, Equatable {
        public var pushed: Int
        public var pulled: Int
        public var deleted: Int
    }

    /// 起動時・フォアグラウンド復帰時・保存直後に呼ぶ
    @discardableResult
    public func sync() async throws -> Result {
        let pushed = await pushOutbox()
        let (pulled, deleted) = try await pull()
        return Result(pushed: pushed, pulled: pulled, deleted: deleted)
    }

    // MARK: - push

    /// 送信待ちを順に送る。1 件失敗しても後続は試す(独立した操作なので)
    private func pushOutbox() async -> Int {
        guard let entries = try? await outbox.pending() else { return 0 }
        var sent = 0

        for entry in entries {
            do {
                switch entry.operation {
                case let .save(request):
                    // サーバー側が client UUID で冪等なので、再送しても重複しない
                    let remote = try await api.save(request)
                    await upsert(remote)
                case let .patch(id, request):
                    let remote = try await api.patch(id: id, request)
                    await upsert(remote)
                case let .delete(id):
                    try await api.delete(id: id)
                    await removeLocal(id: id)
                }
                await outbox.remove(entry)
                sent += 1
            } catch let error as SoonishError where error.isRetryable {
                // ネットワーク不通など。次回に持ち越す
                try? await outbox.recordFailure(entry)
            } catch {
                // 400 系は再送しても直らない。回数を数えて上限で捨てる
                try? await outbox.recordFailure(entry)
            }
        }
        return sent
    }

    // MARK: - pull

    private func pull() async throws -> (pulled: Int, deleted: Int) {
        let context = container.mainContext
        let state = try loadSyncState(context)

        var cursor = state.cursor
        var pulled = 0
        var deleted = 0
        var guardCount = 0

        repeat {
            let response = try await api.sync(since: cursor)

            for remote in response.items {
                if remote.deletedAt != nil {
                    await removeLocal(id: remote.id)
                    deleted += 1
                } else {
                    await upsert(remote)
                    pulled += 1
                }
            }

            for collection in response.collections where collection.deletedAt == nil {
                upsertCollection(collection, in: context)
            }

            cursor = response.cursor
            guardCount += 1
            if !response.hasMore { break }
        } while guardCount < 50 // 無限ループ保険。カーソルが進まない不具合を検知する

        state.cursor = cursor
        state.lastSyncedAt = Date()
        try context.save()

        return (pulled, deleted)
    }

    // MARK: - ローカル反映

    private func upsert(_ remote: RemoteSavedItem) async {
        let context = container.mainContext
        let id = remote.id
        let descriptor = FetchDescriptor<StoredItem>(predicate: #Predicate { $0.id == id })

        guard let existing = try? context.fetch(descriptor).first else {
            context.insert(StoredItem.make(from: remote))
            try? context.save()
            return
        }

        // ローカルに未送信の変更があるときは、サーバーの値で潰さない。
        // push が先に走っているので、ここに来るのは push に失敗した変更だけ
        if existing.hasLocalChanges, existing.updatedAt > remote.updatedAt { return }

        existing.apply(remote)
        try? context.save()
    }

    private func removeLocal(id: UUID) async {
        let context = container.mainContext
        let descriptor = FetchDescriptor<StoredItem>(predicate: #Predicate { $0.id == id })
        guard let existing = try? context.fetch(descriptor).first else { return }
        context.delete(existing)
        try? context.save()
    }

    private func upsertCollection(_ remote: RemoteCollection, in context: ModelContext) {
        let id = remote.id
        let descriptor = FetchDescriptor<StoredCollection>(predicate: #Predicate { $0.id == id })

        if let existing = try? context.fetch(descriptor).first {
            existing.name = remote.name
            existing.kind = remote.kind
            existing.itemCount = remote.itemCount
            existing.sortOrder = remote.sortOrder
            existing.updatedAt = remote.updatedAt
        } else {
            context.insert(
                StoredCollection(
                    id: remote.id,
                    name: remote.name,
                    kind: remote.kind,
                    itemCount: remote.itemCount,
                    sortOrder: remote.sortOrder,
                    updatedAt: remote.updatedAt
                )
            )
        }
    }

    private func loadSyncState(_ context: ModelContext) throws -> SyncState {
        let key = SyncState.singletonKey
        let descriptor = FetchDescriptor<SyncState>(predicate: #Predicate { $0.key == key })
        if let existing = try context.fetch(descriptor).first { return existing }

        let created = SyncState()
        context.insert(created)
        return created
    }
}
