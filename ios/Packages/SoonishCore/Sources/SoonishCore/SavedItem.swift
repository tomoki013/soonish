import Foundation

/// 保存物の種類。サーバーの `item_type` enum(設計書 §2)と文字列が一致すること。
public enum ItemType: String, Codable, Sendable, CaseIterable {
    case url
    case place
    case article
    case product
    case recipe
    case video
    case post
    case image
    case text
    case idea
}

/// 内部状態。表示文言は ItemType ごとに変える(設計書 §7.1)。
public enum ItemStatus: String, Codable, Sendable, CaseIterable {
    case saved
    case planned
    case done
}

/// ユーザーが 1 タップで付ける意図。すべて任意(設計書 §6)。
public enum Intent: String, Codable, Sendable, CaseIterable {
    case wantToGo = "want_to_go"
    case dateCandidate = "date_candidate"
    case travelCandidate = "travel_candidate"
    case readLater = "read_later"
    case study
    case reference
    case wantToBuy = "want_to_buy"
    case compare
    case giftCandidate = "gift_candidate"
    case designReference = "design_reference"
    case tryCooking = "try_cooking"
    case other
}

/// done 後に任意で残す感想。1 タップで終わる 4 択(設計書 §7.1)。
public enum Outcome: String, Codable, Sendable, CaseIterable {
    case loved
    case good
    case ok
    case notForMe = "not_for_me"
}

/// ユーザー自身が明示した情報。AI はここを書き換えない(設計書 §5 の最重要制約)。
public struct UserContext: Codable, Sendable, Equatable {
    public var titleOverride: String?
    public var note: String?
    public var intent: Intent?
    public var outcome: Outcome?

    public init(
        titleOverride: String? = nil,
        note: String? = nil,
        intent: Intent? = nil,
        outcome: Outcome? = nil
    ) {
        self.titleOverride = titleOverride
        self.note = note
        self.intent = intent
        self.outcome = outcome
    }
}

/// 保存アイテム。id はクライアントで採番する(オフライン保存と再送の冪等性。設計書 §3.4)。
public struct SavedItem: Codable, Sendable, Identifiable, Equatable {
    public var id: UUID
    public var type: ItemType
    public var status: ItemStatus
    public var userContext: UserContext

    /// 表示用スナップショット。サーバーが source/derived から昇格させる(設計書 §2.1)
    public var displayTitle: String?
    public var displayImage: String?
    public var canonicalUrl: String?
    public var sourceService: String?

    public var plannedAt: Date?
    public var doneAt: Date?
    public var archivedAt: Date?
    public var createdAt: Date
    public var updatedAt: Date

    public init(
        id: UUID = UUID(),
        type: ItemType = .url,
        status: ItemStatus = .saved,
        userContext: UserContext = UserContext(),
        displayTitle: String? = nil,
        displayImage: String? = nil,
        canonicalUrl: String? = nil,
        sourceService: String? = nil,
        plannedAt: Date? = nil,
        doneAt: Date? = nil,
        archivedAt: Date? = nil,
        createdAt: Date = Date(),
        updatedAt: Date = Date()
    ) {
        self.id = id
        self.type = type
        self.status = status
        self.userContext = userContext
        self.displayTitle = displayTitle
        self.displayImage = displayImage
        self.canonicalUrl = canonicalUrl
        self.sourceService = sourceService
        self.plannedAt = plannedAt
        self.doneAt = doneAt
        self.archivedAt = archivedAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    /// アーカイブは status と直交(done のままアーカイブできる。設計書 §2.1)
    public var isArchived: Bool { archivedAt != nil }
}
