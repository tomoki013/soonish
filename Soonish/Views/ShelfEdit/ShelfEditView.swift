import SwiftUI
import SwiftData

struct ShelfEditView: View {
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]

    @State private var editingCategory: ShelfCategory?
    @State private var isNewShelfPresented = false

    private var editableCategories: [ShelfCategory] {
        categories.filter { !$0.isSystem }
    }

    var body: some View {
        List {
            Section {
                ForEach(editableCategories) { category in
                    Button {
                        editingCategory = category
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "line.3.horizontal")
                                .foregroundStyle(.tertiary)

                            Text(category.name)
                                .foregroundStyle(Color.primary)

                            Spacer()

                            Circle()
                                .fill(ShelfColor.color(for: category.colorId))
                                .frame(width: 18, height: 18)
                        }
                    }
                }
                .onMove(perform: move)
            } header: {
                Text("You can reorder shelves, or change their names and colors.")
                    .textCase(nil)
            }

            Section {
                Button {
                    isNewShelfPresented = true
                } label: {
                    Label {
                        Text("New shelf")
                    } icon: {
                        Image(systemName: "plus")
                    }
                }
            }
        }
        .environment(\.editMode, .constant(.active))
        .navigationTitle(Text("Edit shelves"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editingCategory) { category in
            ShelfEditSheet(category: category)
        }
        .sheet(isPresented: $isNewShelfPresented) {
            ShelfEditSheet(category: nil)
        }
    }

    private func move(from source: IndexSet, to destination: Int) {
        var reordered = editableCategories
        reordered.move(fromOffsets: source, toOffset: destination)
        for (index, category) in reordered.enumerated() {
            category.sortOrder = index
            category.updatedAt = .now
        }
        // Keep the system shelf at the end.
        for category in categories where category.isSystem {
            category.sortOrder = reordered.count
        }
        try? modelContext.save()
    }
}
