import SwiftUI
import SwiftData
import SoonishCore
import SoonishUI

/// ホーム。「保存したものをもとに相談」/ 最近の保存 / おすすめの再発見(設計書 §3.2)。
struct HomeScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var showingProfile = false

    /// SwiftData を直接見るので、保存した瞬間に画面へ反映される
    @Query(
        filter: #Predicate<StoredItem> { $0.archivedAt == nil },
        sort: \StoredItem.createdAt,
        order: .reverse
    )
    private var items: [StoredItem]

    @State private var showingAIPicker = false

    private var recent: [StoredItem] { Array(items.prefix(6)) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: SoonishSpacing.xl) {
                    consultCard

                    section("最近の保存") {
                        if recent.isEmpty {
                            ScreenPlaceholder(
                                title: "まだ保存がありません",
                                message: "Safari や Instagram の共有シートから Soonish を選ぶと、ここに並びます。"
                            )
                            .frame(height: 160)
                        } else {
                            LazyVGrid(
                                columns: [GridItem(.adaptive(minimum: 150), spacing: SoonishSpacing.md)],
                                spacing: SoonishSpacing.md
                            ) {
                                ForEach(recent) { item in
                                    NavigationLink {
                                        ItemDetailScreen(item: item)
                                    } label: {
                                        SavedItemCard(item: item)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    section("おすすめの再発見") {
                        ScreenPlaceholder(
                            title: "もう少し保存が集まってから",
                            message: "しばらく見ていない保存を、ここでそっと思い出せるようにします。"
                        )
                        .frame(height: 160)
                    }
                }
                .padding(SoonishSpacing.screenMargin)
            }
            .background(SoonishColor.background)
            .navigationTitle("Soonish")
            .toolbar { ProfileToolbarButton(isPresented: $showingProfile) }
            .sheet(isPresented: $showingProfile) {
                NavigationStack { ProfileScreen() }
            }
            .navigationBarTitleDisplayMode(.inline)
            .refreshable { _ = try? await environment.sync.sync() }
            .sheet(isPresented: $showingAIPicker) {
                AIPickerSheet()
            }
        }
    }

    /// スコープは常に Everything。ユーザーに範囲を選ばせない(Brief §8)
    private var consultCard: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.md) {
            Text("保存したものをもとに相談")
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Text("残しておいた情報を見ながら、次の行き先やアイデアを考えられます")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)
            ConsultButton("相談する") { showingAIPicker = true }
        }
        .padding(SoonishSpacing.lg)
        .background(SoonishColor.sageSoft, in: .rect(cornerRadius: SoonishRadius.card))
    }

    private func section<Content: View>(
        _ title: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.md) {
            Text(title)
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            content()
        }
    }
}

/// 保存アイテムのカード。モック準拠で不透明(ガラスにしない。設計書 §3.5)
struct SavedItemCard: View {
    let item: StoredItem

    var body: some View {
        VStack(alignment: .leading, spacing: SoonishSpacing.sm) {
            thumbnail
            Text(item.title)
                .font(SoonishFont.cardTitle)
                .foregroundStyle(SoonishColor.textPrimary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)

            HStack(spacing: SoonishSpacing.xs) {
                if let intent = item.intent {
                    IntentChip(intent.label)
                }
                if let statusLabel = item.type.statusLabel(for: item.status) {
                    IntentChip(statusLabel, isSelected: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .soonishCard(padding: SoonishSpacing.md)
        // カードは 1 つのまとまりとして読み上げる。分割すると
        // サムネイル・タイトル・チップが別々に読まれて意味を失う
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityDescription)
        .accessibilityAddTraits(.isButton)
    }

    /// 読み上げ用の 1 文。目で見て分かる情報と同じものを、同じ順で並べる
    private var accessibilityDescription: String {
        var parts = [item.title]
        if let intent = item.intent { parts.append(intent.label) }
        if let statusLabel = item.type.statusLabel(for: item.status) { parts.append(statusLabel) }
        return parts.joined(separator: "、")
    }

    @ViewBuilder
    private var thumbnail: some View {
        if let image = item.displayImage, let url = URL(string: image) {
            // **画像を overlay に置く。** aspectRatio(.fill) を直に置くと、
            // 画像の実寸に応じてビューの横幅が広がり、画面がはみ出す。
            // clipShape は見た目を切るだけでレイアウトは縮まない
            Color.clear
                .frame(maxWidth: .infinity)
                .frame(height: 96)
                .overlay {
                    AsyncImage(url: url) { phase in
                        switch phase {
                        case let .success(image): image.resizable().scaledToFill()
                        default: placeholder
                        }
                    }
                }
                .clipped()
                .clipShape(.rect(cornerRadius: SoonishRadius.card - 4))
        } else {
            placeholder.frame(height: 96)
        }
    }

    private var placeholder: some View {
        RoundedRectangle(cornerRadius: SoonishRadius.card - 4)
            .fill(SoonishColor.surfaceMuted)
            .overlay {
                Image(systemName: "leaf")
                    .foregroundStyle(SoonishColor.sage)
            }
    }
}

#Preview {
    let environment = try! SoonishEnvironment.preview()
    return HomeScreen()
        .environment(environment)
        .modelContainer(environment.container)
}
