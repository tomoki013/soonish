import Foundation

/// サーバーの DTO(`SavedItemDto`)。JSON のキーと 1:1 で対応する
public struct RemoteSavedItem: Codable, Sendable, Equatable {
    public struct RemoteUserContext: Codable, Sendable, Equatable {
        public var titleOverride: String?
        public var note: String?
        public var intent: Intent?
        public var outcome: Outcome?
    }

    public var id: UUID
    public var type: ItemType
    public var status: ItemStatus
    public var userContext: RemoteUserContext
    public var displayTitle: String?
    public var displayImage: String?
    public var canonicalUrl: String?
    public var sourceService: String?
    public var plannedAt: Date?
    public var doneAt: Date?
    public var archivedAt: Date?
    public var createdAt: Date
    public var updatedAt: Date
    /// tombstone。null でなければローカルから消す
    public var deletedAt: Date?
}

public struct RemoteCollection: Codable, Sendable, Equatable {
    public var id: UUID
    public var name: String
    public var kind: String
    public var itemCount: Int
    public var sortOrder: Int
    public var createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?
}

public struct SyncResponse: Codable, Sendable {
    public var items: [RemoteSavedItem]
    public var collections: [RemoteCollection]
    /// 次回の since に渡す不透明な文字列。**中身を解釈しないこと**
    public var cursor: String
    public var hasMore: Bool
}

public struct TokenPair: Codable, Sendable, Equatable {
    public var accessToken: String
    public var refreshToken: String
    public var expiresIn: Int
}

/// エラー封筒(設計書 §15)
struct ErrorEnvelope: Decodable {
    struct Payload: Decodable {
        let code: String
        let message: String
        let retryable: Bool
    }
    let error: Payload
}

/// トークンの保管。実体は Keychain だが、テストのために差し替えられるようにする
public protocol TokenStore: Sendable {
    func load() -> TokenPair?
    func save(_ pair: TokenPair) throws
    func clear()
}

/**
 REST クライアント(設計書 §4)。

 アクセストークンが切れたら自動で refresh して 1 度だけ再試行する。
 呼び出し側に「401 が来たら refresh する」を書かせないための方針。
 */
public actor APIClient {
    private let baseURL: URL
    private let session: URLSession
    private let tokens: TokenStore
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(baseURL: URL, tokens: TokenStore, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.tokens = tokens
        self.session = session

        encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
    }

    // MARK: - 認証

    /// Sign in with Apple の identity token を渡してアプリ用トークンを得る
    public func signInWithApple(identityToken: String, email: String?) async throws -> TokenPair {
        struct Body: Encodable {
            let identityToken: String
            let email: String?
        }
        struct Response: Decodable {
            let accessToken: String
            let refreshToken: String
            let expiresIn: Int
            let userId: String
        }

        let response: Response = try await send(
            path: "/v1/auth/apple",
            method: "POST",
            body: Body(identityToken: identityToken, email: email),
            authenticated: false
        )
        let pair = TokenPair(
            accessToken: response.accessToken,
            refreshToken: response.refreshToken,
            expiresIn: response.expiresIn
        )
        try tokens.save(pair)
        return pair
    }

    /**
     開発用サインイン。Sign in with Apple の準備が整うまでの迂回路。

     サーバー側は localhost かつ明示的に有効化したときしかこの口を生やさない
     (`apps/api/src/auth/dev-auth.ts` の多重ガード)。
     本番のサーバーに対しては 404 になるので、誤って残っても実害は出ない。
     */
    public func signInForDevelopment(handle: String = "dev") async throws -> TokenPair {
        struct Body: Encodable { let handle: String }
        struct Response: Decodable {
            let accessToken: String
            let refreshToken: String
            let expiresIn: Int
            let userId: String
        }

        let response: Response = try await send(
            path: "/v1/auth/dev",
            method: "POST",
            body: Body(handle: handle),
            authenticated: false
        )
        let pair = TokenPair(
            accessToken: response.accessToken,
            refreshToken: response.refreshToken,
            expiresIn: response.expiresIn
        )
        try tokens.save(pair)
        return pair
    }

    public var isAuthenticated: Bool {
        tokens.load() != nil
    }

    public func signOut() {
        tokens.clear()
    }

    // MARK: - アイテム

    /// 保存。同じ id で再送しても重複しない(サーバー側が冪等)
    @discardableResult
    public func save(_ request: SaveRequest) async throws -> RemoteSavedItem {
        try await send(path: "/v1/items", method: "POST", body: request)
    }

    @discardableResult
    public func patch(id: UUID, _ request: PatchRequest) async throws -> RemoteSavedItem {
        try await send(path: "/v1/items/\(id.uuidString)", method: "PATCH", body: request)
    }

    public func delete(id: UUID) async throws {
        _ = try await sendRaw(path: "/v1/items/\(id.uuidString)", method: "DELETE", body: Empty())
    }

    // MARK: - 同期

    public func sync(since cursor: String?, limit: Int = 200) async throws -> SyncResponse {
        var query = [URLQueryItem(name: "limit", value: String(limit))]
        if let cursor { query.append(URLQueryItem(name: "since", value: cursor)) }
        return try await send(path: "/v1/sync", method: "GET", query: query, body: Optional<Empty>.none)
    }

    // MARK: - コレクション

    /// コレクションの中身。manual と smart のどちらでも同じ形で返る(設計書 §7.2)
    public func collectionItems(id: UUID, limit: Int = 100) async throws -> [RemoteSavedItem] {
        struct Response: Decodable { let items: [RemoteSavedItem] }
        let response: Response = try await get(
            path: "/v1/collections/\(id.uuidString)/items",
            query: [URLQueryItem(name: "limit", value: String(limit))]
        )
        return response.items
    }

    public func createCollection(id: UUID, name: String) async throws -> RemoteCollection {
        struct Body: Encodable {
            let id: UUID
            let name: String
        }
        return try await post(path: "/v1/collections", body: Body(id: id, name: name))
    }

    public func renameCollection(id: UUID, name: String) async throws -> RemoteCollection {
        struct Body: Encodable { let name: String }
        return try await send(
            path: "/v1/collections/\(id.uuidString)", method: "PATCH", body: Body(name: name)
        )
    }

    public func deleteCollection(id: UUID) async throws {
        let _: Empty = try await send(
            path: "/v1/collections/\(id.uuidString)", method: "DELETE",
            body: Optional<Empty>.none
        )
    }

    public func addToCollection(collectionId: UUID, itemId: UUID) async throws {
        let _: Empty = try await send(
            path: "/v1/collections/\(collectionId.uuidString)/items/\(itemId.uuidString)",
            method: "PUT", body: Optional<Empty>.none
        )
    }

    public func removeFromCollection(collectionId: UUID, itemId: UUID) async throws {
        let _: Empty = try await send(
            path: "/v1/collections/\(collectionId.uuidString)/items/\(itemId.uuidString)",
            method: "DELETE", body: Optional<Empty>.none
        )
    }

    // MARK: - 汎用(拡張から使う)

    public func get<Response: Decodable>(path: String, query: [URLQueryItem] = []) async throws
        -> Response
    {
        try await send(path: path, method: "GET", query: query, body: Optional<Empty>.none)
    }

    public func post<Response: Decodable>(path: String, body: some Encodable) async throws
        -> Response
    {
        try await send(path: path, method: "POST", body: body)
    }

    /// 204 を返すエンドポイント用。戻り値の型を推論させられないので分けてある
    public func postExpectingNoContent(path: String, body: some Encodable) async throws {
        _ = try await sendRaw(path: path, method: "POST", body: body)
    }

    /// 本文を組み立て済みで送る(multipart 等)。Import のアップロードが使う
    public func upload<Response: Decodable>(
        path: String,
        body: Data,
        contentType: String
    ) async throws -> Response {
        let data = try await sendRaw(
            path: path, method: "POST", rawBody: body, contentType: contentType
        )
        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            throw SoonishError.decoding(underlying: error)
        }
    }

    // MARK: - 内部

    private struct Empty: Codable {}

    private func send<Response: Decodable>(
        path: String,
        method: String,
        query: [URLQueryItem] = [],
        body: (some Encodable)? = Optional<Empty>.none,
        authenticated: Bool = true
    ) async throws -> Response {
        let data = try await sendRaw(
            path: path, method: method, query: query, body: body, authenticated: authenticated
        )
        if data.isEmpty, let empty = Empty() as? Response { return empty }
        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            throw SoonishError.decoding(underlying: error)
        }
    }

    private func sendRaw(
        path: String,
        method: String,
        query: [URLQueryItem] = [],
        body: (some Encodable)? = Optional<Empty>.none,
        rawBody: Data? = nil,
        contentType: String? = nil,
        authenticated: Bool = true,
        allowRefresh: Bool = true
    ) async throws -> Data {
        var components = URLComponents(
            url: baseURL.appending(path: path),
            resolvingAgainstBaseURL: false
        )
        if !query.isEmpty { components?.queryItems = query }
        guard let url = components?.url else {
            throw SoonishError.transport(underlying: URLError(.badURL))
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        if let rawBody {
            request.httpBody = rawBody
            request.setValue(contentType ?? "application/octet-stream", forHTTPHeaderField: "Content-Type")
        } else if let body {
            request.httpBody = try encoder.encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if authenticated {
            guard let pair = tokens.load() else { throw SoonishError.notAuthenticated }
            request.setValue("Bearer \(pair.accessToken)", forHTTPHeaderField: "Authorization")
        }

        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw SoonishError.transport(underlying: error)
        }

        guard let http = response as? HTTPURLResponse else {
            throw SoonishError.transport(underlying: URLError(.badServerResponse))
        }

        if (200..<300).contains(http.statusCode) { return data }

        // アクセストークン切れは 1 度だけ自動で回復させる
        if http.statusCode == 401, authenticated, allowRefresh, try await refresh() {
            return try await sendRaw(
                path: path, method: method, query: query, body: body,
                rawBody: rawBody, contentType: contentType,
                authenticated: authenticated, allowRefresh: false
            )
        }

        throw serverError(from: data, status: http.statusCode)
    }

    private func serverError(from data: Data, status: Int) -> SoonishError {
        if let envelope = try? decoder.decode(ErrorEnvelope.self, from: data) {
            return .server(
                code: envelope.error.code,
                message: envelope.error.message,
                retryable: envelope.error.retryable
            )
        }
        // 封筒で返ってこないのはプロキシ層の異常。5xx は再試行の価値がある
        return .server(code: "http_\(status)", message: "サーバーエラー(\(status))", retryable: status >= 500)
    }

    /// refresh に成功したら true。失敗したらトークンを捨てて再ログインを促す
    private func refresh() async throws -> Bool {
        guard let pair = tokens.load() else { return false }
        struct Body: Encodable { let refreshToken: String }

        do {
            let refreshed: TokenPair = try await send(
                path: "/v1/auth/refresh",
                method: "POST",
                body: Body(refreshToken: pair.refreshToken),
                authenticated: false
            )
            try tokens.save(refreshed)
            return true
        } catch {
            tokens.clear()
            return false
        }
    }
}
