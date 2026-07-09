import SwiftUI
import SwiftData

struct AddWantSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @AppStorage("lastUsedCategoryId") private var lastUsedCategoryId = ""

    var preselectedCategory: ShelfCategory?
    var onKept: (() -> Void)?

    @State private var title = ""
    @State private var selectedCategoryId: UUID?
    @State private var feeling: WantFeeling = .soonish
    @State private var memo = ""
    @State private var urlString = ""
    @State private var mapUrlString = ""
    @State private var showDetails = false

    private var selectableCategories: [ShelfCategory] {
        categories.filter { !$0.isSystem }
    }

    private var mapLinkInvalid: Bool {
        let trimmed = mapUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && !URLValidationService.isGoogleMapsLink(trimmed)
    }

    private var canKeep: Bool {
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

                    if showDetails {
                        detailFields
                    } else {
                        Button {
                            withAnimation(.easeOut(duration: 0.2)) {
                                showDetails = true
                            }
                        } label: {
                            Label {
                                Text("More details")
                            } icon: {
                                Image(systemName: "plus")
                            }
                            .font(.subheadline)
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                    }

                    Button(action: keep) {
                        Text("Keep")
                            .font(.body.weight(.medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(canKeep ? Color.primary.opacity(0.85) : Color.primary.opacity(0.2))
                            )
                            .foregroundStyle(Color(.systemBackground))
                    }
                    .buttonStyle(PressableCardStyle())
                    .disabled(!canKeep)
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
        .presentationDetents([.large])
        .onAppear(perform: applyInitialCategory)
    }

    private var detailFields: some View {
        VStack(alignment: .leading, spacing: 24) {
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
        }
    }

    private func applyInitialCategory() {
        if let preselectedCategory {
            selectedCategoryId = preselectedCategory.id
            return
        }
        if let lastUsed = UUID(uuidString: lastUsedCategoryId),
           selectableCategories.contains(where: { $0.id == lastUsed }) {
            selectedCategoryId = lastUsed
            return
        }
        selectedCategoryId = selectableCategories.first?.id
    }

    private func keep() {
        guard let selectedCategoryId else { return }

        let item = WantItem(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            memo: memo.trimmingCharacters(in: .whitespacesAndNewlines),
            categoryId: selectedCategoryId,
            feeling: feeling.rawValue,
            urlString: urlString.trimmingCharacters(in: .whitespacesAndNewlines),
            mapUrlString: mapUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
        )
        modelContext.insert(item)
        try? modelContext.save()
        lastUsedCategoryId = selectedCategoryId.uuidString
        onKept?()
        dismiss()
    }
}
