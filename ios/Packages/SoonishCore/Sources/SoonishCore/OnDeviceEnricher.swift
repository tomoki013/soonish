import Foundation

#if canImport(FoundationModels)
    import FoundationModels
#endif

/// サーバーが渡してくる推定の材料(設計書 §5.5)。**ユーザーの言葉は入っていない**
public struct EnrichmentCandidate: Codable, Sendable, Identifiable, Equatable {
    public var id: UUID { itemId }
    public let itemId: UUID
    public let title: String?
    public let description: String?
    public let excerpt: String?
    public let url: String?
    public let siteName: String?
}

/// 端末が出した推定。サーバーの `deviceEnrichmentSchema` と 1:1
public struct DeviceEnrichment: Codable, Sendable, Equatable {
    public struct Place: Codable, Sendable, Equatable {
        public var name: String?
        public var area: String?
    }

    public var type: ItemType?
    public var category: String?
    public var topics: [String]?
    public var entities: [String]?
    public var place: Place?
    public var brand: String?
    public var summary: String?
    public var keywords: [String]?
    /// 出所。サーバー側で `generated_by` に埋まる
    public var modelId: String
}

extension APIClient {
    /// まだ推定が付いていないもの
    public func pendingEnrichment(limit: Int = 20) async throws -> [EnrichmentCandidate] {
        struct Response: Decodable { let items: [EnrichmentCandidate] }
        let response: Response = try await get(
            path: "/v1/enrich/pending",
            query: [URLQueryItem(name: "limit", value: String(limit))]
        )
        return response.items
    }

    public func submitEnrichment(itemId: UUID, _ enrichment: DeviceEnrichment) async throws {
        try await postExpectingNoContent(
            path: "/v1/enrich/items/\(itemId.uuidString)",
            body: enrichment
        )
    }
}

// MARK: - オンデバイス推定

#if canImport(FoundationModels)

    /**
     Apple Foundation Models による推定の出力(iOS 26)。

     `@Generable` を付けると、モデルがこの構造に沿った出力だけを返すようになる
     (JSON をパースして失敗する経路が消える)。
     */
    @available(iOS 26.0, *)
    @Generable
    struct EnrichmentDraft {
        @Guide(description: "cafe / restaurant / news / gadget のような短い分類。日本語でも英語でもよい")
        var category: String

        @Guide(description: "内容を表す語。最大 6 個", .count(0...6))
        var topics: [String]

        @Guide(description: "登場する固有名詞。最大 6 個", .count(0...6))
        var entities: [String]

        @Guide(description: "店や施設の名前。場所を扱う内容でなければ空文字")
        var placeName: String

        @Guide(description: "市区町村や地域名。分からなければ空文字")
        var placeArea: String

        @Guide(description: "ブランド名。無ければ空文字")
        var brand: String

        @Guide(description: "日本語で 1〜2 文。何であるかが分かれば十分")
        var summary: String

        @Guide(description: "検索に使う語。最大 8 個", .count(0...8))
        var keywords: [String]
    }

#endif

/**
 端末側の AI 推定(設計書 §5.5)。

 **サーバーの Claude を置き換えるものではなく、先に走るもの。**
 対応端末なら無料・オンデバイスで済み、API コストがかからない。
 対応していない端末や、アプリが起動していない間に MCP 経由で増えたものは、
 猶予のあとサーバー側が拾う。

 プロンプトに渡すのは**サーバーが取得したページの情報だけ**で、
 ユーザーのメモや意図は入れない(材料の時点で入っていない)。
 */
/// **MainActor に置かない。** 20 件の推論を UI と同じアクターで回すと、
/// 推論そのものは別スレッドでも、前後の処理が毎回メインに戻ってきて画面が引っかかる。
public final class OnDeviceEnricher: Sendable {
    private let api: APIClient

    /// 1 回の起動で処理する上限。バッテリーを持っていかない
    private let batchLimit: Int

    public init(api: APIClient, batchLimit: Int = 10) {
        self.api = api
        self.batchLimit = batchLimit
    }

    /// この端末で推定できるか
    public static var isAvailable: Bool {
        #if canImport(FoundationModels)
            if #available(iOS 26.0, *) {
                if case .available = SystemLanguageModel.default.availability { return true }
            }
        #endif
        return false
    }

    /// 使えない理由。設定画面で「なぜ使えないか」を出すために持つ
    public static var unavailableReason: String? {
        #if canImport(FoundationModels)
            if #available(iOS 26.0, *) {
                switch SystemLanguageModel.default.availability {
                case .available:
                    return nil
                case let .unavailable(reason):
                    switch reason {
                    case .deviceNotEligible:
                        return "この端末は Apple Intelligence に対応していません"
                    case .appleIntelligenceNotEnabled:
                        return "設定で Apple Intelligence をオンにすると使えます"
                    case .modelNotReady:
                        return "モデルの準備中です。しばらくすると使えるようになります"
                    @unknown default:
                        return "いまは使えません"
                    }
                }
            }
        #endif
        return "この端末は Apple Intelligence に対応していません"
    }

    /**
     未推定のものを取りに行き、端末で推定してサーバーに返す。

     **1 件失敗しても止めない。** 推定は無くても保存・同期・検索は成立する
     (設計書 §0「enrichment の失敗を保存の失敗にしない」)。
     */
    @discardableResult
    public func run() async -> Int {
        guard Self.isAvailable else { return 0 }
        guard let candidates = try? await api.pendingEnrichment(limit: batchLimit) else { return 0 }

        var enriched = 0
        for candidate in candidates {
            guard let draft = await infer(for: candidate) else { continue }
            do {
                try await api.submitEnrichment(itemId: candidate.itemId, draft)
                enriched += 1
            } catch {
                // 送れなかったものは次回また pending に出てくる(冪等)
                continue
            }
        }
        return enriched
    }

    private func infer(for candidate: EnrichmentCandidate) async -> DeviceEnrichment? {
        #if canImport(FoundationModels)
            if #available(iOS 26.0, *) {
                let session = LanguageModelSession(instructions: Self.instructions)
                guard
                    let response = try? await session.respond(
                        to: Self.prompt(for: candidate),
                        generating: EnrichmentDraft.self
                    )
                else { return nil }

                return Self.toEnrichment(response.content)
            }
        #endif
        return nil
    }

    /// 空文字を nil に畳む。モデルは「無い」を空文字で返してくる
    private static func blankToNil(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    #if canImport(FoundationModels)
        @available(iOS 26.0, *)
        private static func toEnrichment(_ draft: EnrichmentDraft) -> DeviceEnrichment {
            let name = blankToNil(draft.placeName)
            let area = blankToNil(draft.placeArea)

            return DeviceEnrichment(
                // type はサーバー側の推定に任せる。端末に分類させると
                // 語彙(ItemType)の同期がずれたときに壊れる
                type: nil,
                category: blankToNil(draft.category),
                topics: draft.topics.isEmpty ? nil : draft.topics,
                entities: draft.entities.isEmpty ? nil : draft.entities,
                place: (name == nil && area == nil)
                    ? nil : DeviceEnrichment.Place(name: name, area: area),
                brand: blankToNil(draft.brand),
                summary: blankToNil(draft.summary),
                keywords: draft.keywords.isEmpty ? nil : draft.keywords,
                modelId: "apple-on-device"
            )
        }
    #endif

    static let instructions = """
        あなたは保存されたコンテンツを分類する裏方の処理です。

        与えられるのは、ユーザーが保存したページから機械的に取得した情報だけです。
        ユーザー自身のメモや意図は含まれていません。推測でユーザーの気持ちを補わないでください。

        - summary は日本語で 1〜2 文。何であるかが分かれば十分です
        - 場所を扱うページ(店・施設・観光地)なら placeName と placeArea を埋めます
        - 分からない項目は空文字にします。埋めるために推測しないでください
        """

    static func prompt(for candidate: EnrichmentCandidate) -> String {
        var lines: [String] = []
        if let title = candidate.title { lines.append("タイトル: \(title)") }
        if let siteName = candidate.siteName { lines.append("サイト: \(siteName)") }
        if let url = candidate.url { lines.append("URL: \(url)") }
        if let description = candidate.description { lines.append("説明: \(description)") }
        if let excerpt = candidate.excerpt {
            // 長い本文をそのまま渡すと、端末のコンテキストを食い潰す
            lines.append("本文の一部: \(excerpt.prefix(800))")
        }
        return lines.joined(separator: "\n")
    }
}
