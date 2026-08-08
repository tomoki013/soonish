import SwiftUI
import SoonishCore
import SoonishUI

/**
 コレクションの中身(設計書 §3.2「ライブラリ」)。

 manual と smart を画面上で区別しない。サーバーが同じ形で返すので、
 ユーザーから見れば「まとまり」でしかない(設計書 §7.2)。
 下部の「このコレクションで相談」は、この範囲に閉じたスコープを発行する。
 */
struct CollectionDetailScreen: View {
    @Environment(SoonishEnvironment.self) private var environment

    let collection: StoredCollection

    @State private var items: [RemoteSavedItem] = []
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var showingAIPicker = false
    @State private var isRenaming = false
    @State private var draftName = ""

    var body: some View {
        Group {
            if isLoading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let errorMessage {
                ScreenPlaceholder(title: "読み込めませんでした", message: errorMessage)
            } else if items.isEmpty {
                ScreenPlaceholder(
                    title: "まだ何も入っていません",
                    message: isSmart
                        ? "条件に合う保存物が増えると、ここに自動で並びます。"
                        : "保存物の詳細画面から、このコレクションに追加できます。"
                )
            } else {
                list
            }
        }
        .background(SoonishColor.background)
        .navigationTitle(collection.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !isSmart {
                ToolbarItem(placement: .primaryAction) {
                    Button("名前を変える") {
                        draftName = collection.name
                        isRenaming = true
                    }
                }
            }
        }
        .task { await load() }
        .refreshable { await load() }
        .alert("名前を変える", isPresented: $isRenaming) {
            TextField("コレクション名", text: $draftName)
            Button("変える") { Task { await rename() } }
            Button("やめる", role: .cancel) {}
        }
        .sheet(isPresented: $showingAIPicker) {
            AIPickerSheet(scope: .collection(id: collection.id, name: collection.name))
        }
    }

    private var isSmart: Bool { collection.kind == "smart" }

    private var list: some View {
        List {
            ForEach(items, id: \.id) { item in
                NavigationLink {
                    ItemDetailLoader(itemId: item.id)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.displayTitle ?? item.canonicalUrl ?? "(タイトルなし)")
                            .font(SoonishFont.cardTitle)
                            .foregroundStyle(SoonishColor.textPrimary)
                            .lineLimit(2)
                        if let service = item.sourceService {
                            Text(service)
                                .font(SoonishFont.caption)
                                .foregroundStyle(SoonishColor.textSecondary)
                        }
                    }
                    .padding(.vertical, SoonishSpacing.xs)
                }
                // 既定のままだと文字が画面の端に張り付く
                .listRowInsets(
                    EdgeInsets(
                        top: 0,
                        leading: SoonishSpacing.screenMargin,
                        bottom: 0,
                        trailing: SoonishSpacing.screenMargin
                    )
                )
                .listRowBackground(SoonishColor.background)
                .swipeActions(edge: .trailing) {
                    // smart は条件で決まるので、1 件だけ外すという操作が成立しない
                    if !isSmart {
                        Button("外す", role: .destructive) {
                            Task { await remove(item) }
                        }
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        // **List に付ける。** 親に付けるとスクロールの余白にならず、
        // 最後の行がボタンの下に潜る
        .safeAreaInset(edge: .bottom) { consultBar }
        .contentMargins(.bottom, 96, for: .scrollContent)
    }

    private var consultBar: some View {
        ConsultButton("「\(collection.name)」で相談") { showingAIPicker = true }
            .padding(SoonishSpacing.screenMargin)
            .disabled(items.isEmpty)
    }

    private func load() async {
        errorMessage = nil
        defer { isLoading = false }
        do {
            items = try await environment.api.collectionItems(id: collection.id)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func rename() async {
        let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            _ = try await environment.api.renameCollection(id: collection.id, name: name)
            _ = try? await environment.sync.sync()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func remove(_ item: RemoteSavedItem) async {
        do {
            try await environment.api.removeFromCollection(
                collectionId: collection.id, itemId: item.id
            )
            items.removeAll { $0.id == item.id }
            _ = try? await environment.sync.sync()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
