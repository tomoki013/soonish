import SwiftUI
import SwiftData

struct ItemDetailView: View {
    @Environment(\.modelContext) private var modelContext
    @Environment(\.dismiss) private var dismiss
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]

    @Bindable var item: WantItem

    @State private var isEditPresented = false
    @State private var isDeleteConfirmPresented = false

    private var category: ShelfCategory? {
        categories.first { $0.id == item.categoryId }
    }

    private var feelingLabel: String {
        WantFeeling(rawValue: item.feeling)?.label ?? item.feeling
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(item.title)
                    .font(.title2.weight(.semibold))

                VStack(alignment: .leading, spacing: 4) {
                    if let category {
                        Text(verbatim: "\(category.name) · \(feelingLabel)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    } else {
                        Text(feelingLabel)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }

                    Text("Kept on \(item.createdAt.formatted(date: .numeric, time: .omitted))")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }

                if !item.memo.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Memo")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)

                        Text(item.memo)
                            .font(.body)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(Color(.secondarySystemGroupedBackground))
                            )
                    }
                }

                if !item.urlString.isEmpty {
                    linkSection(title: "URL", urlString: item.urlString)
                }

                if !item.mapUrlString.isEmpty {
                    linkSection(title: "Google Maps link", urlString: item.mapUrlString)
                }

                if item.status == WantStatus.active.rawValue {
                    activeActions
                } else {
                    restoreAction
                }
            }
            .padding(20)
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        isEditPresented = true
                    } label: {
                        Text("Edit")
                    }

                    Menu {
                        ForEach(categories.filter { !$0.isSystem }) { candidate in
                            Button(candidate.name) {
                                move(to: candidate)
                            }
                        }
                    } label: {
                        Text("Move to shelf")
                    }

                    Button(role: .destructive) {
                        isDeleteConfirmPresented = true
                    } label: {
                        Text("Delete")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .foregroundStyle(.secondary)
                }
                .accessibilityLabel(Text("Menu"))
            }
        }
        .sheet(isPresented: $isEditPresented) {
            ItemEditView(item: item)
        }
        .alert("Delete this want?", isPresented: $isDeleteConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive, action: deleteItem)
        } message: {
            Text("This cannot be undone.")
        }
    }

    private var activeActions: some View {
        VStack(spacing: 16) {
            Button(action: markDone) {
                Text("Did it")
                    .font(.body.weight(.medium))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(Color.primary.opacity(0.85))
                    )
                    .foregroundStyle(Color(.systemBackground))
            }
            .buttonStyle(PressableCardStyle())

            HStack(spacing: 24) {
                Button("Edit") {
                    isEditPresented = true
                }
                Button("Put away", action: putAway)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
        .padding(.top, 8)
    }

    private var restoreAction: some View {
        Button(action: restore) {
            Text("Back to shelf")
                .font(.body.weight(.medium))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(Color.primary.opacity(0.1))
                )
                .foregroundStyle(Color.primary)
        }
        .buttonStyle(PressableCardStyle())
        .padding(.top, 8)
    }

    private func linkSection(title: LocalizedStringKey, urlString: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.subheadline)
                .foregroundStyle(.secondary)

            if let url = URL(string: urlString) {
                Link(urlString, destination: url)
                    .font(.callout)
                    .lineLimit(1)
                    .truncationMode(.middle)
            } else {
                Text(urlString)
                    .font(.callout)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
    }

    private func markDone() {
        item.status = WantStatus.done.rawValue
        item.doneAt = .now
        item.updatedAt = .now
        try? modelContext.save()
        dismiss()
    }

    private func putAway() {
        item.status = WantStatus.archived.rawValue
        item.updatedAt = .now
        try? modelContext.save()
        dismiss()
    }

    private func restore() {
        item.status = WantStatus.active.rawValue
        item.doneAt = nil
        item.updatedAt = .now
        try? modelContext.save()
        dismiss()
    }

    private func move(to category: ShelfCategory) {
        item.categoryId = category.id
        item.updatedAt = .now
        try? modelContext.save()
    }

    private func deleteItem() {
        modelContext.delete(item)
        try? modelContext.save()
        dismiss()
    }
}
