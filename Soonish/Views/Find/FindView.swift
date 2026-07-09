import SwiftUI
import SwiftData

struct FindView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "active" },
        sort: [SortDescriptor(\WantItem.createdAt, order: .reverse)]
    ) private var activeItems: [WantItem]

    @State private var searchText = ""

    private var trimmedQuery: String {
        searchText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Simple v1 search over title, memo, URL, Google Maps link, and shelf name.
    private var results: [WantItem] {
        guard !trimmedQuery.isEmpty else { return [] }
        let query = trimmedQuery.lowercased()

        return activeItems.filter { item in
            if item.title.lowercased().contains(query) { return true }
            if item.memo.lowercased().contains(query) { return true }
            if item.urlString.lowercased().contains(query) { return true }
            if item.mapUrlString.lowercased().contains(query) { return true }
            if let name = categoryName(for: item), name.lowercased().contains(query) {
                return true
            }
            return false
        }
    }

    private var recentItems: [WantItem] {
        Array(activeItems.prefix(3))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Find from your shelf")
                        .font(.title3.weight(.semibold))
                        .padding(.top, 8)

                    GlassContainer(cornerRadius: 12) {
                        HStack(spacing: 8) {
                            Image(systemName: "magnifyingglass")
                                .foregroundStyle(.secondary)
                            TextField("Find", text: $searchText)
                                .textInputAutocapitalization(.never)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                    }

                    if trimmedQuery.isEmpty {
                        if !recentItems.isEmpty {
                            section(title: "Recently kept", items: recentItems)
                        }
                    } else if results.isEmpty {
                        EmptyStateView(
                            title: "Not found",
                            message: "Try different words."
                        )
                        .padding(.top, 24)
                    } else {
                        section(title: "Results", items: results)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
            }
            .navigationDestination(for: WantItem.self) { item in
                ItemDetailView(item: item)
            }
        }
    }

    private func section(title: LocalizedStringKey, items: [WantItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.subheadline)
                .foregroundStyle(.secondary)

            ForEach(items) { item in
                NavigationLink(value: item) {
                    ItemCardView(
                        item: item,
                        categoryName: categoryName(for: item),
                        showsMemo: true
                    )
                }
                .buttonStyle(PressableCardStyle())
            }
        }
    }

    private func categoryName(for item: WantItem) -> String? {
        categories.first { $0.id == item.categoryId }?.name
    }
}
