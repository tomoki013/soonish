import Foundation
import SwiftData

/**
 画面から使う保存・更新の窓口(設計書 §0)。

 **保存はローカルで即成立させ、送信は Outbox に任せる。**
 ネットワークを待たないので、機内モードでも「保存しました」が成立する。
 */
@MainActor
public final class ItemStore {
    private let container: ModelContainer
    private let outbox: Outbox

    public init(container: ModelContainer, outbox: Outbox) {
        self.container = container
        self.outbox = outbox
    }

    private var context: ModelContext { container.mainContext }

    // MARK: - 読み取り

    public func recent(limit: Int = 20) -> [SavedItem] {
        var descriptor = FetchDescriptor<StoredItem>(
            predicate: #Predicate { $0.archivedAt == nil },
            sortBy: [SortDescriptor(\.createdAt, order: .reverse)]
        )
        descriptor.fetchLimit = limit
        return (try? context.fetch(descriptor).map { $0.toSavedItem() }) ?? []
    }

    public func item(id: UUID) -> SavedItem? {
        let descriptor = FetchDescriptor<StoredItem>(predicate: #Predicate { $0.id == id })
        return try? context.fetch(descriptor).first?.toSavedItem()
    }

    public func count() -> Int {
        (try? context.fetchCount(FetchDescriptor<StoredItem>())) ?? 0
    }

    // MARK: - 書き込み

    /// アプリ内からの保存。ローカルに入れた時点で成立する
    @discardableResult
    public func save(_ request: SaveRequest) async throws -> SavedItem {
        let item = StoredItem(
            id: request.id,
            type: request.type ?? Self.inferType(from: request),
            status: .saved,
            createdAt: request.capturedAt,
            updatedAt: Date(),
            hasLocalChanges: true
        )
        item.note = request.note
        item.intent = request.intent
        item.displayTitle = request.title
        item.canonicalUrl = request.url

        context.insert(item)
        try context.save()

        try await outbox.enqueue(.save(request))
        return item.toSavedItem()
    }

    /// 状態やユーザー入力の変更。UI は即座に反映され、送信は後追い
    @discardableResult
    public func patch(id: UUID, _ request: PatchRequest) async throws -> SavedItem? {
        let descriptor = FetchDescriptor<StoredItem>(predicate: #Predicate { $0.id == id })
        guard let item = try context.fetch(descriptor).first else { return nil }

        if let note = request.note { item.note = note }
        if let intent = request.intent { item.intent = intent }
        if let outcome = request.outcome { item.outcome = outcome }
        if let archived = request.archived { item.archivedAt = archived ? Date() : nil }

        if let status = request.status {
            item.status = status
            // 日付はユーザーに入力させず、状態遷移から埋める(サーバーと同じ規則)
            switch status {
            case .done where item.doneAt == nil: item.doneAt = Date()
            case .planned where item.plannedAt == nil: item.plannedAt = Date()
            case .saved:
                item.doneAt = nil
                item.plannedAt = nil
            default: break
            }
        }

        item.updatedAt = Date()
        item.hasLocalChanges = true
        try context.save()

        try await outbox.enqueue(.patch(id: id, request))
        return item.toSavedItem()
    }

    public func delete(id: UUID) async throws {
        let descriptor = FetchDescriptor<StoredItem>(predicate: #Predicate { $0.id == id })
        if let item = try context.fetch(descriptor).first {
            context.delete(item)
            try context.save()
        }
        try await outbox.enqueue(.delete(id: id))
    }

    /// 保存時点で分かる範囲の推定。サーバーの enrich があとで訂正する
    static func inferType(from request: SaveRequest) -> ItemType {
        guard let url = request.url, let host = URL(string: url)?.host()?.lowercased() else {
            return request.text != nil ? .text : .idea
        }
        if host.contains("youtube.com") || host.contains("youtu.be") { return .video }
        if host.contains("instagram.com") || host == "x.com" || host.contains("twitter.com") {
            return .post
        }
        if host.contains("google.com"), url.contains("/maps") { return .place }
        return .url
    }
}
