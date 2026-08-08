import Foundation
import Security

/**
 トークンの保管(設計書 §14)。

 ファイルではなく Keychain に置くのは、`kSecAttrAccessibleAfterFirstUnlock` で
 「端末を一度解錠したあと」に限定できるため。

 **アクセスグループは既定で使わない(nil)。**
 Share Extension はサーバーへ送信せず Outbox に書くだけなので、
 トークンを読む必要がない(§3.4)。共有が要らないものを共有すると、
 entitlement が無い環境で `errSecMissingEntitlement`(-34018)になって
 サインインごと失敗する(実際に踏んだ)。
 将来、拡張から Background URLSession で直接送るようにするなら、
 `keychain-access-groups` entitlement を追加したうえでここに渡す。
 */
public struct KeychainTokenStore: TokenStore {
    private let service: String
    private let account = "tokens"
    private let accessGroup: String?

    public init(service: String = "app.soonish.tokens", accessGroup: String? = nil) {
        self.service = service
        self.accessGroup = accessGroup
    }

    private func baseQuery() -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
        return query
    }

    public func load() -> TokenPair? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data
        else { return nil }

        return try? JSONDecoder().decode(TokenPair.self, from: data)
    }

    public func save(_ pair: TokenPair) throws {
        let data = try JSONEncoder().encode(pair)
        let query = baseQuery()

        let attributes: [String: Any] = [
            kSecValueData as String: data,
            // 解錠後なら background でも読める。共有拡張からのアクセスに必要
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]

        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var insert = query
            insert.merge(attributes) { current, _ in current }
            let addStatus = SecItemAdd(insert as CFDictionary, nil)
            guard addStatus == errSecSuccess else { throw KeychainError(status: addStatus) }
            return
        }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func clear() {
        SecItemDelete(baseQuery() as CFDictionary)
    }
}

public struct KeychainError: Error, LocalizedError {
    public let status: OSStatus

    public var errorDescription: String? {
        "Keychain の操作に失敗しました(status: \(status))"
    }
}

/// テスト用。プロセス内にだけ持つ
public final class InMemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var pair: TokenPair?

    public init(initial: TokenPair? = nil) {
        pair = initial
    }

    public func load() -> TokenPair? {
        lock.withLock { pair }
    }

    public func save(_ newPair: TokenPair) throws {
        lock.withLock { pair = newPair }
    }

    public func clear() {
        lock.withLock { pair = nil }
    }
}
