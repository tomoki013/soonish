import SwiftUI
import SoonishCore
import SoonishUI

/**
 「相談」を押したときに出る AI の選択肢(設計書 §3.6)。

 既定の 1 つを設定させるのではなく、その場で選ばせる。
 未接続のサービスを選んだときは、そのまま接続チュートリアルへ進む
 (設定画面の奥に置くと、必要になったときに見つけられないため)。
 */
struct AIPickerSheet: View {
    @Environment(SoonishEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss

    /// どの範囲で相談するか。ホームは everything、コレクション画面や検索結果は
    /// その範囲を指すハンドルを渡す(設計書 §10.3)
    var scope: ConsultScope = .everything

    @State private var overview: AISetupOverview?
    @State private var loadError: String?
    @State private var selectedForSetup: AIServiceStatus?

    var body: some View {
        NavigationStack {
            Group {
                if let overview {
                    list(overview)
                } else if let loadError {
                    ScreenPlaceholder(title: "接続状況を確認できません", message: loadError)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(SoonishColor.background)
            .navigationTitle("どのAIと相談する?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    DismissButton { dismiss() }
                }
            }
            .task { await load() }
            .sheet(item: $selectedForSetup) { service in
                if let overview {
                    AIConnectionTutorial(service: service, mcpUrl: overview.mcpUrl)
                }
            }
        }
    }

    private func list(_ overview: AISetupOverview) -> some View {
        ScrollView {
            VStack(spacing: SoonishSpacing.md) {
                ForEach(overview.services) { service in
                    Button {
                        handle(service)
                    } label: {
                        row(service)
                    }
                    .buttonStyle(.plain)
                    .disabled(service.state == .unsupported)
                }

                Text("相談するときは、保存したものを AI が検索できるようにしています。\nメモや意図もそのまま伝わります。")
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, SoonishSpacing.md)
            }
            .padding(SoonishSpacing.screenMargin)
        }
    }

    private func row(_ service: AIServiceStatus) -> some View {
        HStack(spacing: SoonishSpacing.md) {
            Image(systemName: service.symbolName)
                .font(.title3)
                .foregroundStyle(
                    service.state == .connected ? SoonishColor.accent : SoonishColor.textTertiary
                )
                .frame(width: 32)

            VStack(alignment: .leading, spacing: 2) {
                Text(service.displayName)
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                Text(subtitle(for: service))
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
                    .multilineTextAlignment(.leading)
            }

            Spacer(minLength: 0)

            if service.state != .unsupported {
                Image(systemName: "chevron.right")
                    .font(.caption)
                    .foregroundStyle(SoonishColor.textTertiary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .soonishCard()
        .opacity(service.state == .unsupported ? 0.55 : 1)
    }

    private func subtitle(for service: AIServiceStatus) -> String {
        switch service.state {
        case .connected: "接続済み"
        case .available: "接続する"
        case .unsupported: service.unsupportedReason ?? "対応待ち"
        }
    }

    private func handle(_ service: AIServiceStatus) {
        switch service.state {
        case .connected:
            Task { await launch(service) }
        case .available:
            // 初回はここでチュートリアル(接続が必要になった瞬間に案内する)
            selectedForSetup = service
        case .unsupported:
            break
        }
    }

    private func launch(_ service: AIServiceStatus) async {
        // 全件を送らず、スコープのハンドルだけ渡す(設計書 §10.3)
        let issued = try? await environment.api.issueScope(scope)
        let prompt = AILauncher.prompt(
            scopeToken: issued?.scopeToken,
            description: issued?.description
        )

        if AILauncher.launch(service: service.service, prompt: prompt) {
            dismiss()
        }
    }

    private func load() async {
        do {
            overview = try await environment.api.aiSetup()
        } catch let error as SoonishError {
            loadError = error.localizedDescription
        } catch {
            loadError = error.localizedDescription
        }
    }
}

#Preview {
    let environment = try! SoonishEnvironment.preview()
    return AIPickerSheet().environment(environment)
}
