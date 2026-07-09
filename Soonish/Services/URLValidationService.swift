import Foundation

enum URLValidationService {
    /// Accepts only Google Maps links:
    /// https://www.google.com/maps/..., https://google.com/maps/...,
    /// https://maps.google.com/..., https://maps.app.goo.gl/...
    static func isGoogleMapsLink(_ string: String) -> Bool {
        let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              let host = url.host?.lowercased() else {
            return false
        }

        switch host {
        case "maps.google.com", "maps.app.goo.gl":
            return true
        case "www.google.com", "google.com":
            return url.path.hasPrefix("/maps")
        default:
            return false
        }
    }

    static func isValidURL(_ string: String) -> Bool {
        let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed) else { return false }
        return url.scheme == "http" || url.scheme == "https"
    }
}
