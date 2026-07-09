import SwiftUI
import SwiftData

enum ShelfRoute: Hashable {
    case shelfEdit
    case doneList
    case archivedList
    case settings
}

struct ShelfView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "active" },
        sort: [SortDescriptor(\WantItem.createdAt, order: .reverse)]
    ) private var activeItems: [WantItem]

    @State private var isAddPresented = false
    @State private var showKeptToast = false

    private var visibleCategories: [ShelfCategory] {
        categories.filter { category in
            if category.isSystem {
                return itemCount(for: category) > 0
            }
            return true
        }
    }

    private var recentItems: [WantItem] {
        Array(activeItems.prefix(3))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    categoryGrid

                    if activeItems.isEmpty {
                        EmptyStateView(
                            title: "Nothing here yet",
                            message: "Anything on your mind can rest here.",
                            actionTitle: "Keep"
                        ) {
                            isAddPresented = true
                        }
                        .padding(.top, 16)
                    } else {
                        recentSection
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
            .navigationDestination(for: ShelfCategory.self) { category in
                CategoryDetailView(category: category)
            }
            .navigationDestination(for: WantItem.self) { item in
                ItemDetailView(item: item)
            }
            .navigationDestination(for: ShelfRoute.self) { route in
                switch route {
                case .shelfEdit: ShelfEditView()
                case .doneList: DoneListView()
                case .archivedList: ArchivedListView()
                case .settings: SettingsView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        NavigationLink(value: ShelfRoute.shelfEdit) {
                            Text("Edit shelves")
                        }
                        NavigationLink(value: ShelfRoute.doneList) {
                            Text("screen.done.title")
                        }
                        NavigationLink(value: ShelfRoute.archivedList) {
                            Text("screen.archived.title")
                        }
                        NavigationLink(value: ShelfRoute.settings) {
                            Text("Settings")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityLabel(Text("Menu"))
                }
            }
            .sheet(isPresented: $isAddPresented) {
                AddWantSheet {
                    withAnimation(.easeOut(duration: 0.3)) {
                        showKeptToast = true
                    }
                }
            }
            .keptToast(isPresented: $showKeptToast)
        }
    }

    private var categoryGrid: some View {
        LazyVGrid(
            columns: [GridItem(.flexible(), spacing: 16), GridItem(.flexible())],
            spacing: 0
        ) {
            ForEach(visibleCategories) { category in
                VStack(spacing: 0) {
                    NavigationLink(value: category) {
                        ShelfCardView(category: category, count: itemCount(for: category))
                    }
                    .buttonStyle(PressableCardStyle())

                    // Thin shelf-board line under each card row.
                    Rectangle()
                        .fill(.quaternary)
                        .frame(height: 1)
                        .padding(.top, 12)
                        .padding(.bottom, 20)
                }
            }
        }
    }

    private var recentSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Recently kept")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            ForEach(recentItems) { item in
                NavigationLink(value: item) {
                    ItemCardView(
                        item: item,
                        categoryName: categoryName(for: item)
                    )
                }
                .buttonStyle(PressableCardStyle())
            }
        }
    }

    private func itemCount(for category: ShelfCategory) -> Int {
        activeItems.filter { $0.categoryId == category.id }.count
    }

    private func categoryName(for item: WantItem) -> String? {
        categories.first { $0.id == item.categoryId }?.name
    }
}

/// Light press-down effect on card tap.
struct PressableCardStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
