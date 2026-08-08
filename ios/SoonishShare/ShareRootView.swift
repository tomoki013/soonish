import SwiftUI
import SoonishCore
import SoonishUI

/**
 共有シートの中身。モックの「共有」画面に対応。

 **保存はこの画面が出た時点で成立している。** ここでの入力はすべて任意で、
 何も触らず閉じても保存は残る(Brief の「必須文字入力ゼロ」)。

 だから画面の主役は「保存できたこと」で、メモも intent も脇役として置く。
 下に大きな「保存」ボタンを置くと、押さないと保存されないように見えてしまう。
 */
struct ShareRootView: View {
    let model: ShareModel
    let onFinish: (String, Intent?) -> Void
    let onCancel: () -> Void

    @State private var note = ""
    @State private var selectedIntent: Intent?
    @FocusState private var noteFocused: Bool

    private var payload: SharePayload { model.payload }

    var body: some View {
        VStack(spacing: 0) {
            header

            ScrollView {
                VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
                    savedBanner
                    preview
                    if !isFailed {
                        noteField
                        intentField
                    }
                }
                .padding(SoonishSpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(SoonishColor.background)
    }

    private var isFailed: Bool {
        if case .failed = model.state { return true }
        return false
    }

    // MARK: - 上部

    private var header: some View {
        HStack {
            DismissButton("キャンセル", action: onCancel)
            Spacer()
            Text("Soonish")
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Spacer()
            if isFailed {
                // 保存できていないのに「決定」を出さない
                Color.clear.frame(width: 24, height: 24)
            } else {
                ConfirmButton("閉じる") { onFinish(note, selectedIntent) }
            }
        }
        .padding(.horizontal, SoonishSpacing.lg)
        .padding(.vertical, SoonishSpacing.md)
        .background(SoonishColor.surface)
    }

    /// 「もう保存されている」ことを最初に伝える。ここが体験の芯(§3.4)
    @ViewBuilder
    private var savedBanner: some View {
        switch model.state {
        case .saving:
            Label("保存しています…", systemImage: "ellipsis.circle")
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textSecondary)
        case .saved:
            Label("保存しました", systemImage: "checkmark.circle.fill")
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.accentDeep)
        case let .failed(message):
            VStack(alignment: .leading, spacing: SoonishSpacing.xs) {
                Label("保存できませんでした", systemImage: "exclamationmark.triangle")
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                Text(message)
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
                    .textSelection(.enabled)
            }
        }
    }

    /// 何を保存したかを見せる。取得済みの情報だけで描く(通信しない)
    private var preview: some View {
        HStack(alignment: .top, spacing: SoonishSpacing.md) {
            RoundedRectangle(cornerRadius: SoonishRadius.card - 4)
                .fill(SoonishColor.sageSoft)
                .frame(width: 44, height: 44)
                .overlay { Image(systemName: "leaf").foregroundStyle(SoonishColor.accent) }

            VStack(alignment: .leading, spacing: 2) {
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
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .soonishCard(padding: SoonishSpacing.md)
    }

    // MARK: - 任意入力

    private var noteField: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("メモ(任意)")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)

            TextField("あとで相談しやすくなります", text: $note, axis: .vertical)
                .font(SoonishFont.body)
                .lineLimit(1...3)
                .focused($noteFocused)
                .padding(SoonishSpacing.md)
                .background(SoonishColor.surfaceMuted, in: .rect(cornerRadius: SoonishRadius.card))
        }
    }

    private var intentField: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("あとで何に使う?(任意)")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)

            // 折り返す。横に並べきれない端末で見切れないように
            FlowLayout(spacing: SoonishSpacing.sm) {
                ForEach(payload.inferredType.intentCandidates, id: \.self) { intent in
                    Button {
                        selectedIntent = (selectedIntent == intent) ? nil : intent
                    } label: {
                        IntentChip(intent.label, isSelected: selectedIntent == intent)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selectedIntent == intent ? [.isSelected] : [])
                }
            }
        }
    }
}

/// チップを折り返して並べる。`HStack` だと端末幅を超えたときに見切れる
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x + size.width > width, x > 0 {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: width, height: y + rowHeight)
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX, x > bounds.minX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

#Preview {
    ShareRootView(model: ShareModel(), onFinish: { _, _ in }, onCancel: {})
}
