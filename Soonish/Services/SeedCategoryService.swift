import Foundation
import SwiftData

enum SeedCategoryService {
    private static let seeds: [(name: String, colorId: String, iconId: String)] = [
        (String(localized: "Places"), ShelfColor.sky.rawValue, "mappin.and.ellipse"),
        (String(localized: "Food"), ShelfColor.orange.rawValue, "fork.knife"),
        (String(localized: "Watch"), ShelfColor.lavender.rawValue, "film"),
        (String(localized: "Read"), ShelfColor.mint.rawValue, "book"),
        (String(localized: "Buy"), ShelfColor.rose.rawValue, "bag"),
        (String(localized: "Try"), ShelfColor.amber.rawValue, "sparkles"),
        (String(localized: "People"), ShelfColor.coral.rawValue, "person.2"),
        (String(localized: "Other"), ShelfColor.gray.rawValue, "shippingbox")
    ]

    /// Seeds the initial shelves on first launch, plus the internal
    /// "Uncategorized" shelf that always exists (isSystem == true).
    static func seedIfNeeded(context: ModelContext) {
        let descriptor = FetchDescriptor<ShelfCategory>()
        let count = (try? context.fetchCount(descriptor)) ?? 0
        guard count > 0 else {
            for (index, seed) in seeds.enumerated() {
                context.insert(ShelfCategory(
                    name: seed.name,
                    colorId: seed.colorId,
                    iconId: seed.iconId,
                    sortOrder: index
                ))
            }
            context.insert(uncategorizedTemplate(sortOrder: seeds.count))
            try? context.save()
            return
        }

        backfillIconsIfNeeded(context: context)
    }

    /// Shelves created before icons existed carry the migration default;
    /// give seeded ones their intended icon once.
    private static func backfillIconsIfNeeded(context: ModelContext) {
        let descriptor = FetchDescriptor<ShelfCategory>(
            predicate: #Predicate { $0.iconId == "star" }
        )
        guard let candidates = try? context.fetch(descriptor), !candidates.isEmpty else { return }

        var changed = false
        for category in candidates {
            if category.isSystem {
                category.iconId = "tray"
                changed = true
            } else if let seed = seeds.first(where: { $0.name == category.name }) {
                category.iconId = seed.iconId
                changed = true
            }
        }
        if changed {
            try? context.save()
        }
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
            iconId: "tray",
            sortOrder: sortOrder,
            isSystem: true
        )
    }
}
