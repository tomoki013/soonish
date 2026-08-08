import Foundation
import SwiftData

/// 接続先。ビルド設定や Info.plist から差し替えられるようにしておく
public struct SoonishConfiguration: Sendable {
    public var apiBaseURL: URL

    public init(apiBaseURL: URL) {
        self.apiBaseURL = apiBaseURL
    }

    /// 既定はローカルの開発サーバー。実機ビルドでは Info.plist の `SoonishAPIBaseURL` が勝つ
    public static func fromBundle(_ bundle: Bundle = .main) -> SoonishConfiguration {
        let raw = bundle.object(forInfoDictionaryKey: "SoonishAPIBaseURL") as? String
        let url = raw.flatMap(URL.init(string:)) ?? URL(string: "http://localhost:8787")!
        return SoonishConfiguration(apiBaseURL: url)
    }
}

/**
 アプリ本体が使う依存の束(設計書 §3.1)。

 Share Extension はこれを**使わない**。拡張が必要とするのは Outbox だけで、
 SwiftData も APIClient も開かないため(§3.4)。
 */
@MainActor
@Observable
public final class SoonishEnvironment {
    public let configuration: SoonishConfiguration
    public let container: ModelContainer
    public let outbox: Outbox
    public let api: APIClient
    public let items: ItemStore
    public let sync: SyncEngine

    public init(
        configuration: SoonishConfiguration = .fromBundle(),
        container: ModelContainer,
        outbox: Outbox,
        tokens: TokenStore = KeychainTokenStore()
    ) {
        self.configuration = configuration
        self.container = container
        self.outbox = outbox

        api = APIClient(baseURL: configuration.apiBaseURL, tokens: tokens)
        items = ItemStore(container: container, outbox: outbox)
        sync = SyncEngine(api: api, outbox: outbox, container: container)
    }

    /// 共有拡張からの保存を受け取れているか。false なら App Group の設定に問題がある
    public private(set) var isShareExtensionLinked = true

    /// サインイン済みか。@Observable なので変わると画面が追従する
    public var isSignedIn = false

    /// 起動時に一度だけ、保管済みトークンの有無を見る
    public func refreshAuthState() async {
        isSignedIn = await api.isAuthenticated
    }

    public func signOut() async {
        await api.signOut()
        isSignedIn = false
    }

    /**
     本番の組み立て。

     Outbox だけは App Group が要る(共有拡張が書き込む先なので)。
     使えない場合はアプリ内のディレクトリに退避して起動自体は成立させ、
     `isShareExtensionLinked` で状態を持ち回る。署名なしのローカルビルドでも
     開発を止めないためだが、**黙って劣化させない**ようにフラグで見えるようにしておく。
     */
    public static func live() throws -> SoonishEnvironment {
        let container = try Persistence.makeContainer()

        do {
            return SoonishEnvironment(container: container, outbox: try Outbox())
        } catch {
            let fallback = URL.documentsDirectory.appending(path: "outbox", directoryHint: .isDirectory)
            let environment = SoonishEnvironment(
                container: container,
                outbox: Outbox(directory: fallback)
            )
            environment.isShareExtensionLinked = false
            return environment
        }
    }

    /// プレビューとテスト用。ディスクにも App Group にも触らない
    public static func preview() throws -> SoonishEnvironment {
        let directory = URL(fileURLWithPath: NSTemporaryDirectory())
            .appending(path: "soonish-preview-\(UUID().uuidString)")
        return SoonishEnvironment(
            configuration: SoonishConfiguration(apiBaseURL: URL(string: "http://localhost:8787")!),
            container: try Persistence.makeContainer(inMemory: true),
            outbox: Outbox(directory: directory),
            tokens: InMemoryTokenStore()
        )
    }
}
