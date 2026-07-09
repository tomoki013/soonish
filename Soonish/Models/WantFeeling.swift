import Foundation

enum WantFeeling: String, CaseIterable, Identifiable {
    case someday
    case soonish
    case really
    case now

    var id: String { rawValue }

    var label: String {
        switch self {
        case .someday: String(localized: "Someday")
        case .soonish: String(localized: "Soonish")
        case .really: String(localized: "Really")
        case .now: String(localized: "Now")
        }
    }
}
