import SwiftUI

/// Loose timing instead of strict priority: enough to browse by mood,
/// light enough that saving never becomes filing.
enum WantTiming: String, CaseIterable, Identifiable {
    case soon
    case someday
    case seasonal

    var id: String { rawValue }

    var label: String {
        switch self {
        case .soon: String(localized: "Soon")
        case .someday: String(localized: "Someday")
        case .seasonal: String(localized: "Seasonal")
        }
    }

    /// Icons carry the mood so the words can stay short in every language.
    var icon: String {
        switch self {
        case .soon: "bolt.fill"
        case .someday: "moon.stars"
        case .seasonal: "leaf"
        }
    }

    var tint: Color {
        switch self {
        case .soon: Color(red: 0.86, green: 0.30, blue: 0.42)
        case .someday: Color(red: 0.48, green: 0.42, blue: 0.85)
        case .seasonal: Color(red: 0.12, green: 0.60, blue: 0.48)
        }
    }

    /// Maps stored values, including the pre-rework feelings
    /// (now / really / soonish), onto the current cases.
    static func from(_ stored: String) -> WantTiming {
        if let timing = WantTiming(rawValue: stored) {
            return timing
        }
        switch stored {
        case "now", "really", "soonish": return .soon
        default: return .someday
        }
    }
}
