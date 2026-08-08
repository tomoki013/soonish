import SwiftUI
import SoonishCore
import SoonishUI

/// アカウント(設計書 §3.2)。v1 は状態の表示とサインアウトだけ。
struct AccountScreen: View {
    @Environment(SoonishEnvironment.self) private var environment
    @State private var isConfirmingSignOut = false

    var body: some View {
        List {
            Section {
                LabeledContent("サインイン", value: environment.isSignedIn ? "済み" : "未サインイン")
                LabeledContent("接続先", value: environment.configuration.apiBaseURL.host() ?? "-")
            } footer: {
                Text("保存したものは、あなたが接続した AI だけが読めます。")
            }

            Section {
                Button("サインアウト", role: .destructive) { isConfirmingSignOut = true }
            } footer: {
                // 何が消えて何が残るかを、押す前に伝える
                Text("この端末から保存物が消えます。サーバー上のデータは残るので、サインインし直せば戻ります。")
            }
        }
        .scrollContentBackground(.hidden)
        .background(SoonishColor.background)
        .navigationTitle("アカウント")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("サインアウトしますか?", isPresented: $isConfirmingSignOut) {
            Button("サインアウト", role: .destructive) {
                Task { await environment.signOut() }
            }
            Button("やめる", role: .cancel) {}
        }
    }
}
