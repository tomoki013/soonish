import AuthenticationServices
import SwiftUI
import SoonishCore
import SoonishUI

/**
 サインイン(設計書 §11.1)。

 本番の経路は Sign in with Apple のみ。開発用の口は、サーバー側が
 localhost かつ明示的に有効化したときしか存在しない(本番サーバーには 404)。
 */
struct SignInScreen: View {
    @Environment(SoonishEnvironment.self) private var environment

    @State private var errorMessage: String?
    @State private var isWorking = false

    var body: some View {
        VStack(spacing: SoonishSpacing.xl) {
            Spacer()

            VStack(spacing: SoonishSpacing.md) {
                Image(systemName: "leaf")
                    .font(.system(size: 44))
                    .foregroundStyle(SoonishColor.accent)
                Text("Soonish")
                    .font(SoonishFont.screenTitle)
                    .foregroundStyle(SoonishColor.textPrimary)
                Text("今、保存。いつか、役立つ。")
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
            }

            Spacer()

            VStack(spacing: SoonishSpacing.md) {
                SignInWithAppleButton(.signIn) { request in
                    request.requestedScopes = [.email]
                } onCompletion: { result in
                    Task { await handleApple(result) }
                }
                .signInWithAppleButtonStyle(.black)
                .frame(height: 50)
                .clipShape(.rect(cornerRadius: SoonishRadius.button))

                #if DEBUG
                    // 開発中だけ出す。サーバー側にも同じ趣旨のガードがある
                    Button("開発用サインイン") {
                        Task { await handleDevelopmentSignIn() }
                    }
                    .font(SoonishFont.caption)
                    .foregroundStyle(SoonishColor.textSecondary)
                #endif

                if let errorMessage {
                    Text(errorMessage)
                        .font(SoonishFont.caption)
                        .foregroundStyle(SoonishColor.textSecondary)
                        .multilineTextAlignment(.center)
                }
            }
            .disabled(isWorking)

            Text("保存したものは、あなたが接続した AI だけが読めます。")
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textTertiary)
                .multilineTextAlignment(.center)
        }
        .padding(SoonishSpacing.xxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(SoonishColor.background)
    }

    private func handleApple(_ result: Result<ASAuthorization, Error>) async {
        switch result {
        case let .success(authorization):
            guard
                let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                let tokenData = credential.identityToken,
                let identityToken = String(data: tokenData, encoding: .utf8)
            else {
                errorMessage = "Apple から識別情報を受け取れませんでした"
                return
            }
            await signIn {
                _ = try await environment.api.signInWithApple(
                    identityToken: identityToken,
                    email: credential.email
                )
            }

        case let .failure(error):
            // ユーザーが自分でキャンセルしたときはエラー扱いしない
            if (error as? ASAuthorizationError)?.code == .canceled { return }
            errorMessage = error.localizedDescription
        }
    }

    private func handleDevelopmentSignIn() async {
        await signIn { _ = try await environment.api.signInForDevelopment() }
    }

    private func signIn(_ operation: () async throws -> Void) async {
        isWorking = true
        errorMessage = nil
        defer { isWorking = false }

        do {
            try await operation()
            await environment.refreshAuthState()
            _ = try? await environment.sync.sync()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

#Preview {
    let environment = try! SoonishEnvironment.preview()
    return SignInScreen().environment(environment)
}
