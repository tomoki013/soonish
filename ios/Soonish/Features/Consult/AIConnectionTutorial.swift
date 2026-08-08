import SwiftUI
import SoonishCore
import SoonishUI

/**
 接続チュートリアル(設計書 §3.6)。

 MCP コネクタの登録は各 AI サービス側の UI でしかできず、Soonish から自動化できない。
 だから「手順を見せて、貼るものをコピーさせる」以上のことはしない。
 手順の文言はサーバー(feature flag)から来るので、各社の UI が変わっても
 アプリを更新せずに直せる。
 */
struct AIConnectionTutorial: View {
    @Environment(SoonishEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss

    let service: AIServiceStatus
    let mcpUrl: String

    @State private var issuedToken: String?
    @State private var issueError: String?
    @State private var copied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: SoonishSpacing.xl) {
                    header
                    steps
                    copyTarget
                    // コピーだけだと iPhone の中に留まる。登録はパソコンでするので、
                    // AirDrop やメモアプリに送る道を用意する
                    if service.method == .connectorUrl {
                        ShareLink(item: mcpUrl) {
                            Label("URL をパソコンに送る", systemImage: "square.and.arrow.up")
                                .font(SoonishFont.cardTitle)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, SoonishSpacing.md)
                        }
                        .buttonStyle(.glass)
                        .tint(SoonishColor.accent)
                    }
                }
                .padding(SoonishSpacing.screenMargin)
            }
            .background(SoonishColor.background)
            .navigationTitle("\(service.displayName) と接続")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    DismissButton { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    ConfirmButton("接続できた") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
            .task {
                if service.method == .personalAccessToken { await issueToken() }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("\(service.displayName) から Soonish の保存物を読めるようにします")
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Text("この作業は最初の 1 回だけです。接続後は「相談する」を押すだけで使えます。")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)

            // ここを最初に言わないと、iPhone の中で設定画面を探し続けることになる
            if service.method == .connectorUrl {
                Label(
                    "登録はパソコンのブラウザで行います。この iPhone のアプリからは追加できません。",
                    systemImage: "desktopcomputer"
                )
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.accentDeep)
                .padding(SoonishSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(SoonishColor.sageSoft, in: .rect(cornerRadius: SoonishRadius.card))
            }
        }
    }

    private var steps: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.md) {
            ForEach(Array(service.steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .top, spacing: SoonishSpacing.md) {
                    Text("\(index + 1)")
                        .font(SoonishFont.chip)
                        .foregroundStyle(SoonishColor.accentDeep)
                        .frame(width: 24, height: 24)
                        .background(SoonishColor.sage, in: .circle)
                    Text(.init(step))
                        .font(SoonishFont.body)
                        .foregroundStyle(SoonishColor.textPrimary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(SoonishSpacing.lg)
        .background(SoonishColor.surface, in: .rect(cornerRadius: SoonishRadius.card))
    }

    @ViewBuilder
    private var copyTarget: some View {
        switch service.method {
        case .connectorUrl:
            copyBox(title: "コネクタの URL", value: mcpUrl)
        case .personalAccessToken:
            if let issuedToken {
                copyBox(title: "アクセストークン", value: issuedToken, isSecret: true)
                copyBox(title: "コネクタの URL", value: mcpUrl)
            } else if let issueError {
                Text(issueError)
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
            } else {
                ProgressView()
            }
        case .unsupported:
            EmptyView()
        }
    }

    private func copyBox(title: String, value: String, isSecret: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text(title)
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)

            Text(value)
                .font(.system(.footnote, design: .monospaced))
                .foregroundStyle(SoonishColor.textSecondary)
                .lineLimit(isSecret ? 2 : 3)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(SoonishSpacing.md)
                .background(SoonishColor.surfaceMuted, in: .rect(cornerRadius: SoonishRadius.card))

            Button {
                UIPasteboard.general.string = value
                copied = true
            } label: {
                Label(copied ? "コピーしました" : "コピー", systemImage: copied ? "checkmark" : "doc.on.doc")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, SoonishSpacing.sm)
            }
            .buttonStyle(.glass)
            .tint(SoonishColor.accent)

            if isSecret {
                Text("この画面を離れると再表示できません")
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
            }
        }
    }

    private func issueToken() async {
        do {
            let issued = try await environment.api.issuePersonalAccessToken(
                label: service.service,
                scopes: ["soonish:read"]
            )
            issuedToken = issued.token
        } catch {
            issueError = "トークンを発行できませんでした: \(error.localizedDescription)"
        }
    }
}
