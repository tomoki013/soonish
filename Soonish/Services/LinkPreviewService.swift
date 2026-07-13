import Foundation

/// Fetches a page title so pasting a link is enough to save something.
/// Best-effort: failures just leave the title empty for the user to type.
enum LinkPreviewService {
    static func fetchTitle(for url: URL) async -> String? {
        var request = URLRequest(url: url)
        request.timeoutInterval = 6

        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let html = String(data: data, encoding: .utf8) else {
            return nil
        }

        let raw = firstMatch(in: html, pattern: "<meta[^>]*property=[\"']og:title[\"'][^>]*content=[\"']([^\"']+)[\"']")
            ?? firstMatch(in: html, pattern: "<meta[^>]*content=[\"']([^\"']+)[\"'][^>]*property=[\"']og:title[\"']")
            ?? firstMatch(in: html, pattern: "<title[^>]*>([^<]+)</title>")

        guard let raw else { return nil }
        let decoded = decodeEntities(raw).trimmingCharacters(in: .whitespacesAndNewlines)
        return decoded.isEmpty ? nil : decoded
    }

    /// Extracts the first http(s) link from free text, so a pasted
    /// "check this out https://…" splits into note + link.
    static func firstURL(in text: String) -> URL? {
        guard let detector = try? NSDataDetector(
            types: NSTextCheckingResult.CheckingType.link.rawValue
        ) else { return nil }

        let range = NSRange(text.startIndex..., in: text)
        let matches = detector.matches(in: text, range: range)
        return matches
            .compactMap(\.url)
            .first { $0.scheme == "http" || $0.scheme == "https" }
    }

    private static func firstMatch(in text: String, pattern: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              match.numberOfRanges > 1,
              let range = Range(match.range(at: 1), in: text) else {
            return nil
        }
        return String(text[range])
    }

    private static func decodeEntities(_ text: String) -> String {
        var result = text
        let entities = [
            "&amp;": "&", "&quot;": "\"", "&#39;": "'", "&apos;": "'",
            "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&#x27;": "'"
        ]
        for (entity, character) in entities {
            result = result.replacingOccurrences(of: entity, with: character)
        }
        return result
    }
}
