import SwiftUI
import UniformTypeIdentifiers
import SoonishCore
import SoonishUI

/**
 「ファイルから取り込む」(設計書 §9.1)。

 提供元は選ばせるが、それは**手順の案内を出すため**であって、
 判定のためではない。実際の形式はサーバーが中身を見て決める。
 だから選択を間違えても取り込みは成功する。
 */
struct ImportScreen: View {
    @Environment(SoonishEnvironment.self) private var environment

    @State private var model = ImportModel()
    @State private var selectedProvider: ImportProviderGuide = .instagram
    @State private var isPickingFile = false

    var body: some View {
        List {
            Section {
                ForEach(ImportProviderGuide.allCases) { guide in
                    NavigationLink {
                        ImportGuideView(guide: guide) {
                            selectedProvider = guide
                            isPickingFile = true
                        }
                    } label: {
                        HStack(spacing: SoonishSpacing.md) {
                            Image(systemName: guide.icon)
                                .foregroundStyle(SoonishColor.accent)
                                .frame(width: 28, height: 28)
                                .background(SoonishColor.sageSoft, in: .circle)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(guide.title)
                                    .font(SoonishFont.cardTitle)
                                    .foregroundStyle(SoonishColor.textPrimary)
                                Text(guide.subtitle)
                                    .font(SoonishFont.caption)
                                    .foregroundStyle(SoonishColor.textSecondary)
                            }
                        }
                        .padding(.vertical, SoonishSpacing.xs)
                    }
                }
            } header: {
                Text("どこから取り込みますか")
            } footer: {
                Text("エクスポートした ZIP をそのまま入れられます。解凍は不要です。")
            }

            if !model.jobs.isEmpty {
                Section("取り込みの履歴") {
                    ForEach(model.jobs) { job in
                        ImportHistoryRow(job: job)
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(SoonishColor.background)
        .navigationTitle("ファイルから取り込む")
        .task { await model.loadHistory(api: environment.api) }
        .refreshable { await model.loadHistory(api: environment.api) }
        .fileImporter(
            isPresented: $isPickingFile,
            allowedContentTypes: [.zip, .json, .commaSeparatedText, .plainText, .data]
        ) { result in
            guard case let .success(url) = result else { return }
            Task { await model.upload(url, provider: selectedProvider.id, api: environment.api) }
        }
        .sheet(item: $model.activeJob) { job in
            ImportPreviewSheet(job: job, model: model)
        }
        .alert("取り込めませんでした", isPresented: $model.hasError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.errorMessage ?? "")
        }
    }
}

/// 履歴の 1 行。件数だけでなく「何が起きたか」が分かる文言にする
private struct ImportHistoryRow: View {
    let job: ImportJob

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(ImportProviderGuide.label(for: job.provider))
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Text(summary)
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)
            Text(job.createdAt.formatted(date: .abbreviated, time: .shortened))
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textTertiary)
        }
        .padding(.vertical, SoonishSpacing.xs)
        .listRowBackground(SoonishColor.background)
        .accessibilityElement(children: .combine)
    }

    private var summary: String {
        switch job.status {
        case .done:
            let skipped = job.skippedCount > 0 ? "・重複 \(job.skippedCount) 件" : ""
            return "\(job.importedCount) 件を取り込みました\(skipped)"
        case .failed:
            return job.error?.message ?? "失敗しました"
        case .previewReady:
            return "確認待ち"
        case .uploaded, .parsing:
            return "読み込んでいます…"
        case .importing:
            return "取り込んでいます…"
        }
    }
}

#Preview {
    NavigationStack { ImportScreen() }
}
