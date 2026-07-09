import SwiftUI
import UIKit

/// Fixed shelf color palette. Colors are resolved via `colorId`
/// so they can adapt per theme without model changes.
/// Dark mode follows the system setting; there is no in-app toggle (v1 policy).
enum ShelfColor: String, CaseIterable, Identifiable {
    case cream
    case rose
    case coral
    case orange
    case amber
    case mint
    case green
    case sky
    case blue
    case lavender
    case purple
    case gray

    var id: String { rawValue }

    private var lightRGB: (Double, Double, Double) {
        switch self {
        case .cream: (0.97, 0.94, 0.86)
        case .rose: (0.96, 0.83, 0.87)
        case .coral: (0.98, 0.80, 0.75)
        case .orange: (0.99, 0.85, 0.71)
        case .amber: (0.98, 0.90, 0.68)
        case .mint: (0.80, 0.94, 0.87)
        case .green: (0.80, 0.92, 0.77)
        case .sky: (0.78, 0.90, 0.97)
        case .blue: (0.77, 0.85, 0.97)
        case .lavender: (0.88, 0.85, 0.97)
        case .purple: (0.89, 0.80, 0.95)
        case .gray: (0.89, 0.89, 0.90)
        }
    }

    /// Muted, hue-preserving variants so cards stay calm on dark backgrounds.
    private var darkRGB: (Double, Double, Double) {
        switch self {
        case .cream: (0.35, 0.33, 0.27)
        case .rose: (0.42, 0.27, 0.32)
        case .coral: (0.45, 0.28, 0.24)
        case .orange: (0.46, 0.32, 0.20)
        case .amber: (0.45, 0.38, 0.18)
        case .mint: (0.22, 0.38, 0.32)
        case .green: (0.24, 0.38, 0.22)
        case .sky: (0.20, 0.33, 0.42)
        case .blue: (0.20, 0.28, 0.44)
        case .lavender: (0.30, 0.27, 0.44)
        case .purple: (0.34, 0.24, 0.42)
        case .gray: (0.30, 0.30, 0.32)
        }
    }

    var color: Color {
        Color(UIColor { trait in
            let rgb = trait.userInterfaceStyle == .dark ? darkRGB : lightRGB
            return UIColor(
                red: rgb.0,
                green: rgb.1,
                blue: rgb.2,
                alpha: 1
            )
        })
    }

    static func color(for colorId: String) -> Color {
        ShelfColor(rawValue: colorId)?.color ?? ShelfColor.gray.color
    }
}
