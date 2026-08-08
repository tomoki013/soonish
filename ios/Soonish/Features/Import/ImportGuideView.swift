import SwiftUI
import SoonishUI

/// エクスポート手順の案内(設計書 §9.1)。トップには置かず、提供元を選んでから出す。
struct ImportGuideView: View {
    let guide: ImportProviderGuide
    let onPickFile: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
                VStack(alignment: .leading, spacing: SoonishSpacing.xs) {
                    Text("\(guide.title) から取り込みます")
                        .font(SoonishFont.screenTitle)
                        .foregroundStyle(SoonishColor.textPrimary)
                    if let waitNote = guide.waitNote {
                        Text(waitNote)
                            .font(SoonishFont.caption)
                            .foregroundStyle(SoonishColor.textSecondary)
                    }
                }

                VStack(alignment: .leading, spacing: SoonishSpacing.md) {
                    ForEach(Array(guide.steps.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .top, spacing: SoonishSpacing.md) {
                            Text("\(index + 1)")
                                .font(SoonishFont.caption)
                                .foregroundStyle(SoonishColor.accentDeep)
                                .frame(width: 24, height: 24)
                                .background(SoonishColor.sageSoft, in: .circle)
                                // 順序は VoiceOver の読み上げ順で伝わる。番号は装飾
                                .accessibilityHidden(true)
                            // ** で囲んだ強調をそのまま活かす
                            Text(.init(step))
                                .font(SoonishFont.body)
                                .foregroundStyle(SoonishColor.textPrimary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .soonishCard()

                Button("ファイルを選ぶ", systemImage: "folder") { onPickFile() }
                    .buttonStyle(.glassProminent)
                    .tint(SoonishColor.accent)
                    .frame(maxWidth: .infinity)

                Text("取り込む前に件数を確認できます。ここで押しても、まだ保存物は増えません。")
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textTertiary)
                    .frame(maxWidth: .infinity, alignment: .center)
            }
            .padding(SoonishSpacing.screenMargin)
        }
        .background(SoonishColor.background)
        .navigationTitle(guide.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

#Preview {
    NavigationStack {
        ImportGuideView(guide: .instagram) {}
    }
}
