import SwiftUI
import SoonishCore

@main
struct SoonishApp: App {
    @State private var environment: SoonishEnvironment?
    @State private var startupError: String?

    var body: some Scene {
        WindowGroup {
            if let environment {
                RootView()
                    .environment(environment)
                    .modelContainer(environment.container)
                    .task {
                        // 起動時に一度同期。共有拡張が溜めた保存もここで送られる
                        _ = try? await environment.sync.sync()
                    }
            } else if let startupError {
                StartupFailureView(message: startupError)
            } else {
                ProgressView()
                    .task { start() }
            }
        }
    }

    private func start() {
        do {
            environment = try SoonishEnvironment.live()
        } catch {
            // App Group / SwiftData の設定ミスは黙って進めない
            startupError = error.localizedDescription
        }
    }
}

/// 起動に失敗したときだけ出る。原因が分からないまま空の画面を見せない
private struct StartupFailureView: View {
    let message: String

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "exclamationmark.triangle")
                .font(.largeTitle)
            Text("Soonish を起動できませんでした")
                .font(.headline)
            Text(message)
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .padding(32)
    }
}
