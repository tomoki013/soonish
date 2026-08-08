import SwiftUI
import SoonishCore
import SoonishUI

/**
 保存物の詳細(設計書 §3.2, §11)。

 AI 推定値(`aiInferred`)は要約だけを控えめに出す。
 内部メタデータを全部見せる必要はなく、**ユーザーが書いたことと
 AI が推定したことの区別が伝わる**ことの方が重要(Brief §5)。
 */
struct ItemDetailScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @Environment(\.dismiss) private var dismiss

    let item: StoredItem

    @State private var detail: RemoteItemDetail?
    @State private var note: String = ""
    @State private var isEditingNote = false
    @State private var showingAIPicker = false
    @State private var showingCollectionPicker = false

    private var vocabulary: StatusVocabulary { item.type.statusVocabulary }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: SoonishSpacing.lg) {
                // ナビゲーションバーの真下に見出しが張り付くのを避ける
                Spacer(minLength: SoonishSpacing.xs)
                hero
                titleBlock
                statusControls
                noteBlock
                if let summary = detail?.aiInferred?.summary, !summary.isEmpty {
                    aiSummary(summary)
                }
                metadata
                ConsultButton("これについて相談") { showingAIPicker = true }
            }
            .padding(SoonishSpacing.screenMargin)
        }
        .background(SoonishColor.background)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("コレクションに入れる", systemImage: "folder.badge.plus") {
                        showingCollectionPicker = true
                    }
                    Button(item.isArchived ? "アーカイブから戻す" : "アーカイブ") {
                        Task { await patch(PatchRequest(archived: !item.isArchived)) }
                    }
                    if let url = item.canonicalUrl.flatMap(URL.init(string:)) {
                        Link("元のページを開く", destination: url)
                    }
                    Button("削除", role: .destructive) {
                        Task {
                            try? await environment.items.delete(id: item.id)
                            dismiss()
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                }
                .accessibilityLabel("その他の操作")
            }
        }
        .sheet(isPresented: $showingAIPicker) { AIPickerSheet() }
        .sheet(isPresented: $showingCollectionPicker) {
            CollectionPickerSheet(itemId: item.id)
        }
        .task {
            note = item.note ?? ""
            detail = try? await environment.api.itemDetail(id: item.id)
        }
    }

    @ViewBuilder
    private var hero: some View {
        if let image = item.displayImage, let url = URL(string: image) {
            // 画像は overlay に置く。直に置くと横幅が画像の実寸に引きずられる
            Color.clear
                .frame(maxWidth: .infinity)
                .frame(height: 220)
                .overlay {
                    AsyncImage(url: url) { phase in
                        if case let .success(image) = phase {
                            image.resizable().scaledToFill()
                        } else {
                            SoonishColor.surfaceMuted
                        }
                    }
                }
                .clipped()
                .clipShape(.rect(cornerRadius: SoonishRadius.card))
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text(item.title)
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)

            HStack(spacing: SoonishSpacing.xs) {
                if let intent = item.intent {
                    IntentChip(intent.label)
                }
                if let statusLabel = item.type.statusLabel(for: item.status) {
                    IntentChip(statusLabel, isSelected: true)
                }
                if item.isArchived {
                    IntentChip("アーカイブ済み")
                }
            }

            if let host = item.canonicalUrl.flatMap({ URL(string: $0)?.host() }) {
                Text(host)
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
            }
        }
    }

    /// 状態変更は 1 タップ。日付はユーザーに入力させない
    private var statusControls: some View {
        HStack(spacing: SoonishSpacing.sm) {
            statusButton(vocabulary.markPlanned, target: .planned)
            statusButton(vocabulary.markDone, target: .done)
        }
    }

    /// 選んでいない側も読める色にする。`textTertiary` だと文字が薄すぎて
    /// 押せるように見えない(実機で指摘された)
    @ViewBuilder
    private func statusButton(_ label: String, target: ItemStatus) -> some View {
        let isActive = item.status == target
        let action: @MainActor () -> Void = {
            Task { await patch(PatchRequest(status: isActive ? .saved : target)) }
        }

        if isActive {
            Button(action: action) { statusLabel(label) }
                .buttonStyle(.glassProminent)
                .tint(SoonishColor.accent)
        } else {
            Button(action: action) { statusLabel(label) }
                .buttonStyle(.glass)
                .tint(SoonishColor.accentDeep)
        }
    }

    private func statusLabel(_ label: String) -> some View {
        Text(label)
            .font(SoonishFont.cardTitle)
            .frame(maxWidth: .infinity)
            .padding(.vertical, SoonishSpacing.md)
    }

    private var noteBlock: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            Text("メモ")
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)

            TextField("あとで相談しやすくなります", text: $note, axis: .vertical)
                .font(SoonishFont.body)
                .lineLimit(2...6)
                .padding(SoonishSpacing.md)
                .background(SoonishColor.surfaceMuted, in: .rect(cornerRadius: SoonishRadius.card))
                .onChange(of: note) { _, _ in isEditingNote = true }

            if isEditingNote {
                Button("メモを保存") {
                    Task {
                        await patch(PatchRequest(note: .some(note)))
                        isEditingNote = false
                    }
                }
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.accent)
            }
        }
    }

    /// AI が推定したものだと分かる形で出す。ユーザーの発言と混ぜない(§5)
    private func aiSummary(_ summary: String) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.xs) {
            Text("Soonish が読み取った内容")
                .font(SoonishFont.chip)
                .foregroundStyle(SoonishColor.textTertiary)
            Text(summary)
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(SoonishSpacing.md)
        .background(SoonishColor.sageSoft, in: .rect(cornerRadius: SoonishRadius.card))
    }

    private var metadata: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.xs) {
            Text("保存日 \(item.createdAt.formatted(date: .numeric, time: .omitted))")
            if let outcome = item.outcome {
                Text("感想: \(outcome.label)")
            }
        }
        .font(SoonishFont.caption)
        .foregroundStyle(SoonishColor.textTertiary)
    }

    private func patch(_ request: PatchRequest) async {
        _ = try? await environment.items.patch(id: item.id, request)
        // done にしたら感想を 1 タップで残せるようにする(§7.1)
        _ = try? await environment.sync.sync()
    }
}
