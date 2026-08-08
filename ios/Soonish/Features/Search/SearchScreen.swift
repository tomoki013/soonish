import SwiftUI
import SwiftData
import SoonishCore
import SoonishUI

/// 検索(設計書 §8)。自然文のまま投げる。フィルタチップはモック準拠
struct SearchScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var showingProfile = false
    @Query private var localItems: [StoredItem]

    @State private var query = ""
    @State private var hits: [SearchHit] = []
    @State private var isSearching = false
    @State private var errorMessage: String?
    @State private var filter: TypeFilter = .all
    @State private var showingAIPicker = false

    /// モックの「すべて / メモ / Web / 画像」
    enum TypeFilter: String, CaseIterable {
        case all, note, web, image

        var label: String {
            switch self {
            case .all: "すべて"
            case .note: "メモ"
            case .web: "Web"
            case .image: "画像"
            }
        }

        func matches(_ item: RemoteSavedItem) -> Bool {
            switch self {
            case .all: true
            case .note: item.userContext.note?.isEmpty == false
            case .web: item.canonicalUrl != nil
            case .image: item.displayImage != nil
            }
        }
    }

    private var filtered: [SearchHit] { hits.filter { filter.matches($0.item) } }

    var body: some View {
        NavigationStack {
            Group {
                if query.isEmpty {
                    ScreenPlaceholder(
                        title: "保存したものから探せます",
                        message: "「彼女と行きたくて保存した東京のお店」のように、\n普段の言葉でそのまま検索できます。"
                    )
                } else if isSearching && hits.isEmpty {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let errorMessage {
                    ScreenPlaceholder(title: "検索できませんでした", message: errorMessage)
                } else if filtered.isEmpty {
                    ScreenPlaceholder(
                        title: "見つかりませんでした",
                        message: "別の言い方でも探せます。保存したときのメモや意図も検索の対象です。"
                    )
                } else {
                    results
                }
            }
            .background(SoonishColor.background)
            .navigationTitle("検索")
            .toolbar { ProfileToolbarButton(isPresented: $showingProfile) }
            .sheet(isPresented: $showingProfile) {
                NavigationStack { ProfileScreen() }
            }
            .searchable(text: $query, prompt: "次の旅行に行きたい場所")
            // 入力に追従して検索する。日本語入力では Enter が変換の確定に使われ、
            // 送信に 2 回押させることになるため、明示的な送信操作を求めない
            // (Brief の「ユーザーにやらせない」)。
            .task(id: query) { await runSearchAfterPause() }
            // 相談の範囲は「この検索結果」。全件ではなくクエリ定義を渡す(設計書 §10.3)
            .sheet(isPresented: $showingAIPicker) { AIPickerSheet(scope: .query(query)) }
        }
    }

    private var results: some View {
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: SoonishSpacing.sm) {
                    ForEach(TypeFilter.allCases, id: \.self) { option in
                        Button { filter = option } label: {
                            IntentChip(option.label, isSelected: filter == option)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(option.label) で絞り込む")
                        .accessibilityAddTraits(filter == option ? [.isSelected] : [])
                    }
                }
                .padding(.horizontal, SoonishSpacing.screenMargin)
                .padding(.vertical, SoonishSpacing.sm)
            }
            // 検索バーはスクロールに追従して上に重なる。余白が無いと
            // チップがその下に潜って押せなくなる
            .padding(.top, SoonishSpacing.sm)

            List {
                Section("検索結果(\(filtered.count)件)") {
                    ForEach(filtered) { hit in
                        // 結果を開けるようにする。タップして何も起きないのが
                        // 一番分かりにくい(実際にそうなっていた)
                        NavigationLink {
                            ItemDetailLoader(itemId: hit.item.id)
                        } label: {
                            SearchResultRow(hit: hit)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            // **safeAreaInset は List に付ける。** 外側の VStack に付けても
            // スクロールの余白にならず、最後の行がボタンの下に潜る
            .safeAreaInset(edge: .bottom) {
                ConsultButton("この結果をもとに相談") { showingAIPicker = true }
                    .padding(SoonishSpacing.screenMargin)
            }
            // safeAreaInset だけでは最後の行がボタンの下に潜る。
            // スクロールの余白を明示して、最後まで読めるようにする
            .contentMargins(.bottom, 96, for: .scrollContent)
        }
    }

    /// 打鍵のたびに投げず、少し待ってから 1 回だけ検索する
    private func runSearchAfterPause() async {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else {
            hits = []
            return
        }
        // query が変わると task がキャンセルされ、この sleep で中断される
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        await runSearch()
    }

    private func runSearch() async {
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        isSearching = true
        errorMessage = nil
        defer { isSearching = false }

        do {
            hits = try await environment.api.search(query: query).hits
        } catch {
            errorMessage = error.localizedDescription
            hits = []
        }
    }
}

struct SearchResultRow: View {
    let hit: SearchHit

    var body: some View {
        HStack(spacing: SoonishSpacing.md) {
            RoundedRectangle(cornerRadius: 8)
                .fill(SoonishColor.surfaceMuted)
                .frame(width: 56, height: 56)
                .overlay { Image(systemName: "leaf").foregroundStyle(SoonishColor.sage) }

            VStack(alignment: .leading, spacing: 4) {
                Text(hit.item.displayTitle ?? "(無題)")
                    .font(SoonishFont.cardTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                    .lineLimit(2)
                if let intent = hit.item.userContext.intent {
                    IntentChip(intent.label)
                }
                if let host = hit.item.canonicalUrl.flatMap({ URL(string: $0)?.host() }) {
                    Text(host)
                        .font(SoonishFont.caption)
                        .foregroundStyle(SoonishColor.textSecondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, SoonishSpacing.xs)
        .listRowBackground(SoonishColor.background)
        .accessibilityElement(children: .combine)
    }
}
