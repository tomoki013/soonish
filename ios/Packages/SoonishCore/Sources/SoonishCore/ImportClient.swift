import Foundation

/// サーバーの ImportJobDto に対応(設計書 §9)。
public struct ImportJob: Codable, Sendable, Identifiable, Equatable {
    public struct Preview: Codable, Sendable, Equatable {
        public struct Sample: Codable, Sendable, Equatable {
            public let title: String?
            public let url: String?
        }

        public let detectedProvider: String
        public let detectedLabel: String
        public let total: Int
        public let duplicates: Int
        public let importable: Int
        public let byType: [String: Int]
        public let samples: [Sample]
        public let truncated: Bool
    }

    public struct Failure: Codable, Sendable, Equatable {
        public let code: String
        public let message: String
    }

    public enum Status: String, Codable, Sendable {
        case uploaded, parsing, previewReady = "preview_ready", importing, done, failed

        /// まだ動いている最中か。ポーリングを続ける判断に使う
        public var isRunning: Bool {
            self == .uploaded || self == .parsing || self == .importing
        }
    }

    public let id: UUID
    public let provider: String
    public let status: Status
    public let preview: Preview?
    public let importedCount: Int
    public let skippedCount: Int
    public let error: Failure?
    public let createdAt: Date
    public let finishedAt: Date?
}

public struct ImportProvider: Codable, Sendable, Identifiable, Equatable {
    public var id: String { provider }
    public let provider: String
    public let label: String
}

extension APIClient {
    /// アップロード。ファイルは multipart で送る。
    ///
    /// ストリームにせず一度メモリへ載せているのは、v1 の上限が 200MB で
    /// 実用上問題がないため。上限を上げるときは
    /// `uploadTask(withStreamedRequest:)` に替える。
    public func uploadImport(fileURL: URL, provider: String) async throws -> ImportJob {
        // security-scoped なファイル(Files アプリ経由)は明示的に開かないと読めない
        let needsScope = fileURL.startAccessingSecurityScopedResource()
        defer { if needsScope { fileURL.stopAccessingSecurityScopedResource() } }

        let fileData = try Data(contentsOf: fileURL)

        var multipart = MultipartBody()
        multipart.addField(name: "provider", value: provider)
        multipart.addFile(name: "file", filename: fileURL.lastPathComponent, data: fileData)

        return try await upload(
            path: "/v1/imports",
            body: multipart.finished(),
            contentType: multipart.contentType
        )
    }

    public func importJob(id: UUID) async throws -> ImportJob {
        try await get(path: "/v1/imports/\(id.uuidString)")
    }

    public func importJobs() async throws -> [ImportJob] {
        struct Response: Decodable { let jobs: [ImportJob] }
        let response: Response = try await get(path: "/v1/imports")
        return response.jobs
    }

    public func importProviders() async throws -> [ImportProvider] {
        struct Response: Decodable { let providers: [ImportProvider] }
        let response: Response = try await get(path: "/v1/imports/providers")
        return response.providers
    }

    public func commitImport(id: UUID) async throws -> ImportJob {
        struct Empty: Encodable {}
        return try await post(path: "/v1/imports/\(id.uuidString)/commit", body: Empty())
    }
}

/// multipart/form-data の組み立て。境界文字列の取り回しを 1 箇所に閉じ込める
struct MultipartBody {
    private let boundary: String
    private var data = Data()

    init(boundary: String = "soonish-\(UUID().uuidString)") {
        self.boundary = boundary
    }

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    mutating func addField(name: String, value: String) {
        appendLine("--\(boundary)")
        appendLine("Content-Disposition: form-data; name=\"\(name)\"")
        appendLine("")
        appendLine(value)
    }

    mutating func addFile(name: String, filename: String, data fileData: Data) {
        appendLine("--\(boundary)")
        // ファイル名はサーバーが形式判定に使う。拡張子を落とすとアダプタが選ばれない
        appendLine("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"")
        appendLine("Content-Type: application/octet-stream")
        appendLine("")
        data.append(fileData)
        appendLine("")
    }

    /// 終端の境界を付けて確定する
    func finished() -> Data {
        data + Data("--\(boundary)--\r\n".utf8)
    }

    private mutating func appendLine(_ line: String) {
        data.append(Data("\(line)\r\n".utf8))
    }
}
