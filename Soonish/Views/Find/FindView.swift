import SwiftUI
import SwiftData

struct FindView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "active" },
        sort: [SortDescriptor(\WantItem.createdAt, order: .reverse)]
    ) private var activeItems: [WantItem]

    @State private var searchText = ""
    @FocusState private var isSearchFocused: Bool

    private var trimmedQuery: String {
        searchText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Simple v1 search over title, memo, URL, Google Maps link, and shelf name.
    private var results: [WantItem] {
        guard !trimmedQuery.isEmpty else { return [] }
        let query = trimmedQuery.lowercased()

        return activeItems.filter { item in
            if item.title.lowercased().contains(query) { return true }
            if item.reason.lowercased().contains(query) { return true }
            if item.memo.lowercased().contains(query) { return true }
            if item.urlString.lowercased().contains(query) { return true }
            if item.mapUrlString.lowercased().contains(query) { return true }
            if let name = category(for: item)?.name, name.lowercased().contains(query) {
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

                    searchBar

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
            .scrollDismissesKeyboard(.interactively)
            .navigationDestination(for: WantItem.self) { item in
                ItemDetailView(item: item)
            }
            .onAppear {
                // Opening this tab means the user wants to type: focus right away.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    isSearchFocused = true
                }
            }
        }
    }

    private var searchBar: some View {
        GlassContainer(cornerRadius: 14) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(isSearchFocused ? Color.primary : Color.secondary)

                TextField("Find", text: $searchText)
                    .textInputAutocapitalization(.never)
                    .focused($isSearchFocused)
                    .submitLabel(.search)

                if !searchText.isEmpty {
                    Button {
                        searchText = ""
                        isSearchFocused = true
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(.tertiary)
                    }
                    .accessibilityLabel(Text("Close"))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
        }
        .animation(.easeOut(duration: 0.15), value: searchText.isEmpty)
    }

    private func section(title: LocalizedStringKey, items: [WantItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)

            ForEach(items) { item in
                NavigationLink(value: item) {
                    ItemCardView(
                        item: item,
                        category: category(for: item),
                        showsMemo: true
                    )
                }
                .buttonStyle(PressableCardStyle())
            }
        }
    }

    private func category(for item: WantItem) -> ShelfCategory? {
        categories.first { $0.id == item.categoryId }
    }
}
