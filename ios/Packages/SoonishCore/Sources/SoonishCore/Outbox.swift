import Foundation

/// 送信待ちの操作(設計書 §3.4)。
///
/// Share Extension は保存の瞬間にこれを書くだけで終わる。
/// サーバーへの送信も、DB への反映も、あとから本体アプリ / Background URLSession が行う。
public enum OutboxOperation: Codable, Sendable, Equatable {
    /// 新規保存。id はクライアント採番なので、何度送っても重複しない
    case save(SaveRequest)
    /// あとから足された任意入力(メモ・intent)や状態変更
    case patch(id: UUID, PatchRequest)
    case delete(id: UUID)

    public var itemId: UUID {
        switch self {
        case let .save(request): request.id
        case let .patch(id, _): id
        case let .delete(id): id
        }
    }
}

/// 保存リクエスト。サーバーの `saveItemInputSchema` と 1:1 で対応する
public struct SaveRequest: Codable, Sendable, Equatable {
    public var id: UUID
    public var type: ItemType?
    public var url: String?
    public var text: String?
    public var title: String?
    public var note: String?
    public var intent: Intent?
    public var capturedAt: Date
    public var source: SaveSource

    public init(
        id: UUID = UUID(),
        type: ItemType? = nil,
        url: String? = nil,
        text: String? = nil,
        title: String? = nil,
        note: String? = nil,
        intent: Intent? = nil,
        capturedAt: Date = Date(),
        source: SaveSource
    ) {
        self.id = id
        self.type = type
        self.url = url
        self.text = text
        self.title = title
        self.note = note
        self.intent = intent
        self.capturedAt = capturedAt
        self.source = source
    }
}

public struct SaveSource: Codable, Sendable, Equatable {
    public enum Method: String, Codable, Sendable {
        case shareExt = "share_ext"
        case app
    }

    public var method: Method
    public var service: String?

    public init(method: Method, service: String? = nil) {
        self.method = method
        self.service = service
    }
}

/// 部分更新。省略したフィールドは変更しない
public struct PatchRequest: Codable, Sendable, Equatable {
    public var note: String??
    public var intent: Intent??
    public var outcome: Outcome??
    public var status: ItemStatus?
    public var archived: Bool?

    public init(
        note: String?? = nil,
        intent: Intent?? = nil,
        outcome: Outcome?? = nil,
        status: ItemStatus? = nil,
        archived: Bool? = nil
    ) {
        self.note = note
        self.intent = intent
        self.outcome = outcome
        self.status = status
        self.archived = archived
    }
}

/// 送信待ちの 1 件。ファイル 1 つ = レコード 1 つ
public struct OutboxEntry: Codable, Sendable, Equatable {
    public var id: UUID
    public var operation: OutboxOperation
    public var createdAt: Date
    /// 送信の失敗回数。上限を超えたら諦めて記録だけ残す
    public var attempts: Int

    /**
     ファイル名の元になる並び順キー。作成時に 1 度だけ決めて以後変えない。

     `createdAt` から毎回組み立てると、JSON(ISO8601)を往復した際に小数秒が落ちて
     別のファイル名になり、失敗の記録を書き戻すたびに重複ファイルができる
     (= 同じ操作が何度も送信される)。実際にテストで踏んだので、
     並び順の情報は明示的に保持する。
     */
    public var sortKey: String

    public init(operation: OutboxOperation, createdAt: Date = Date(), attempts: Int = 0) {
        self.id = UUID()
        self.operation = operation
        self.createdAt = createdAt
        self.attempts = attempts
        sortKey = String(format: "%015.0f", createdAt.timeIntervalSince1970 * 1000)
    }
}

/**
 送信待ちキュー(設計書 §3.4)。

 **Share Extension から使うため、SwiftData も URLSession も触らない。**
 拡張はメモリ制約(~120MB)と起動速度が支配的なので、
 ここでやることは「App Group にファイルを 1 つ書く」だけに留める。

 ファイル名を `<作成時刻>-<UUID>.json` にしてあるので、
 ディレクトリを名前順に読むだけで作成順に処理できる(索引ファイルが要らない = 競合しない)。
 */
public actor Outbox {
    public static let maxAttempts = 10

    private let directory: URL
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(directory: URL) {
        self.directory = directory

        encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
    }

    public init() throws {
        self.init(directory: try AppGroup.containerURL().appending(path: "outbox", directoryHint: .isDirectory))
    }

    /// 追加。書き込みは 1 ファイルなので、拡張が途中で止まっても他の記録を壊さない
    @discardableResult
    public func enqueue(_ operation: OutboxOperation) throws -> OutboxEntry {
        let entry = OutboxEntry(operation: operation)
        try write(entry)
        return entry
    }

    public func pending() throws -> [OutboxEntry] {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: directory.path())
        else { return [] }

        return names
            .filter { $0.hasSuffix(".json") }
            .sorted() // 名前の先頭が作成時刻なので、名前順 = 作成順
            .compactMap { name in
                guard let data = FileManager.default.contents(atPath: directory.appending(path: name).path())
                else { return nil }
                return try? decoder.decode(OutboxEntry.self, from: data)
            }
    }

    public func remove(_ entry: OutboxEntry) {
        try? FileManager.default.removeItem(at: url(for: entry))
    }

    /// 送信に失敗したときに呼ぶ。上限に達したら諦めて取り除く
    public func recordFailure(_ entry: OutboxEntry) throws {
        var updated = entry
        updated.attempts += 1
        if updated.attempts >= Self.maxAttempts {
            remove(entry)
            return
        }
        try write(updated)
    }

    public func count() throws -> Int {
        try pending().count
    }

    private func write(_ entry: OutboxEntry) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try encoder.encode(entry)
        // アトミックに書く。途中で落ちても壊れた JSON が残らない
        try data.write(to: url(for: entry), options: .atomic)
    }

    private func url(for entry: OutboxEntry) -> URL {
        directory.appending(path: "\(entry.sortKey)-\(entry.id.uuidString).json")
    }
}
