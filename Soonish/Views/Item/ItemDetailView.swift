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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(item.title)
                    .font(.title2.weight(.semibold))

                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        if let category {
                            chip(
                                icon: category.iconId,
                                text: category.name,
                                tint: ShelfColor.accent(for: category.colorId),
                                fill: ShelfColor.color(for: category.colorId).opacity(0.45)
                            )
                        }

                        let timing = WantTiming.from(item.feeling)
                        chip(
                            icon: timing.icon,
                            text: timing.label,
                            tint: timing.tint,
                            fill: timing.tint.opacity(0.12)
                        )
                    }

                    Text("Kept on \(item.createdAt.formatted(date: .numeric, time: .omitted))")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }

                if !item.reason.isEmpty {
                    reasonBlock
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
                    linkSection(title: "URL", icon: "link", urlString: item.urlString)
                }

                if !item.mapUrlString.isEmpty {
                    linkSection(title: "Google Maps", icon: "mappin.and.ellipse", urlString: item.mapUrlString)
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
                HStack(spacing: 8) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .semibold))
                    Text("Did it")
                        .font(.body.weight(.semibold))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(Color.brand)
                )
                .foregroundStyle(.white)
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

    /// The saved "why" — shown big, because this is what the future
    /// reader actually needs to feel like going.
    private var reasonBlock: some View {
        let accent = category.map { ShelfColor.accent(for: $0.colorId) }
            ?? Color(red: 0.90, green: 0.36, blue: 0.55)
        let fill = category.map { ShelfColor.color(for: $0.colorId) }
            ?? ShelfColor.rose.color

        return VStack(alignment: .leading, spacing: 6) {
            Text("Why?")
                .font(.caption.weight(.medium))
                .foregroundStyle(accent)

            Text(item.reason)
                .font(.body)
                .foregroundStyle(Color.primary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(fill.opacity(0.3))
        )
    }

    private func chip(icon: String, text: String, tint: Color, fill: Color) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 11, weight: .semibold))
            Text(text)
                .font(.caption.weight(.semibold))
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(fill))
    }

    private func linkSection(title: String, icon: String, urlString: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                // Brand and protocol names need no translation.
                Text(verbatim: title)
            } icon: {
                Image(systemName: icon)
                    .font(.system(size: 12, weight: .semibold))
            }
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
        UINotificationFeedbackGenerator().notificationOccurred(.success)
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
