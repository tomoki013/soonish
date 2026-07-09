import Foundation
import SwiftData

@Model
final class ShelfCategory {
    var id: UUID
    var name: String
    var colorId: String
    var sortOrder: Int
    var isSystem: Bool
    var createdAt: Date
    var updatedAt: Date

    init(
        id: UUID = UUID(),
        name: String,
        colorId: String,
        sortOrder: Int,
        isSystem: Bool = false,
        createdAt: Date = .now,
        updatedAt: Date = .now
    ) {
        self.id = id
        self.name = name
        self.colorId = colorId
        self.sortOrder = sortOrder
        self.isSystem = isSystem
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}
