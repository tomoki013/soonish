import SwiftUI
import SwiftData

struct DoneListView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "done" },
        sort: [SortDescriptor(\WantItem.doneAt, order: .reverse)]
    ) private var items: [WantItem]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if items.isEmpty {
                    EmptyStateView(
                        title: "Nothing here yet",
                        message: "Anything on your mind can rest here."
                    )
                    .padding(.top, 48)
                } else {
                    ForEach(items) { item in
                        NavigationLink(value: item) {
                            ItemCardView(
                                item: item,
                                subtitleOverride: subtitle(for: item)
                            )
                        }
                        .buttonStyle(PressableCardStyle())
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
        .navigationTitle(Text("screen.done.title"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func subtitle(for item: WantItem) -> String {
        let name = categories.first { $0.id == item.categoryId }?.name
        let date = (item.doneAt ?? item.updatedAt).formatted(date: .numeric, time: .omitted)
        if let name {
            return "\(name) · \(date)"
        }
        return date
    }
}
