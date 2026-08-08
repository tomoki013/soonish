import SwiftUI
import SwiftData
import SoonishCore
import SoonishUI

/**
 「コレクションに入れる」(設計書 §7.2)。

 smart は条件で決まるので手で入れられない。一覧には出すが選べないようにして、
 「なぜ選べないのか」をその場に書く(別画面で説明しない)。
 */
struct CollectionPickerSheet: View {
    @Environment(SoonishEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss

    let itemId: UUID

    @Query(sort: \StoredCollection.sortOrder) private var collections: [StoredCollection]

    @State private var isCreating = false
    @State private var draftName = ""
    @State private var errorMessage: String?

    private var manual: [StoredCollection] { collections.filter { $0.kind != "smart" } }
    private var smart: [StoredCollection] { collections.filter { $0.kind == "smart" } }

    var body: some View {
        NavigationStack {
            List {
                if manual.isEmpty {
                    Section {
                        Text("まだコレクションがありません。下のボタンから作れます。")
                            .font(SoonishFont.caption)
                            .foregroundStyle(SoonishColor.textSecondary)
                    }
                } else {
                    Section {
                        ForEach(manual) { collection in
                            Button { Task { await add(to: collection) } } label: {
                                Label(collection.name, systemImage: "folder")
                                    .foregroundStyle(SoonishColor.textPrimary)
                            }
                        }
                    }
                }

                if !smart.isEmpty {
                    Section {
                        ForEach(smart) { collection in
                            Label(collection.name, systemImage: "wand.and.stars")
                                .foregroundStyle(SoonishColor.textTertiary)
                        }
                    } footer: {
                        Text("条件で自動的に決まるコレクションには、手で入れられません。")
                    }
                }

                Section {
                    Button("新しいコレクションを作る", systemImage: "plus") {
                        draftName = ""
                        isCreating = true
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(SoonishColor.background)
            .navigationTitle("コレクションに入れる")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    DismissButton { dismiss() }
                }
            }
            .alert("コレクションを作る", isPresented: $isCreating) {
                TextField("名前(例: 行きたいカフェ)", text: $draftName)
                Button("作って入れる") { Task { await createAndAdd() } }
                Button("やめる", role: .cancel) {}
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

    private func add(to collection: StoredCollection) async {
        do {
            try await environment.api.addToCollection(
                collectionId: collection.id, itemId: itemId
            )
            _ = try? await environment.sync.sync()
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func createAndAdd() async {
        let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            let created = try await environment.api.createCollection(id: UUID(), name: name)
            try await environment.api.addToCollection(collectionId: created.id, itemId: itemId)
            _ = try? await environment.sync.sync()
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
