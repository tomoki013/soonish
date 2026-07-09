import SwiftUI
import SwiftData

struct ItemEditView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]

    let item: WantItem

    @State private var title = ""
    @State private var selectedCategoryId: UUID?
    @State private var feeling: WantFeeling = .soonish
    @State private var memo = ""
    @State private var urlString = ""
    @State private var mapUrlString = ""

    private var selectableCategories: [ShelfCategory] {
        categories.filter { !$0.isSystem || $0.id == item.categoryId }
    }

    private var mapLinkInvalid: Bool {
        let trimmed = mapUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && !URLValidationService.isGoogleMapsLink(trimmed)
    }

    private var canUpdate: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && selectedCategoryId != nil
            && !mapLinkInvalid
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("What do you want to keep?")
                            .font(.headline)
                        TextField("e.g. Visit that cafe", text: $title)
                            .textFieldStyle(.roundedBorder)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Which shelf?")
                            .font(.headline)
                        ShelfPickerView(
                            categories: selectableCategories,
                            selectedCategoryId: $selectedCategoryId
                        )
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("How much do you want to?")
                            .font(.headline)
                        FeelingPickerView(selection: $feeling)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Memo")
                            .font(.headline)
                        TextField("Optional", text: $memo, axis: .vertical)
                            .lineLimit(3...6)
                            .textFieldStyle(.roundedBorder)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text(verbatim: "URL")
                            .font(.headline)
                        TextField("Optional", text: $urlString)
                            .textFieldStyle(.roundedBorder)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Google Maps link")
                            .font(.headline)
                        TextField("Optional", text: $mapUrlString)
                            .textFieldStyle(.roundedBorder)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()

                        if mapLinkInvalid {
                            Text("Only Google Maps links can be added.")
                                .font(.caption)
                                .foregroundStyle(.red)
                        }
                    }

                    Button(action: update) {
                        Text("Update")
                            .font(.body.weight(.medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(canUpdate ? Color.primary.opacity(0.85) : Color.primary.opacity(0.2))
                            )
                            .foregroundStyle(Color(.systemBackground))
                    }
                    .buttonStyle(PressableCardStyle())
                    .disabled(!canUpdate)
                }
                .padding(20)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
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
        .onAppear(perform: loadItem)
    }

    private func loadItem() {
        title = item.title
        selectedCategoryId = item.categoryId
        feeling = WantFeeling(rawValue: item.feeling) ?? .soonish
        memo = item.memo
        urlString = item.urlString
        mapUrlString = item.mapUrlString
    }

    private func update() {
        item.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        item.categoryId = selectedCategoryId
        item.feeling = feeling.rawValue
        item.memo = memo.trimmingCharacters(in: .whitespacesAndNewlines)
        item.urlString = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        item.mapUrlString = mapUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
        item.updatedAt = .now
        try? modelContext.save()
        dismiss()
    }
}
