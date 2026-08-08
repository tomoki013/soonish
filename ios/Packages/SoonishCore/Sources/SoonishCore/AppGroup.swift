import Foundation

/// 本体アプリと Share Extension が共有する置き場所(設計書 §3.4)。
public enum AppGroup {
    public static let identifier = "group.io.tmkch.soonish"

    /// 共有コンテナ。取得できない場合は設定ミス(entitlements)なので早期に落とす
    public static func containerURL() throws -> URL {
        guard
            let url = FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: identifier
            )
        else {
            throw SoonishError.appGroupUnavailable
        }
        return url
    }
}

public enum SoonishError: Error, LocalizedError {
    case appGroupUnavailable
    case notAuthenticated
    case server(code: String, message: String, retryable: Bool)
    case transport(underlying: Error)
    case decoding(underlying: Error)

    public var errorDescription: String? {
        switch self {
        case .appGroupUnavailable:
            "共有コンテナを開けませんでした(App Group の設定を確認してください)"
        case .notAuthenticated:
            "サインインが必要です"
        case let .server(_, message, _):
            message
        case let .transport(underlying):
            underlying.localizedDescription
        case let .decoding(underlying):
            "サーバーの応答を解釈できませんでした: \(underlying.localizedDescription)"
        }
    }

    /// 再試行する価値があるか。同期エンジンがこれを見てリトライを決める
    public var isRetryable: Bool {
        switch self {
        case .transport: true
        case let .server(_, _, retryable): retryable
        case .appGroupUnavailable, .notAuthenticated, .decoding: false
        }
    }
}
