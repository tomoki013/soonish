import SwiftUI
import SwiftData
import UniformTypeIdentifiers

struct BackupDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.json]

    var data: Data

    init(data: Data) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

struct SettingsView: View {
    @Environment(\.modelContext) private var modelContext
    @AppStorage("appearanceMode") private var appearanceMode = AppearanceMode.system.rawValue

    @State private var isExportConfirmPresented = false
    @State private var isImportConfirmPresented = false
    @State private var isExporterPresented = false
    @State private var isImporterPresented = false
    @State private var exportDocument: BackupDocument?
    @State private var importFailed = false

    private var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
    }

    var body: some View {
        List {
            Section {
                NavigationLink {
                    HowToUseView()
                } label: {
                    settingsRow("How to use", icon: "questionmark.circle", tint: .cyan)
                }
            }

            Section {
                NavigationLink {
                    ShelfEditView()
                } label: {
                    settingsRow("Edit shelves", icon: "slider.horizontal.3", tint: .indigo)
                }
            } header: {
                Text("Shelves")
            }

            Section {
                Picker(selection: $appearanceMode) {
                    ForEach(AppearanceMode.allCases) { mode in
                        Label {
                            Text(mode.label)
                        } icon: {
                            Image(systemName: mode.icon)
                        }
                        .tag(mode.rawValue)
                    }
                } label: {
                    settingsRow("Appearance", icon: "circle.lefthalf.filled", tint: .purple)
                }

                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                } label: {
                    HStack {
                        settingsRow("Language", icon: "globe", tint: .teal)
                        Spacer()
                        Image(systemName: "arrow.up.forward")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                }
                .foregroundStyle(Color.primary)
            } header: {
                Text("Appearance")
            }

            Section {
                Button {
                    isExportConfirmPresented = true
                } label: {
                    settingsRow("Export backup", icon: "square.and.arrow.up", tint: .blue)
                }
                .foregroundStyle(Color.primary)
                Button {
                    isImportConfirmPresented = true
                } label: {
                    settingsRow("Import backup", icon: "square.and.arrow.down", tint: .green)
                }
                .foregroundStyle(Color.primary)
            } header: {
                Text("Data")
            }

            Section {
                Text("Your wants are stored on this device.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            } header: {
                Text("Privacy")
            }

            Section {
                NavigationLink {
                    LegalDocumentView(
                        title: "Privacy Policy",
                        body_: "privacy.body",
                        webURL: URL(string: "https://soonish.tmkch.io/privacy")!
                    )
                } label: {
                    settingsRow("Privacy Policy", icon: "hand.raised", tint: .orange)
                }
                NavigationLink {
                    LegalDocumentView(
                        title: "Terms of Service",
                        body_: "terms.body",
                        webURL: URL(string: "https://soonish.tmkch.io/terms")!
                    )
                } label: {
                    settingsRow("Terms of Service", icon: "doc.text", tint: .gray)
                }
                Link(destination: URL(string: "mailto:gaomuyouxi81@gmail.com")!) {
                    settingsRow("Contact", icon: "envelope", tint: .pink)
                }
                .foregroundStyle(Color.primary)
                HStack {
                    settingsRow("Version", icon: "sparkles", tint: .yellow)
                    Spacer()
                    Text(verbatim: appVersion)
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text("About")
            }
        }
        .navigationTitle(Text("Settings"))
        .navigationBarTitleDisplayMode(.inline)
        .alert("Export a backup?", isPresented: $isExportConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Export", action: prepareExport)
        } message: {
            Text("Your saved content will be exported as a file. Useful for safekeeping or moving to a new device.")
        }
        .alert("Import a backup?", isPresented: $isImportConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Import") {
                isImporterPresented = true
            }
        } message: {
            Text("Imported content will be added to your current shelves.")
        }
        .alert("Could not read this backup.", isPresented: $importFailed) {
            Button("Close", role: .cancel) {}
        }
        .fileExporter(
            isPresented: $isExporterPresented,
            document: exportDocument,
            contentType: .json,
            defaultFilename: BackupService.suggestedFileName
        ) { _ in
            exportDocument = nil
        }
        .fileImporter(
            isPresented: $isImporterPresented,
            allowedContentTypes: [.json]
        ) { result in
            handleImport(result)
        }
    }

    /// iOS-Settings-style row: small tinted icon square + label.
    private func settingsRow(_ title: LocalizedStringKey, icon: String, tint: Color) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(tint))

            Text(title)
        }
    }

    private func prepareExport() {
        guard let data = try? BackupService.exportData(context: modelContext) else {
            return
        }
        exportDocument = BackupDocument(data: data)
        isExporterPresented = true
    }

    private func handleImport(_ result: Result<URL, Error>) {
        guard case .success(let url) = result else { return }

        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed {
                url.stopAccessingSecurityScopedResource()
            }
        }

        do {
            let data = try Data(contentsOf: url)
            try BackupService.importData(data, context: modelContext)
        } catch {
            importFailed = true
        }
    }
}
