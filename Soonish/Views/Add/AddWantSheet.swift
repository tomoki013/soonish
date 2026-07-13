import SwiftUI
import SwiftData

/// Quick capture first: paste text or a link, and the sheet splits the
/// URL out and fetches the page title by itself. The "why" and a loose
/// timing are the only questions; everything else is optional.
struct AddWantSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]
    @AppStorage("lastUsedCategoryId") private var lastUsedCategoryId = ""

    var preselectedCategory: ShelfCategory?
    var onKept: (() -> Void)?

    @State private var title = ""
    @State private var reason = ""
    @State private var selectedCategoryId: UUID?
    @State private var timing: WantTiming = .soon
    @State private var memo = ""
    @State private var urlString = ""
    @State private var mapUrlString = ""
    @State private var showDetails = false
    @State private var isFetchingTitle = false
    @FocusState private var isTitleFocused: Bool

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
                    titleSection

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Why did it catch you?")
                            .font(.headline)

                        ReasonPickerView(reason: $reason)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        Text("When?")
                            .font(.headline)

                        TimingPickerView(selection: $timing)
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
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .fill(Color.brand)
                                    .opacity(canKeep ? 1 : 0.35)
                            )
                            .foregroundStyle(.white)
                    }
                    .buttonStyle(PressableCardStyle())
                    .disabled(!canKeep)
                    .animation(.easeOut(duration: 0.15), value: canKeep)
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
        .onAppear {
            applyInitialCategory()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                isTitleFocused = true
            }
        }
    }

    private var titleSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("What do you want to keep?")
                .font(.headline)

            TextField("e.g. Visit that cafe", text: $title, axis: .vertical)
                .lineLimit(1...3)
                .textFieldStyle(.roundedBorder)
                .focused($isTitleFocused)
                .onChange(of: title) { _, newValue in
                    extractLinkIfPresent(from: newValue)
                }

            if urlString.isEmpty {
                Text("Paste a link and the title fills itself in.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            } else {
                capturedLinkChip
            }
        }
    }

    /// The link pulled out of pasted text, shown as a removable chip.
    private var capturedLinkChip: some View {
        HStack(spacing: 6) {
            if isFetchingTitle {
                ProgressView()
                    .controlSize(.mini)
            } else {
                Image(systemName: "link")
                    .font(.system(size: 11, weight: .semibold))
            }

            Text(verbatim: URL(string: urlString)?.host() ?? urlString)
                .font(.caption.weight(.medium))
                .lineLimit(1)
                .truncationMode(.middle)

            Button {
                urlString = ""
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(.tertiary)
            }
            .accessibilityLabel(Text("Delete"))
        }
        .foregroundStyle(.secondary)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(Color.primary.opacity(0.05)))
    }

    private var detailFields: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Memo")
                    .font(.headline)

                TextField("Optional", text: $memo, axis: .vertical)
                    .lineLimit(3...6)
                    .textFieldStyle(.roundedBorder)
            }

            VStack(alignment: .leading, spacing: 10) {
                Label {
                    Text(verbatim: "URL")
                } icon: {
                    Image(systemName: "link")
                        .font(.system(size: 13, weight: .semibold))
                }
                .font(.headline)

                TextField("Optional", text: $urlString)
                    .textFieldStyle(.roundedBorder)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }

            VStack(alignment: .leading, spacing: 10) {
                Label {
                    // Brand name needs no translation.
                    Text(verbatim: "Google Maps")
                } icon: {
                    Image(systemName: "mappin.and.ellipse")
                        .font(.system(size: 13, weight: .semibold))
                }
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

    /// Splits a pasted link out of the title text, then fetches the page
    /// title if the field would otherwise be empty.
    private func extractLinkIfPresent(from text: String) {
        guard let url = LinkPreviewService.firstURL(in: text) else { return }

        if URLValidationService.isGoogleMapsLink(url.absoluteString) {
            mapUrlString = url.absoluteString
        } else {
            urlString = url.absoluteString
        }

        title = text
            .replacingOccurrences(of: url.absoluteString, with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        if title.isEmpty {
            fetchTitle(from: url)
        }
    }

    private func fetchTitle(from url: URL) {
        isFetchingTitle = true
        Task { @MainActor in
            let fetched = await LinkPreviewService.fetchTitle(for: url)
            if title.isEmpty, let fetched {
                title = fetched
            }
            isFetchingTitle = false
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
            reason: reason.trimmingCharacters(in: .whitespacesAndNewlines),
            memo: memo.trimmingCharacters(in: .whitespacesAndNewlines),
            categoryId: selectedCategoryId,
            feeling: timing.rawValue,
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
