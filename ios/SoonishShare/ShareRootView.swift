import SwiftUI
import SoonishCore
import SoonishUI

/**
 共有シートの中身。モックの「共有」画面に対応。

 **保存はこの画面が出た時点で成立している。** ここでの入力はすべて任意で、
 何も触らず閉じても保存は残る(Brief の「必須文字入力ゼロ」)。
 */
struct ShareRootView: View {
    let model: ShareModel
    let onFinish: (String, Intent?) -> Void
    let onCancel: () -> Void

    @State private var note = ""
    @State private var selectedIntent: Intent?

    private var payload: SharePayload { model.payload }

    var body: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
            header
            preview

            VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
                Text("メモを追加(任意)")
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                TextField("メモがあると、あとで相談しやすくなります", text: $note, axis: .vertical)
                    .font(SoonishFont.body)
                    .lineLimit(2...4)
                    .padding(SoonishSpacing.md)
                    .background(SoonishColor.surfaceMuted, in: .rect(cornerRadius: SoonishRadius.card))
            }

            VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
                Text("コンテキスト(任意)")
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                intentChips
            }

            Spacer(minLength: 0)

            Button {
                onFinish(note, selectedIntent)
            } label: {
                Label(saveButtonTitle, systemImage: "leaf")
                    .font(SoonishFont.cardTitle)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, SoonishSpacing.md)
            }
            .buttonStyle(.glassProminent)
            .tint(SoonishColor.accent)
            .disabled(isFailed)

            statusLine
        }
        .padding(SoonishSpacing.lg)
        .background(SoonishColor.background)
    }

    private var isFailed: Bool {
        if case .failed = model.state { return true }
        return false
    }

    private var saveButtonTitle: String {
        isFailed ? "保存できませんでした" : "Soonish に保存"
    }

    /// 保存の結果を正直に出す。失敗しているのに「保存しました」と言わない
    @ViewBuilder
    private var statusLine: some View {
        switch model.state {
        case .saving, .saved:
            Text("保存すると、あとで相談しやすくなります")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)
                .frame(maxWidth: .infinity, alignment: .center)
        case let .failed(message):
            Text("保存できませんでした: \(message)")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textPrimary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private var header: some View {
        HStack {
            DismissButton("キャンセル", action: onCancel)
            Spacer()
            if case .failed = model.state {
                // 保存できていないのに「保存」を出さない
                EmptyView()
            } else {
                ConfirmButton("保存") { onFinish(note, selectedIntent) }
            }
        }
    }

    /// 何を保存しようとしているかを見せる。取得済みの情報だけで描く(通信しない)
    private var preview: some View {
        HStack(alignment: .top, spacing: SoonishSpacing.md) {
            RoundedRectangle(cornerRadius: SoonishRadius.card - 4)
                .fill(SoonishColor.sageSoft)
                .frame(width: 56, height: 56)
                .overlay { Image(systemName: "leaf").foregroundStyle(SoonishColor.accent) }

            VStack(alignment: .leading, spacing: 4) {
                // 読み込みが終わるまでは内容が空。ここで待たないのが要
                Text(payload.displayTitle ?? "読み込んでいます…")
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(
                        payload.displayTitle == nil
                            ? SoonishColor.textSecondary : SoonishColor.textPrimary
                    )
                    .lineLimit(2)
                if let host = payload.url?.host() {
                    Text(host)
                        .font(SoonishFont.caption)
                        .foregroundStyle(SoonishColor.textSecondary)
                }
            }
            Spacer(minLength: 0)
        }
        .soonishCard(padding: SoonishSpacing.md)
    }

    private var intentChips: some View {
        // 種類に応じた候補を出す(設計書 §6)。選ばなくてよい
        HStack(spacing: SoonishSpacing.sm) {
            ForEach(payload.inferredType.intentCandidates, id: \.self) { intent in
                Button {
                    selectedIntent = (selectedIntent == intent) ? nil : intent
                } label: {
                    IntentChip(intent.label, isSelected: selectedIntent == intent)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

#Preview {
    ShareRootView(model: ShareModel(), onFinish: { _, _ in }, onCancel: {})
}
