import SwiftUI
import SwiftData
import SoonishCore
import SoonishUI

/// ライブラリ(設計書 §3.2)。コレクションと「すべての保存」
struct LibraryScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var showingProfile = false

    @Query(sort: \StoredCollection.sortOrder) private var collections: [StoredCollection]
    @Query(
        filter: #Predicate<StoredItem> { $0.archivedAt == nil },
        sort: \StoredItem.createdAt,
        order: .reverse
    )
    private var items: [StoredItem]

    @State private var isCreating = false
    @State private var draftName = ""
    @State private var errorMessage: String?

    /**
     件数はサーバーから取り直す。

     件数は保存物の増減で変わるのに、差分同期はコレクション行の `updated_at` を
     見ている。だから同期だけに任せると、アイテムを足しても件数が古いままになる
     (実際に 0 件のまま表示された)。smart は都度評価なので、そもそも
     ローカルに持てる種類の値ではない(設計書 §7.2)。
     取れなければ同期済みの値にそのまま戻る。
     */
    @State private var liveCounts: [UUID: Int] = [:]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
                    if collections.isEmpty {
                        ScreenPlaceholder(
                            title: "コレクションはまだありません",
                            message: "保存が増えると、テーマごとにまとめて相談できるようになります。"
                        )
                        .frame(height: 160)
                    } else {
                        Text("コレクション")
                            .font(SoonishFont.sectionTitle)
                            .foregroundStyle(SoonishColor.textPrimary)

                        ForEach(collections) { collection in
                            collectionCard(collection)
                        }
                    }

                    NavigationLink {
                        AllItemsList(items: items)
                    } label: {
                        HStack {
                            Text("すべての保存")
                                .font(SoonishFont.cardTitle)
                                .foregroundStyle(SoonishColor.textPrimary)
                            Spacer()
                            Text("\(items.count) 件")
                                .font(SoonishFont.caption)
                                .foregroundStyle(SoonishColor.textSecondary)
                            Image(systemName: "chevron.right")
                                .font(.caption)
                                .foregroundStyle(SoonishColor.textTertiary)
                        }
                        .soonishCard()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("すべての保存、\(items.count) 件")
                }
                .padding(SoonishSpacing.screenMargin)
            }
            .background(SoonishColor.background)
            .navigationTitle("ライブラリ")
            .toolbar { ProfileToolbarButton(isPresented: $showingProfile) }
            .sheet(isPresented: $showingProfile) {
                NavigationStack { ProfileScreen() }
            }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("コレクションを作る", systemImage: "plus") {
                        draftName = ""
                        isCreating = true
                    }
                }
            }
            .task { await refreshCounts() }
            .refreshable {
                _ = try? await environment.sync.sync()
                await refreshCounts()
            }
            .alert("コレクションを作る", isPresented: $isCreating) {
                TextField("名前(例: 行きたいカフェ)", text: $draftName)
                Button("作る") { Task { await create() } }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("あとから名前は変えられます。")
            }
            .alert("うまくいきませんでした", isPresented: hasError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
        }
    }

    private var hasError: Binding<Bool> {
        Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })
    }

    private func collectionCard(_ collection: StoredCollection) -> some View {
        NavigationLink {
            CollectionDetailScreen(collection: collection)
        } label: {
            VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
                HStack {
                    // smart は条件で自動的に増える。アイコンだけで区別を示す
                    Image(systemName: collection.kind == "smart" ? "wand.and.stars" : "folder")
                        .foregroundStyle(SoonishColor.accent)
                    Text(collection.name)
                        .font(SoonishFont.cardTitle)
                        .foregroundStyle(SoonishColor.textPrimary)
                    Spacer()
                    Text("\(count(of: collection)) 件")
                        .font(SoonishFont.caption)
                        .foregroundStyle(SoonishColor.textSecondary)
                    Image(systemName: "chevron.right")
                        .font(.caption)
                        .foregroundStyle(SoonishColor.textTertiary)
                }
            }
            .soonishCard()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(collection.name)、\(count(of: collection)) 件")
        .accessibilityHint("開いて中身を見る、またはこのコレクションで相談する")
        .contextMenu {
            Button("削除", systemImage: "trash", role: .destructive) {
                Task { await delete(collection) }
            }
        }
    }

    private func count(of collection: StoredCollection) -> Int {
        liveCounts[collection.id] ?? collection.itemCount
    }

    private func refreshCounts() async {
        guard let remote = try? await environment.api.collections() else { return }
        liveCounts = Dictionary(uniqueKeysWithValues: remote.map { ($0.id, $0.itemCount) })
    }

    private func create() async {
        let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            // id はクライアント生成。再送しても増えない(設計書 §3.3)
            _ = try await environment.api.createCollection(id: UUID(), name: name)
            _ = try? await environment.sync.sync()
            await refreshCounts()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func delete(_ collection: StoredCollection) async {
        do {
            try await environment.api.deleteCollection(id: collection.id)
            _ = try? await environment.sync.sync()
            await refreshCounts()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

struct AllItemsList: View {
    let items: [StoredItem]

    var body: some View {
        List(items) { item in
            NavigationLink {
                ItemDetailScreen(item: item)
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title)
                        .font(SoonishFont.cardTitle)
                        .foregroundStyle(SoonishColor.textPrimary)
                        .lineLimit(2)
                    HStack(spacing: SoonishSpacing.xs) {
                        if let intent = item.intent { IntentChip(intent.label) }
                        if let label = item.type.statusLabel(for: item.status) {
                            IntentChip(label, isSelected: true)
                        }
                    }
                }
            }
            .listRowBackground(SoonishColor.background)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(SoonishColor.background)
        .navigationTitle("すべての保存")
    }
}
