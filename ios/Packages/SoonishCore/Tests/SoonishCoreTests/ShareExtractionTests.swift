import Foundation
import Testing

/// ShareViewController の coerce / firstURL と同じ規則をここで固定する。
/// 拡張のクラスはテストから参照できないので、規則そのものを写して守る。
private func fromString(_ raw: String) -> (URL?, String?) {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return (nil, nil) }
    let url = URL(string: trimmed).flatMap { $0.scheme != nil ? $0 : nil }
    return (url, trimmed)
}

private func firstURL(in text: String) -> URL? {
    guard let d = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    else { return nil }
    return d.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))?.url
}

/// SharePayload.displayTitle と同じ規則。拡張のクラスは参照できないので写す
private func displayTitle(title: String?, text: String?, url: URL?) -> String? {
    if let title, !title.isEmpty { return title }
    if let text {
        let line = text.split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty && URL(string: $0)?.scheme == nil }
        if let line { return String(line.prefix(120)) }
    }
    return url?.host()
}

@Suite("表示用タイトル")
struct DisplayTitleTests {
    @Test("Google マップの共有では店名を題名にする(ホストにしない)")
    func prefersPlaceNameOverHost() {
        let title = displayTitle(
            title: nil,
            text: "喫茶まるも\nhttps://maps.app.goo.gl/abc123",
            url: URL(string: "https://maps.app.goo.gl/abc123")
        )
        // ここがホストになると「情報が 0 件」に見える
        #expect(title == "喫茶まるも")
    }

    @Test("テキストが URL だけならホストに落ちる")
    func fallsBackToHost() {
        let title = displayTitle(
            title: nil,
            text: "https://example.com/a",
            url: URL(string: "https://example.com/a")
        )
        #expect(title == "example.com")
    }

    @Test("共有元がタイトルを付けていればそれが最優先")
    func prefersProvidedTitle() {
        let title = displayTitle(
            title: "Newsroom - Apple",
            text: "なにか\nhttps://apple.com",
            url: URL(string: "https://apple.com")
        )
        #expect(title == "Newsroom - Apple")
    }
}

@Suite("共有の取り出し")
struct ShareExtractionTests {
    @Test("Google マップの「店名 + 改行 + URL」から URL を拾える")
    func googleMapsStyle() {
        let shared = "喫茶まるも\nhttps://maps.app.goo.gl/abc123"
        #expect(fromString(shared).0 == nil, "全体は URL として解釈できない")
        #expect(firstURL(in: shared)?.host == "maps.app.goo.gl")
    }

    @Test("URL だけの文字列はそのまま URL になる")
    func plainURLString() {
        #expect(fromString("https://example.com/a").0?.absoluteString == "https://example.com/a")
    }

    @Test("スキームの無い文字列を URL にしない")
    func rejectsSchemeless() {
        #expect(fromString("ただのメモ").0 == nil)
        #expect(fromString("ただのメモ").1 == "ただのメモ")
    }

    @Test("空白だけの共有は空として扱う")
    func blank() {
        #expect(fromString("   \n ").1 == nil)
    }
}
