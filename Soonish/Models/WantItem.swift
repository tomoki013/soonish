import Foundation
import SwiftData

@Model
final class WantItem {
    var id: UUID
    var title: String
    /// Why this caught your eye — the hook for rediscovery later.
    var reason: String = ""
    var memo: String
    var categoryId: UUID?
    var status: String
    var feeling: String
    var urlString: String
    var mapUrlString: String
    var createdAt: Date
    var updatedAt: Date
    var doneAt: Date?

    init(
        id: UUID = UUID(),
        title: String,
        reason: String = "",
        memo: String = "",
        categoryId: UUID? = nil,
        status: String = "active",
        feeling: String = "soonish",
        urlString: String = "",
        mapUrlString: String = "",
        createdAt: Date = .now,
        updatedAt: Date = .now,
        doneAt: Date? = nil
    ) {
        self.id = id
        self.title = title
        self.reason = reason
        self.memo = memo
        self.categoryId = categoryId
        self.status = status
        self.feeling = feeling
        self.urlString = urlString
        self.mapUrlString = mapUrlString
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.doneAt = doneAt
    }
}
