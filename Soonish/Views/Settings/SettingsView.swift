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
                    ShelfEditView()
                } label: {
                    Text("Edit shelves")
                }
            } header: {
                Text("Shelves")
            }

            Section {
                Button {
                    isExportConfirmPresented = true
                } label: {
                    Text("Export backup")
                }
                Button {
                    isImportConfirmPresented = true
                } label: {
                    Text("Import backup")
                }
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
                Link(destination: URL(string: "https://example.com/soonish/privacy")!) {
                    Text("Privacy Policy")
                }
                Link(destination: URL(string: "mailto:gaomuyouxi81@gmail.com")!) {
                    Text("Contact")
                }
                HStack {
                    Text("Version")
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
