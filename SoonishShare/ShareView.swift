import SwiftUI
import SwiftData
import UniformTypeIdentifiers

/// Compact keep form for the share sheet: title comes from the shared
/// text or link, everything else is one tap each.
struct ShareView: View {
    let inputItems: [NSExtensionItem]
    var onComplete: () -> Void
    var onCancel: () -> Void

    @Environment(\.modelContext) private var modelContext
    @Query(sort: \ShelfCategory.sortOrder) private var categories: [ShelfCategory]

    @State private var title = ""
    @State private var reason = ""
    @State private var timing: WantTiming = .soon
    @State private var selectedCategoryId: UUID?
    @State private var urlString = ""
    @State private var mapUrlString = ""
    @State private var isFetchingTitle = false
    @State private var didLoadContent = false

    private var selectableCategories: [ShelfCategory] {
        categories.filter { !$0.isSystem }
    }

    private var canKeep: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && selectedCategoryId != nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("What do you want to keep?")
                            .font(.headline)

                        TextField("e.g. Visit that cafe", text: $title, axis: .vertical)
                            .lineLimit(1...3)
                            .textFieldStyle(.roundedBorder)

                        if !urlString.isEmpty || !mapUrlString.isEmpty {
                            HStack(spacing: 6) {
                                if isFetchingTitle {
                                    ProgressView()
                                        .controlSize(.mini)
                                } else {
                                    Image(systemName: "link")
                                        .font(.system(size: 11, weight: .medium))
                                }
                                Text(verbatim: linkHost)
                                    .font(.caption)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            .foregroundStyle(.secondary)
                        }
                    }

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
                    .disabled(!canKeep)
                }
                .padding(20)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: onCancel) {
                        Image(systemName: "xmark")
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityLabel(Text("Cancel"))
                }
            }
        }
        .onAppear {
            SeedCategoryService.seedIfNeeded(context: modelContext)
            applyInitialCategory()
            loadSharedContent()
        }
    }

    private var linkHost: String {
        let link = urlString.isEmpty ? mapUrlString : urlString
        return URL(string: link)?.host() ?? link
    }

    private func applyInitialCategory() {
        if selectedCategoryId == nil {
            selectedCategoryId = selectableCategories.first?.id
        }
    }

    private func loadSharedContent() {
        guard !didLoadContent else { return }
        didLoadContent = true

        for item in inputItems {
            if title.isEmpty, let text = item.attributedContentText?.string, !text.isEmpty {
                applySharedText(text)
            }

            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    provider.loadItem(forTypeIdentifier: UTType.url.identifier) { data, _ in
                        if let url = data as? URL {
                            DispatchQueue.main.async { applySharedURL(url) }
                        }
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) { data, _ in
                        if let text = data as? String {
                            DispatchQueue.main.async { applySharedText(text) }
                        }
                    }
                }
            }
        }
    }

    private func applySharedURL(_ url: URL) {
        if URLValidationService.isGoogleMapsLink(url.absoluteString) {
            mapUrlString = url.absoluteString
        } else {
            urlString = url.absoluteString
        }
        fetchTitleIfNeeded(from: url)
    }

    private func applySharedText(_ text: String) {
        if let url = LinkPreviewService.firstURL(in: text) {
            let stripped = text
                .replacingOccurrences(of: url.absoluteString, with: "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if title.isEmpty {
                title = stripped
            }
            applySharedURL(url)
        } else if title.isEmpty {
            title = text.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private func fetchTitleIfNeeded(from url: URL) {
        guard title.isEmpty, !isFetchingTitle else { return }
        isFetchingTitle = true
        Task { @MainActor in
            let fetched = await LinkPreviewService.fetchTitle(for: url)
            if title.isEmpty, let fetched {
                title = fetched
            }
            isFetchingTitle = false
        }
    }

    private func keep() {
        guard let selectedCategoryId else { return }

        let item = WantItem(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            reason: reason.trimmingCharacters(in: .whitespacesAndNewlines),
            categoryId: selectedCategoryId,
            feeling: timing.rawValue,
            urlString: urlString,
            mapUrlString: mapUrlString
        )
        modelContext.insert(item)
        try? modelContext.save()
        onComplete()
    }
}
