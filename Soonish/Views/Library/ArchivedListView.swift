import SwiftUI
import SwiftData

struct ArchivedListView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "archived" },
        sort: [SortDescriptor(\WantItem.updatedAt, order: .reverse)]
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
                                subtitleOverride: categoryName(for: item)
                            )
                        }
                        .buttonStyle(PressableCardStyle())
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
        .navigationTitle(Text("screen.archived.title"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func categoryName(for item: WantItem) -> String? {
        categories.first { $0.id == item.categoryId }?.name
    }
}
