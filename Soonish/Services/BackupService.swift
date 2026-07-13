import Foundation
import SwiftData

struct BackupPayload: Codable {
    var app: String
    var version: Int
    var exportedAt: Date
    var categories: [BackupCategory]
    var items: [BackupItem]
}

struct BackupCategory: Codable {
    var id: UUID
    var name: String
    var colorId: String
    // Optional so backups from before icons existed still import.
    var iconId: String?
    var sortOrder: Int
    var isSystem: Bool
    var createdAt: Date
    var updatedAt: Date
}

struct BackupItem: Codable {
    var id: UUID
    var title: String
    // Optional so backups from before reasons existed still import.
    var reason: String?
    var memo: String
    var categoryId: UUID?
    var status: String
    var feeling: String
    var urlString: String
    var mapUrlString: String
    var createdAt: Date
    var updatedAt: Date
    var doneAt: Date?
}

enum BackupService {
    static var suggestedFileName: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        return "soonish-backup-\(formatter.string(from: .now)).json"
    }

    static func exportData(context: ModelContext) throws -> Data {
        let categories = try context.fetch(FetchDescriptor<ShelfCategory>(
            sortBy: [SortDescriptor(\.sortOrder)]
        ))
        let items = try context.fetch(FetchDescriptor<WantItem>(
            sortBy: [SortDescriptor(\.createdAt)]
        ))

        let payload = BackupPayload(
            app: "Soonish",
            version: 1,
            exportedAt: .now,
            categories: categories.map {
                BackupCategory(
                    id: $0.id, name: $0.name, colorId: $0.colorId,
                    iconId: $0.iconId, sortOrder: $0.sortOrder, isSystem: $0.isSystem,
                    createdAt: $0.createdAt, updatedAt: $0.updatedAt
                )
            },
            items: items.map {
                BackupItem(
                    id: $0.id, title: $0.title, reason: $0.reason, memo: $0.memo,
                    categoryId: $0.categoryId, status: $0.status,
                    feeling: $0.feeling, urlString: $0.urlString,
                    mapUrlString: $0.mapUrlString, createdAt: $0.createdAt,
                    updatedAt: $0.updatedAt, doneAt: $0.doneAt
                )
            }
        )

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try encoder.encode(payload)
    }

    /// Additive import: existing ids are kept as-is, unknown ids are inserted.
    static func importData(_ data: Data, context: ModelContext) throws {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let payload = try decoder.decode(BackupPayload.self, from: data)

        let existingCategoryIds = Set(
            try context.fetch(FetchDescriptor<ShelfCategory>()).map(\.id)
        )
        let existingItemIds = Set(
            try context.fetch(FetchDescriptor<WantItem>()).map(\.id)
        )
        var sortOrder = (try? context.fetchCount(FetchDescriptor<ShelfCategory>())) ?? 0

        for category in payload.categories where !existingCategoryIds.contains(category.id) {
            // Never import a second system shelf; the local one already exists.
            if category.isSystem { continue }
            context.insert(ShelfCategory(
                id: category.id, name: category.name, colorId: category.colorId,
                iconId: category.iconId ?? "star", sortOrder: sortOrder, isSystem: false,
                createdAt: category.createdAt, updatedAt: category.updatedAt
            ))
            sortOrder += 1
        }

        let knownCategoryIds = existingCategoryIds.union(payload.categories.map(\.id))

        for item in payload.items where !existingItemIds.contains(item.id) {
            let categoryId = item.categoryId.flatMap {
                knownCategoryIds.contains($0) ? $0 : nil
            }
            context.insert(WantItem(
                id: item.id, title: item.title, reason: item.reason ?? "",
                memo: item.memo, categoryId: categoryId, status: item.status,
                feeling: item.feeling, urlString: item.urlString,
                mapUrlString: item.mapUrlString, createdAt: item.createdAt,
                updatedAt: item.updatedAt, doneAt: item.doneAt
            ))
        }

        try context.save()
    }
}
