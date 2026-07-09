import SwiftUI
import SwiftData

struct CategoryDetailView: View {
    let category: ShelfCategory
    @Query private var items: [WantItem]

    @State private var isAddPresented = false
    @State private var isEditPresented = false
    @State private var sortByFeeling = false
    @State private var showKeptToast = false

    init(category: ShelfCategory) {
        self.category = category
        let categoryId = category.id
        _items = Query(
            filter: #Predicate<WantItem> {
                $0.categoryId == categoryId && $0.status == "active"
            },
            sort: [SortDescriptor(\WantItem.createdAt, order: .reverse)]
        )
    }

    private var sortedItems: [WantItem] {
        guard sortByFeeling else { return items }
        let order: [String: Int] = ["now": 0, "really": 1, "soonish": 2, "someday": 3]
        return items.sorted {
            (order[$0.feeling] ?? 9) < (order[$1.feeling] ?? 9)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("\(items.count) items")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                if items.isEmpty {
                    EmptyStateView(
                        title: "This shelf is empty",
                        message: emptyMessage,
                        actionTitle: "Keep"
                    ) {
                        isAddPresented = true
                    }
                    .padding(.top, 32)
                } else {
                    ForEach(sortedItems) { item in
                        NavigationLink(value: item) {
                            ItemCardView(item: item, showsMemo: true)
                        }
                        .buttonStyle(PressableCardStyle())
                    }
                }

                NavigationLink(value: ShelfRoute.archivedList) {
                    Text("View put away")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .background(
            // Category color, mixed subtly into the screen background.
            ShelfColor.color(for: category.colorId)
                .opacity(0.10)
                .ignoresSafeArea()
        )
        .navigationTitle(category.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    isAddPresented = true
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(Text("Keep"))
            }

            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Sort", selection: $sortByFeeling) {
                        Text("Newest first").tag(false)
                        Text("By feeling").tag(true)
                    }
                    if !category.isSystem {
                        Button {
                            isEditPresented = true
                        } label: {
                            Text("Edit shelves")
                        }
                    }
                    NavigationLink(value: ShelfRoute.doneList) {
                        Text("View did it")
                    }
                    NavigationLink(value: ShelfRoute.archivedList) {
                        Text("View put away")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .foregroundStyle(.secondary)
                }
                .accessibilityLabel(Text("Menu"))
            }
        }
        .sheet(isPresented: $isAddPresented) {
            AddWantSheet(preselectedCategory: category) {
                withAnimation(.easeOut(duration: 0.3)) {
                    showKeptToast = true
                }
            }
        }
        .sheet(isPresented: $isEditPresented) {
            ShelfEditSheet(category: category)
        }
        .keptToast(isPresented: $showKeptToast)
    }

    /// Per-shelf empty-state copy (spec §22.3). Shelf names are editable,
    /// so this matches only shelves that still carry their seeded name;
    /// renamed and custom shelves fall back to the common copy.
    private var emptyMessage: LocalizedStringKey {
        let seedMessages: [(String, LocalizedStringKey)] = [
            (String(localized: "Places"), "Places you want to go can rest here."),
            (String(localized: "Food"), "Food and places to eat can rest here."),
            (String(localized: "Watch"), "Movies and videos to watch can rest here."),
            (String(localized: "Read"), "Books and articles to read can rest here."),
            (String(localized: "Buy"), "Things catching your eye can rest here."),
            (String(localized: "Try"), "Things to try someday can rest here."),
            (String(localized: "People"), "People to meet and things to do together can rest here."),
            (String(localized: "Other"), "Things you're not sure where to put can rest here.")
        ]
        if let match = seedMessages.first(where: { $0.0 == category.name }) {
            return match.1
        }
        return "Anything you're curious about can rest here."
    }
}
