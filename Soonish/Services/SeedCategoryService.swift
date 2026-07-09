import Foundation
import SwiftData

enum SeedCategoryService {
    /// Seeds the initial shelves on first launch, plus the internal
    /// "Uncategorized" shelf that always exists (isSystem == true).
    static func seedIfNeeded(context: ModelContext) {
        let descriptor = FetchDescriptor<ShelfCategory>()
        let count = (try? context.fetchCount(descriptor)) ?? 0
        guard count == 0 else { return }

        let seeds: [(name: String, colorId: String)] = [
            (String(localized: "Places"), ShelfColor.sky.rawValue),
            (String(localized: "Food"), ShelfColor.orange.rawValue),
            (String(localized: "Watch"), ShelfColor.lavender.rawValue),
            (String(localized: "Read"), ShelfColor.mint.rawValue),
            (String(localized: "Buy"), ShelfColor.rose.rawValue),
            (String(localized: "Try"), ShelfColor.amber.rawValue),
            (String(localized: "People"), ShelfColor.coral.rawValue),
            (String(localized: "Other"), ShelfColor.gray.rawValue)
        ]

        for (index, seed) in seeds.enumerated() {
            context.insert(ShelfCategory(name: seed.name, colorId: seed.colorId, sortOrder: index))
        }

        context.insert(uncategorizedTemplate(sortOrder: seeds.count))
        try? context.save()
    }

    /// Returns the internal "Uncategorized" shelf, creating it if missing.
    static func uncategorized(context: ModelContext) -> ShelfCategory {
        let descriptor = FetchDescriptor<ShelfCategory>(
            predicate: #Predicate { $0.isSystem == true }
        )
        if let existing = try? context.fetch(descriptor).first {
            return existing
        }

        let allCount = (try? context.fetchCount(FetchDescriptor<ShelfCategory>())) ?? 0
        let created = uncategorizedTemplate(sortOrder: allCount)
        context.insert(created)
        return created
    }

    private static func uncategorizedTemplate(sortOrder: Int) -> ShelfCategory {
        ShelfCategory(
            name: String(localized: "Uncategorized"),
            colorId: ShelfColor.gray.rawValue,
            sortOrder: sortOrder,
            isSystem: true
        )
    }
}
