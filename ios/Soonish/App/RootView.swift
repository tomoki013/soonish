import SwiftUI
import SoonishCore
import SoonishUI

/**
 タブは 3 つ + 右上のプロフィール(設計書 §3.2、2026-08-09 変更)。

 設定は「たまに開くもの」で常時タブを 1 枠使う価値が無いので、
 保存物を見る導線に枠を寄せた。検索は `Tab(role: .search)` にして
 システムの作法に合わせる(§3.5「Liquid Glass はシステムコンポーネント優先」)。
 */
enum SoonishTab: Hashable {
    case home, library, search
}

struct RootView: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var selection: SoonishTab = .home

    var body: some View {
        Group {
            if environment.isSignedIn {
                tabs
            } else {
                SignInScreen()
            }
        }
        .task { await environment.refreshAuthState() }
        // 端末側 AI で推定する(設計書 §5.5)。対応端末なら無料で済み、
        // 対応していなければ何もせず、猶予のあとサーバー側が拾う。
        // **低優先度の detached で回す。** 画面の操作より後回しでよい仕事なので、
        // ここを前に出すと起動直後の操作が重くなる
        .task(id: environment.isSignedIn) {
            guard environment.isSignedIn else { return }
            let enricher = OnDeviceEnricher(api: environment.api)
            _ = await Task.detached(priority: .utility) { await enricher.run() }.value
        }
        // モックはライトのみ。ダーク配色が未定義のうちは固定する(設計書 §3.5)
        .preferredColorScheme(.light)
    }

    private var tabs: some View {
        TabView(selection: $selection) {
            Tab("ホーム", systemImage: "house", value: SoonishTab.home) {
                HomeScreen()
            }
            Tab("ライブラリ", systemImage: "book", value: SoonishTab.library) {
                LibraryScreen()
            }
            // role: .search にすると末尾に置かれ、タブバーの見た目も
            // 検索に最適化される。自作せずシステムに任せる
            Tab(value: SoonishTab.search, role: .search) {
                SearchScreen()
            }
        }
        .tint(SoonishColor.accent)
        // 保存物のブラウズが主目的なので、スクロール時はタブバーを畳んで画面を広く使う
        .tabBarMinimizeBehavior(.onScrollDown)
    }
}

/**
 各画面の右上に置くプロフィールの入口。

 タブを 1 枠使わずに、どの画面からも同じ位置で開けるようにする。
 */
struct ProfileToolbarButton: ToolbarContent {
    @Binding var isPresented: Bool

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button { isPresented = true } label: {
                Image(systemName: "person.crop.circle")
                    .font(.title3)
            }
            .tint(SoonishColor.accent)
            .accessibilityLabel("プロフィール")
        }
    }
}

#Preview {
    RootView()
}
