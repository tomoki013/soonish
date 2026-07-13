import SwiftUI
import SwiftData

enum ShelfRoute: Hashable {
    case shelfEdit
    case doneList
    case archivedList
    case settings
    case privacyPolicy
    case howToUse
}

struct ShelfView: View {
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @Query(
        filter: #Predicate<WantItem> { $0.status == "active" },
        sort: [SortDescriptor(\WantItem.createdAt, order: .reverse)]
    ) private var activeItems: [WantItem]
    @Query(filter: #Predicate<WantItem> { $0.status == "done" })
    private var doneItems: [WantItem]
    @Query(filter: #Predicate<WantItem> { $0.status == "archived" })
    private var archivedItems: [WantItem]

    @State private var isAddPresented = false
    @State private var showKeptToast = false
    @State private var path = NavigationPath()
    @State private var heroPage = 0

    private var visibleCategories: [ShelfCategory] {
        categories.filter { category in
            if category.isSystem {
                return itemCount(for: category) > 0
            }
            return true
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    if !rediscoveryPicks.isEmpty {
                        rediscoverySection
                    }

                    categoryGrid

                    libraryRow

                    if activeItems.isEmpty {
                        EmptyStateView(
                            title: "Nothing here yet",
                            message: "Anything on your mind can rest here.",
                            actionTitle: "Keep"
                        ) {
                            isAddPresented = true
                        }
                        .padding(.top, 8)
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
                case .privacyPolicy:
                    LegalDocumentView(
                        title: "Privacy Policy",
                        body_: "privacy.body",
                        webURL: URL(string: "https://soonish.tmkch.io/privacy")!
                    )
                case .howToUse:
                    HowToUseView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        NavigationLink(value: ShelfRoute.shelfEdit) {
                            Label { Text("Edit shelves") } icon: { Image(systemName: "slider.horizontal.3") }
                        }
                        NavigationLink(value: ShelfRoute.settings) {
                            Label { Text("Settings") } icon: { Image(systemName: "gearshape") }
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
            #if DEBUG
            .onAppear(perform: applyDebugRoute)
            #endif
        }
    }

    #if DEBUG
    /// Screenshot helper: jump straight to a screen via launch arguments.
    private func applyDebugRoute() {
        guard path.isEmpty else { return }
        if CommandLine.arguments.contains("-routeDone") {
            path.append(ShelfRoute.doneList)
        } else if CommandLine.arguments.contains("-routeSettings") {
            path.append(ShelfRoute.settings)
        } else if CommandLine.arguments.contains("-routePrivacy") {
            path.append(ShelfRoute.privacyPolicy)
        } else if CommandLine.arguments.contains("-routeHowTo") {
            path.append(ShelfRoute.howToUse)
        } else if CommandLine.arguments.contains("-routeItem"), let first = activeItems.first {
            path.append(first)
        } else if CommandLine.arguments.contains("-routeCategory"), let first = visibleCategories.first {
            path.append(first)
        }
    }
    #endif

    /// Stable per day: the same few wants resurface all day long.
    private var rediscoveryPicks: [WantItem] {
        RediscoveryService.todaysPicks(from: activeItems)
    }

    /// The daily re-encounter: one big card at a time, swipe for the rest.
    private var rediscoverySection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Today, how about these?")
                .font(.title3.weight(.semibold))

            TabView(selection: $heroPage) {
                ForEach(Array(rediscoveryPicks.enumerated()), id: \.element.id) { index, item in
                    NavigationLink(value: item) {
                        RediscoveryCard(item: item, category: category(for: item))
                    }
                    .buttonStyle(PressableCardStyle())
                    .padding(.horizontal, 20)
                    .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(height: 176)
            .padding(.horizontal, -20)

            if rediscoveryPicks.count > 1 {
                HStack(spacing: 6) {
                    ForEach(rediscoveryPicks.indices, id: \.self) { index in
                        Circle()
                            .fill(index == heroPage ? Color.brand : Color.primary.opacity(0.15))
                            .frame(width: 6, height: 6)
                    }
                }
                .frame(maxWidth: .infinity)
                .animation(.easeOut(duration: 0.2), value: heroPage)
            }
        }
    }

    private var categoryGrid: some View {
        LazyVGrid(
            columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())],
            spacing: 12
        ) {
            ForEach(visibleCategories) { category in
                NavigationLink(value: category) {
                    ShelfCardView(category: category, count: itemCount(for: category))
                }
                .buttonStyle(PressableCardStyle())
            }
        }
    }

    /// Done and put-away items: quiet text links, not competing with the shelf.
    private var libraryRow: some View {
        HStack(spacing: 20) {
            NavigationLink(value: ShelfRoute.doneList) {
                libraryLink(
                    title: Text("screen.done.title"),
                    icon: "checkmark.circle",
                    count: doneItems.count
                )
            }

            NavigationLink(value: ShelfRoute.archivedList) {
                libraryLink(
                    title: Text("screen.archived.title"),
                    icon: "archivebox",
                    count: archivedItems.count
                )
            }

            Spacer()
        }
        .padding(.top, -8)
    }

    private func libraryLink(title: Text, icon: String, count: Int) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .medium))

            title
                .font(.footnote)

            Text("\(count)")
                .font(.footnote.weight(.medium))
                .monospacedDigit()
        }
        .foregroundStyle(.secondary)
    }

    private func itemCount(for category: ShelfCategory) -> Int {
        activeItems.filter { $0.categoryId == category.id }.count
    }

    private func category(for item: WantItem) -> ShelfCategory? {
        categories.first { $0.id == item.categoryId }
    }
}

/// Light press-down effect on card tap.
struct PressableCardStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: configuration.isPressed)
    }
}
