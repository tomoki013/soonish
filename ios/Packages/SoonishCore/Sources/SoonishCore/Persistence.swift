import Foundation
import SwiftData

/**
 ローカル永続化(設計書 §3.3)。

 SwiftData はサーバーの**キャッシュ + 書き込みバッファ**であって、真実の源ではない。
 サーバーが Source of Truth なのは、MCP 経由で AI がいつでも読む必要があるため。

 enum は rawValue の String で持つ。SwiftData の enum サポートに依存すると
 マイグレーションが難しくなるうえ、サーバーの enum と 1:1 で対応させたいため。
 */
@Model
public final class StoredItem {
    #Index<StoredItem>([\.updatedAt], [\.statusRaw])
    @Attribute(.unique) public var id: UUID

    public var typeRaw: String
    public var statusRaw: String

    // User Context(ユーザーが明示した情報)
    public var titleOverride: String?
    public var note: String?
    public var intentRaw: String?
    public var outcomeRaw: String?

    // 表示用スナップショット
    public var displayTitle: String?
    public var displayImage: String?
    public var canonicalUrl: String?
    public var sourceService: String?

    public var plannedAt: Date?
    public var doneAt: Date?
    public var archivedAt: Date?
    public var createdAt: Date
    public var updatedAt: Date

    /// サーバーへ未送信の変更があるか。同期エンジンがこれを見て push する
    public var hasLocalChanges: Bool

    public init(
        id: UUID,
        type: ItemType,
        status: ItemStatus,
        createdAt: Date,
        updatedAt: Date,
        hasLocalChanges: Bool = false
    ) {
        self.id = id
        typeRaw = type.rawValue
        statusRaw = status.rawValue
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.hasLocalChanges = hasLocalChanges
    }

    public var type: ItemType {
        get { ItemType(rawValue: typeRaw) ?? .url }
        set { typeRaw = newValue.rawValue }
    }

    public var status: ItemStatus {
        get { ItemStatus(rawValue: statusRaw) ?? .saved }
        set { statusRaw = newValue.rawValue }
    }

    public var intent: Intent? {
        get { intentRaw.flatMap(Intent.init(rawValue:)) }
        set { intentRaw = newValue?.rawValue }
    }

    public var outcome: Outcome? {
        get { outcomeRaw.flatMap(Outcome.init(rawValue:)) }
        set { outcomeRaw = newValue?.rawValue }
    }

    /// 一覧に出すタイトル。ユーザーが直したものを最優先する
    public var title: String {
        titleOverride ?? displayTitle ?? canonicalUrl ?? "(無題)"
    }

    public var isArchived: Bool { archivedAt != nil }

    /// 値型への変換。画面は SavedItem を扱い、SwiftData の型を知らずに済む
    public func toSavedItem() -> SavedItem {
        SavedItem(
            id: id,
            type: type,
            status: status,
            userContext: UserContext(
                titleOverride: titleOverride,
                note: note,
                intent: intent,
                outcome: outcome
            ),
            displayTitle: displayTitle,
            displayImage: displayImage,
            canonicalUrl: canonicalUrl,
            sourceService: sourceService,
            plannedAt: plannedAt,
            doneAt: doneAt,
            archivedAt: archivedAt,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    /// サーバーの表現でローカルを上書きする
    public func apply(_ remote: RemoteSavedItem) {
        type = remote.type
        status = remote.status
        titleOverride = remote.userContext.titleOverride
        note = remote.userContext.note
        intent = remote.userContext.intent
        outcome = remote.userContext.outcome
        displayTitle = remote.displayTitle
        displayImage = remote.displayImage
        canonicalUrl = remote.canonicalUrl
        sourceService = remote.sourceService
        plannedAt = remote.plannedAt
        doneAt = remote.doneAt
        archivedAt = remote.archivedAt
        createdAt = remote.createdAt
        updatedAt = remote.updatedAt
        hasLocalChanges = false
    }

    public static func make(from remote: RemoteSavedItem) -> StoredItem {
        let item = StoredItem(
            id: remote.id,
            type: remote.type,
            status: remote.status,
            createdAt: remote.createdAt,
            updatedAt: remote.updatedAt
        )
        item.apply(remote)
        return item
    }
}

@Model
public final class StoredCollection {
    @Attribute(.unique) public var id: UUID
    public var name: String
    public var kind: String
    public var itemCount: Int
    public var sortOrder: Int
    public var updatedAt: Date

    public init(id: UUID, name: String, kind: String, itemCount: Int, sortOrder: Int, updatedAt: Date) {
        self.id = id
        self.name = name
        self.kind = kind
        self.itemCount = itemCount
        self.sortOrder = sortOrder
        self.updatedAt = updatedAt
    }
}

/// 同期の進み具合。カーソルは**不透明な文字列**として扱い、中身を解釈しない
@Model
public final class SyncState {
    @Attribute(.unique) public var key: String
    public var cursor: String?
    public var lastSyncedAt: Date?

    public init(key: String = SyncState.singletonKey, cursor: String? = nil, lastSyncedAt: Date? = nil) {
        self.key = key
        self.cursor = cursor
        self.lastSyncedAt = lastSyncedAt
    }

    public static let singletonKey = "primary"
}

public enum Persistence {
    /**
     アプリ本体用のストア。

     **App Group には置かない。** Share Extension は設計上 DB を開かず、
     ファイルベースの Outbox にしか触らないため(§3.4)、共有する必要がない。
     さらに SwiftData の `groupContainer:` は entitlement が無いと
     throw ではなく **fatalError で即死**するので、署名なしのローカルビルドで
     アプリが起動できなくなる(実際に踏んだ)。共有が要らないものを
     共有コンテナに置かないことで、この壊れ方ごと避ける。
     */
    public static func makeContainer(inMemory: Bool = false) throws -> ModelContainer {
        let schema = Schema([StoredItem.self, StoredCollection.self, SyncState.self])

        if inMemory {
            return try ModelContainer(
                for: schema,
                configurations: [ModelConfiguration(schema: schema, isStoredInMemoryOnly: true)]
            )
        }

        // 置き場所を明示する。既定に任せると、App Group entitlement の有無で
        // 解決先が変わり、書き込めないパスを掴んで静かに壊れることがある(実際に踏んだ)。
        let directory = URL.applicationSupportDirectory.appending(
            path: "Soonish", directoryHint: .isDirectory
        )
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        return try ModelContainer(
            for: schema,
            configurations: [
                ModelConfiguration(schema: schema, url: directory.appending(path: "store.sqlite"))
            ]
        )
    }
}
