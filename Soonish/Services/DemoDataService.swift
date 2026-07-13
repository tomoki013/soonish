import Foundation
import SwiftData

#if DEBUG
/// Screenshot/demo helper: launch with "-demoData" to fill the shelves
/// with sample items. Debug builds only; never runs in release.
enum DemoDataService {
    static func seedIfRequested(context: ModelContext) {
        guard CommandLine.arguments.contains("-demoData") else { return }
        let itemCount = (try? context.fetchCount(FetchDescriptor<WantItem>())) ?? 0
        guard itemCount == 0 else { return }

        let categories = (try? context.fetch(FetchDescriptor<ShelfCategory>(
            sortBy: [SortDescriptor(\.sortOrder)]
        ))) ?? []
        guard !categories.isEmpty else { return }

        func id(_ index: Int) -> UUID? {
            categories.indices.contains(index) ? categories[index].id : nil
        }

        // Demo copy is debug-only, so it stays out of the string catalog.
        // Ages vary widely so the rediscovery section has something to dig up.
        let samples: [(title: String, reason: String, category: Int, feeling: String, ageDays: Double)] = [
            ("京都の朝市に行く", "早起きした日の楽しみにしたい", 0, "soon", 2),
            ("駅前の新しいラーメン屋", "味噌が名物らしい", 1, "soon", 5),
            ("あの話題の映画", "友達がえらい推してた", 2, "soon", 12),
            ("すすめられた小説を読む", "旅の描写がすごいらしい", 3, "someday", 45),
            ("小さいスピーカー", "机の上が音で満ちたら良さそう", 4, "someday", 90),
            ("陶芸体験をしてみる", "土を触ると落ち着くと聞いた", 5, "someday", 150),
            ("紅葉の永観堂", "夜のライトアップがきれいらしい", 0, "seasonal", 200),
            ("ひさしぶりにあの友達と", "会うたび元気になれるから", 6, "soon", 30)
        ]

        for sample in samples {
            let item = WantItem(
                title: sample.title,
                reason: sample.reason,
                categoryId: id(sample.category),
                feeling: sample.feeling,
                createdAt: Date.now.addingTimeInterval(-sample.ageDays * 86_400)
            )
            context.insert(item)
        }

        let done = WantItem(
            title: "サウナに行ってみる",
            reason: "ととのうって何か知りたい",
            categoryId: id(5),
            status: "done",
            feeling: "soon",
            createdAt: Date.now.addingTimeInterval(-12 * 86_400),
            doneAt: Date.now.addingTimeInterval(-2 * 86_400)
        )
        context.insert(done)

        let archived = WantItem(
            title: "腕時計を新調する",
            categoryId: id(4),
            status: "archived",
            feeling: "someday",
            createdAt: Date.now.addingTimeInterval(-20 * 86_400)
        )
        context.insert(archived)

        try? context.save()
    }
}
#endif
