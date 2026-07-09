import Foundation

enum WantStatus: String, CaseIterable {
    case active
    case done
    case archived

    var label: String {
        switch self {
        case .active: String(localized: "status.active")
        case .done: String(localized: "status.done")
        case .archived: String(localized: "status.archived")
        }
    }
}
