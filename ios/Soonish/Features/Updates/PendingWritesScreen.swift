import SwiftUI
import SoonishCore
import SoonishUI

/**
 「AIからの更新」(設計書 §12)。

 AI からの変更は既定で確認制。ここで承認して初めて反映される。
 「AI が勝手に変えた」が起きないようにするための、product 上の要。
 */
struct PendingWritesScreen: View {
    @Environment(SoonishEnvironment.self) private var environment

    @State private var pending: [PendingWrite] = []
    @State private var isLoading = true
    @State private var errorMessage: String?

    var body: some View {
        Group {
            if isLoading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let errorMessage {
                ScreenPlaceholder(title: "確認できませんでした", message: errorMessage)
            } else if pending.isEmpty {
                ScreenPlaceholder(
                    title: "承認待ちはありません",
                    message: "AI が保存や状態の変更を提案すると、ここに並びます。\n承認するまで反映されません。"
                )
            } else {
                List {
                    ForEach(pending) { write in
                        row(write)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        }
        .background(SoonishColor.background)
        .navigationTitle("AIからの更新")
        .task { await load() }
        .refreshable { await load() }
    }

    private func row(_ write: PendingWrite) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.md) {
            Text(write.summary)
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Text(write.createdAt.formatted(date: .abbreviated, time: .shortened))
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)

            HStack(spacing: SoonishSpacing.sm) {
                Button("承認") { Task { await resolve(write, approve: true) } }
                    .buttonStyle(.glassProminent)
                    .tint(SoonishColor.accent)
                Button("却下") { Task { await resolve(write, approve: false) } }
                    .buttonStyle(.glass)
                    .tint(SoonishColor.textTertiary)
            }
        }
        .padding(.vertical, SoonishSpacing.sm)
        .listRowBackground(SoonishColor.background)
    }

    private func load() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            pending = try await environment.api.pendingWrites()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func resolve(_ write: PendingWrite, approve: Bool) async {
        do {
            try await environment.api.resolvePendingWrite(id: write.id, approve: approve)
            pending.removeAll { $0.id == write.id }
            // 承認した内容をローカルにも反映させる
            if approve { _ = try? await environment.sync.sync() }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
