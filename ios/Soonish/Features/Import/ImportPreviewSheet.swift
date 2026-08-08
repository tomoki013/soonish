import SwiftUI
import SoonishCore
import SoonishUI

/**
 プレビュー(設計書 §9.1)。

 「243件見つかりました / 重複21 / [222件を取り込む]」。
 既定は全件で、どれを入れるかを 1 件ずつ選ばせない。
 */
struct ImportPreviewSheet: View {
    @Environment(SoonishEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss

    let job: ImportJob
    let model: ImportModel

    @State private var isCommitting = false

    private var preview: ImportJob.Preview? { job.preview }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
                    if let preview {
                        headline(preview)
                        if !preview.samples.isEmpty { samples(preview) }
                        if preview.truncated { truncationNote }
                    } else {
                        Text("読み込める内容が見つかりませんでした。")
                            .font(SoonishFont.body)
                            .foregroundStyle(SoonishColor.textSecondary)
                    }
                }
                .padding(SoonishSpacing.screenMargin)
            }
            .background(SoonishColor.background)
            .navigationTitle("取り込みの確認")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    DismissButton("やめる") {
                        model.cancel()
                        dismiss()
                    }
                }
            }
            .safeAreaInset(edge: .bottom) { commitBar }
        }
    }

    private func headline(_ preview: ImportJob.Preview) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("\(preview.total) 件見つかりました")
                .font(SoonishFont.screenTitle)
                .foregroundStyle(SoonishColor.textPrimary)

            Text(ImportProviderGuide.label(for: preview.detectedProvider) + " のデータとして読み込みました")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)

            if preview.duplicates > 0 {
                Text("うち \(preview.duplicates) 件は保存済みなので、重ねて増やしません。")
                    .font(SoonishFont.body)
                    .foregroundStyle(SoonishColor.textSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .soonishCard()
    }

    private func samples(_ preview: ImportJob.Preview) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("こんなものが入っています")
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)

            ForEach(Array(preview.samples.enumerated()), id: \.offset) { _, sample in
                Text(sample.title ?? sample.url ?? "(タイトルなし)")
                    .font(SoonishFont.body)
                    .foregroundStyle(SoonishColor.textSecondary)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .soonishCard()
    }

    private var truncationNote: some View {
        Text("件数が多いため、先頭から一定数だけを取り込みます。残りはもう一度ファイルを選ぶと続きから取り込めます。")
            .font(SoonishFont.caption)
            .foregroundStyle(SoonishColor.textTertiary)
    }

    private var commitBar: some View {
        VStack(spacing: SoonishSpacing.xs) {
            Button {
                isCommitting = true
                Task {
                    await model.commit(api: environment.api)
                    isCommitting = false
                    dismiss()
                }
            } label: {
                if isCommitting {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    Text("\(preview?.importable ?? 0) 件を取り込む").frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(.glassProminent)
            .tint(SoonishColor.accent)
            .disabled(isCommitting || (preview?.importable ?? 0) == 0)

            if isCommitting {
                Text("取り込んでいます。画面を閉じても続きます。")
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textTertiary)
            }
        }
        .padding(SoonishSpacing.screenMargin)
    }
}
