import Foundation

/// AI ピッカーと接続チュートリアルのデータ(設計書 §3.6)。サーバーの DTO と 1:1
public struct AIServiceStatus: Codable, Sendable, Identifiable, Equatable {
    public enum State: String, Codable, Sendable {
        case connected
        case available
        /// 現状そのサービス側が対応していない(Gemini 個人アプリ)
        case unsupported
    }

    public enum Method: String, Codable, Sendable {
        case connectorUrl = "connector_url"
        case personalAccessToken = "personal_access_token"
        case unsupported
    }

    public var service: String
    public var displayName: String
    public var state: State
    public var method: Method
    public var connectionId: String?
    public var writeMode: String?
    public var lastUsedAt: Date?
    public var unsupportedReason: String?
    public var steps: [String]

    public var id: String { service }

    /// SF Symbols にサービスのロゴは無いので、意味の近い記号を使う
    public var symbolName: String {
        switch state {
        case .connected: "checkmark.circle.fill"
        case .available: "plus.circle"
        case .unsupported: "clock"
        }
    }
}

public struct AISetupOverview: Codable, Sendable, Equatable {
    /// チュートリアルでコピーさせる MCP エンドポイント
    public var mcpUrl: String
    public var services: [AIServiceStatus]
}

public struct IssuedPersonalAccessToken: Codable, Sendable, Equatable {
    public var token: String
    public var scopes: [String]
    public var note: String
}

extension APIClient {
    /// AI ピッカーの表示に必要なものを 1 リクエストで取る
    public func aiSetup() async throws -> AISetupOverview {
        try await get(path: "/v1/ai-setup")
    }

    /// Grok のような Bearer 直指定クライアント向け。平文が返るのはこの 1 回だけ
    public func issuePersonalAccessToken(
        label: String,
        scopes: [String] = ["soonish:read"]
    ) async throws -> IssuedPersonalAccessToken {
        struct Body: Encodable {
            let label: String
            let scopes: [String]
        }
        return try await post(path: "/v1/ai-setup/pat", body: Body(label: label, scopes: scopes))
    }

    /// 「相談」に渡すスコープ。結果ではなくクエリ定義を指すハンドル(設計書 §10.3)
    public func issueScope(_ scope: ConsultScope = .everything) async throws -> IssuedScope {
        struct Body: Encodable {
            let kind: String
            let collectionId: UUID?
            let query: String?
        }
        return try await post(
            path: "/v1/scopes",
            body: Body(kind: scope.kind, collectionId: scope.collectionId, query: scope.query)
        )
    }
}

/**
 相談の対象範囲(設計書 §3.6 / §10.3)。

 結果の ID を凍結せず「クエリ定義」を渡す。AI 側が読むタイミングで
 評価されるので、相談の途中で保存が増えてもそれが見える。
 */
public enum ConsultScope: Equatable, Sendable {
    /// ホームから。保存したものすべて
    case everything
    /// コレクション画面から
    case collection(id: UUID, name: String)
    /// 検索結果から
    case query(String)

    var kind: String {
        switch self {
        case .everything: "everything"
        case .collection: "collection"
        case .query: "query"
        }
    }

    var collectionId: UUID? {
        if case let .collection(id, _) = self { return id }
        return nil
    }

    var query: String? {
        if case let .query(text) = self { return text }
        return nil
    }

    /// ボタンの文言。どの範囲で相談するのかがボタンだけで分かるようにする
    public var buttonLabel: String {
        switch self {
        case .everything: "相談する"
        case let .collection(_, name): "「\(name)」で相談"
        case .query: "この結果をもとに相談"
        }
    }
}

public struct IssuedScope: Codable, Sendable, Equatable {
    public var scopeToken: String
    public var expiresIn: Int
    /// AI に渡すプロンプトに埋める説明(「保存したものすべて」など)
    public var description: String
}

/// 詳細取得のレスポンス。`aiInferred` は AI 推定であることが型名で分かるようにする
public struct RemoteItemDetail: Codable, Sendable, Equatable {
    public struct AiInferred: Codable, Sendable, Equatable {
        public var category: String?
        public var summary: String?
        public var keywords: [String]?
        /// 「AI 推定値であってユーザーの発言ではない」ことをサーバーが明示する文字列
        public var confidenceNote: String
    }

    public var id: UUID
    public var displayTitle: String?
    public var canonicalUrl: String?
    public var originalUrl: String?
    public var aiInferred: AiInferred?
}

/// 検索結果の 1 件
public struct SearchHit: Codable, Sendable, Identifiable, Equatable {
    public var item: RemoteSavedItem
    public var score: Double
    /// どの手法で当たったか(lexical / vector)
    public var matchedBy: [String]

    public var id: UUID { item.id }
}

public struct SearchResponse: Codable, Sendable {
    public var hits: [SearchHit]
    public var total: Int
}

/// 「AIからの更新」に出す承認待ち(設計書 §12)
public struct PendingWrite: Codable, Sendable, Identifiable, Equatable {
    public var id: UUID
    public var operation: String
    public var itemId: UUID?
    public var createdAt: Date

    /// 何をしようとしているかの日本語表現
    public var summary: String {
        switch operation {
        case "save_item": "新しく保存する"
        case "add_note": "メモを追加する"
        case "set_status": "状態を変更する"
        case "save_outcome": "感想を記録する"
        case "add_to_collection": "コレクションに追加する"
        default: operation
        }
    }
}

extension APIClient {
    public func itemDetail(id: UUID) async throws -> RemoteItemDetail {
        try await get(path: "/v1/items/\(id.uuidString)")
    }

    public func search(query: String, limit: Int = 20) async throws -> SearchResponse {
        try await get(
            path: "/v1/search",
            query: [
                URLQueryItem(name: "q", value: query),
                URLQueryItem(name: "limit", value: String(limit)),
            ]
        )
    }

    public func collections() async throws -> [RemoteCollection] {
        struct Response: Decodable { let collections: [RemoteCollection] }
        let response: Response = try await get(path: "/v1/collections")
        return response.collections
    }

    public func rediscover(limit: Int = 4) async throws -> [RemoteSavedItem] {
        struct Response: Decodable { let items: [RemoteSavedItem] }
        let response: Response = try await get(
            path: "/v1/rediscover",
            query: [URLQueryItem(name: "limit", value: String(limit))]
        )
        return response.items
    }

    public func pendingWrites() async throws -> [PendingWrite] {
        struct Response: Decodable { let pendingWrites: [PendingWrite] }
        let response: Response = try await get(path: "/v1/pending-writes")
        return response.pendingWrites
    }

    public func resolvePendingWrite(id: UUID, approve: Bool) async throws {
        struct Empty: Codable {}
        let _: Empty = try await post(
            path: "/v1/pending-writes/\(id.uuidString)/\(approve ? "approve" : "reject")",
            body: Empty()
        )
    }
}
