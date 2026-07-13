import SwiftUI
import SwiftData

/// Creates a new shelf (category == nil) or edits an existing one.
struct ShelfEditSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query private var allCategories: [ShelfCategory]

    let category: ShelfCategory?

    @State private var name = ""
    @State private var colorId = ShelfColor.cream.rawValue
    @State private var iconId = "star"
    @State private var isDeleteConfirmPresented = false

    private static let iconChoices = [
        "star", "heart", "sparkles", "mappin.and.ellipse", "fork.knife",
        "film", "book", "bag", "person.2", "gamecontroller",
        "music.note", "camera", "airplane", "gift", "pawprint",
        "dumbbell", "paintpalette", "cup.and.saucer", "leaf", "shippingbox"
    ]

    private var isNew: Bool { category == nil }

    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Shelf name")
                            .font(.headline)

                        TextField("e.g. Places", text: $name)
                            .textFieldStyle(.roundedBorder)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Pick a color")
                            .font(.headline)

                        ShelfColorPicker(selectedColorId: $colorId)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Pick an icon")
                            .font(.headline)

                        iconPicker
                    }

                    Button(action: save) {
                        Text(isNew ? "Create" : "Update")
                            .font(.body.weight(.medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(canSave ? Color.primary.opacity(0.85) : Color.primary.opacity(0.2))
                            )
                            .foregroundStyle(Color(.systemBackground))
                    }
                    .buttonStyle(PressableCardStyle())
                    .disabled(!canSave)

                    if !isNew {
                        Button(role: .destructive) {
                            isDeleteConfirmPresented = true
                        } label: {
                            Text("Delete this shelf")
                                .font(.subheadline)
                                .frame(maxWidth: .infinity)
                        }
                        .padding(.top, 8)
                    }
                }
                .padding(20)
            }
            .navigationTitle(isNew ? Text("New shelf") : Text("Edit shelves"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityLabel(Text("Close"))
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear {
            if let category {
                name = category.name
                colorId = category.colorId
                iconId = category.iconId
            }
        }
        .alert("Delete this shelf?", isPresented: $isDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive, action: deleteShelf)
        } message: {
            Text("Items on this shelf will move to \"Uncategorized\".")
        }
    }

    private var iconPicker: some View {
        LazyVGrid(
            columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 5),
            spacing: 10
        ) {
            ForEach(Self.iconChoices, id: \.self) { icon in
                let isSelected = icon == iconId
                let accent = ShelfColor.accent(for: colorId)

                Button {
                    withAnimation(.spring(response: 0.25, dampingFraction: 0.7)) {
                        iconId = icon
                    }
                } label: {
                    Image(systemName: icon)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(isSelected ? accent : Color.secondary)
                        .frame(width: 48, height: 48)
                        .background(
                            Circle().fill(
                                isSelected
                                    ? ShelfColor.color(for: colorId).opacity(0.7)
                                    : Color.primary.opacity(0.04)
                            )
                        )
                        .overlay(
                            Circle().strokeBorder(
                                isSelected ? accent.opacity(0.6) : Color.clear,
                                lineWidth: 1.5
                            )
                        )
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func save() {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)

        if let category {
            category.name = trimmedName
            category.colorId = colorId
            category.iconId = iconId
            category.updatedAt = .now
        } else {
            let maxOrder = allCategories.filter { !$0.isSystem }.map(\.sortOrder).max() ?? -1
            modelContext.insert(ShelfCategory(
                name: trimmedName,
                colorId: colorId,
                iconId: iconId,
                sortOrder: maxOrder + 1
            ))
        }
        try? modelContext.save()
        dismiss()
    }

    private func deleteShelf() {
        guard let category else { return }

        // Items are never deleted with their shelf; they move to "Uncategorized".
        let uncategorized = SeedCategoryService.uncategorized(context: modelContext)
        let categoryId = category.id
        let descriptor = FetchDescriptor<WantItem>(
            predicate: #Predicate { $0.categoryId == categoryId }
        )
        if let items = try? modelContext.fetch(descriptor) {
            for item in items {
                item.categoryId = uncategorized.id
                item.updatedAt = .now
            }
        }

        modelContext.delete(category)
        try? modelContext.save()
        dismiss()
    }
}
