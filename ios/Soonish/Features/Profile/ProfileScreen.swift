import SwiftUI
import SoonishCore
import SoonishUI

/// プロフィール(= Settings)。アカウント / いつものAI / データを取り込む /
/// AIからの更新 / 通知 / データ管理 ほか(設計書 §3.2)。
///
/// M0 は行の骨格のみ。遷移先は各マイルストーンで実装する。
struct ProfileScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var showingAIPicker = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("アカウント", subtitle: "プロフィール情報やメールアドレスを管理", icon: "person")
                    Button { showingAIPicker = true } label: {
                        row("いつものAI", subtitle: "接続しているAIの確認と追加", icon: "sparkle.magnifyingglass")
                    }
                    .buttonStyle(.plain)
                }

                Section("データを取り込む") {
                    NavigationLink {
                        ImportScreen()
                    } label: {
                        row(
                            "ファイルから取り込む",
                            subtitle: "Instagram・Google・X・その他ファイル",
                            icon: "square.and.arrow.down",
                            showsChevron: false
                        )
                    }
                    row("自動同期", subtitle: "Soonish Plus・近日対応", icon: "lock", isLocked: true)
                }

                Section {
                    // 「なぜ端末で処理されないのか」を設定の奥に隠さない
                    row(
                        "この端末で整理する",
                        subtitle: OnDeviceEnricher.unavailableReason ?? "保存したものをこの端末の中だけで整理しています",
                        icon: OnDeviceEnricher.isAvailable ? "iphone" : "iphone.slash",
                        showsChevron: false
                    )
                    row("保存の設定", subtitle: "保存の動作やデフォルト設定を管理", icon: "tray.and.arrow.down")
                    NavigationLink {
                        PendingWritesScreen()
                    } label: {
                        row(
                            "AIからの更新",
                            subtitle: "AIからの変更を承認・却下する",
                            icon: "bell.badge",
                            showsChevron: false
                        )
                    }
                }

                Section {
                    row("通知", subtitle: "プッシュ通知やメール通知の設定", icon: "bell")
                    row("データ管理", subtitle: "取り込んだデータの確認・削除", icon: "externaldrive")
                    row("ヘルプ", subtitle: "使い方ガイドやよくある質問", icon: "questionmark.circle")
                    row("プライバシー", subtitle: "データの取り扱いやプライバシー設定", icon: "checkmark.shield")
                    row("利用規約", subtitle: "利用規約とポリシーの確認", icon: "doc.text")
                }
            }
            .scrollContentBackground(.hidden)
            .background(SoonishColor.background)
            .navigationTitle("プロフィール")
            .sheet(isPresented: $showingAIPicker) { AIPickerSheet() }
        }
    }

    /// NavigationLink に包む行では `showsChevron: false` にする。
    /// リンク側が自前で山括弧を描くため、両方出すと二重になる
    private func row(
        _ title: String,
        subtitle: String,
        icon: String,
        isLocked: Bool = false,
        showsChevron: Bool = true
    ) -> some View {
        HStack(spacing: SoonishSpacing.md) {
            Image(systemName: icon)
                .font(.body)
                .foregroundStyle(SoonishColor.accent)
                .frame(width: 28, height: 28)
                .background(SoonishColor.sageSoft, in: .circle)
                // 行のアイコンは装飾。読み上げると題名の前に雑音が入る
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                Text(subtitle)
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
            }

            Spacer(minLength: 0)

            if isLocked {
                Image(systemName: "lock")
                    .font(.caption)
                    .foregroundStyle(SoonishColor.textTertiary)
            } else if showsChevron {
                Image(systemName: "chevron.right")
                    .font(.caption)
                    .foregroundStyle(SoonishColor.textTertiary)
            }
        }
        .padding(.vertical, SoonishSpacing.xs)
        .accessibilityElement(children: .combine)
        // ロックの理由は目では錠前アイコンで伝わるが、読み上げには言葉が要る
        .accessibilityHint(isLocked ? "Soonish Plus で使えるようになります" : "")
    }
}

#Preview {
    ProfileScreen()
}
