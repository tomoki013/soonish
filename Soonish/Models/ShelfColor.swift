import SwiftUI
import UIKit

extension Color {
    /// The single brand accent. One color, used sparingly,
    /// keeps the app feeling hand-made rather than generated.
    static let brand = Color(UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.95, green: 0.56, blue: 0.50, alpha: 1)
            : UIColor(red: 0.85, green: 0.40, blue: 0.35, alpha: 1)
    })
}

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

    /// Saturated companion tone used for icons, counts and small accents,
    /// so pale cards still feel lively. Brighter variant in dark mode.
    private var accentLightRGB: (Double, Double, Double) {
        switch self {
        case .cream: (0.70, 0.56, 0.22)
        case .rose: (0.83, 0.33, 0.50)
        case .coral: (0.88, 0.40, 0.30)
        case .orange: (0.90, 0.50, 0.14)
        case .amber: (0.80, 0.60, 0.08)
        case .mint: (0.12, 0.60, 0.48)
        case .green: (0.26, 0.60, 0.24)
        case .sky: (0.12, 0.54, 0.76)
        case .blue: (0.22, 0.42, 0.84)
        case .lavender: (0.46, 0.40, 0.84)
        case .purple: (0.60, 0.32, 0.78)
        case .gray: (0.44, 0.44, 0.50)
        }
    }

    private var accentDarkRGB: (Double, Double, Double) {
        switch self {
        case .cream: (0.92, 0.82, 0.55)
        case .rose: (0.98, 0.65, 0.75)
        case .coral: (1.00, 0.68, 0.58)
        case .orange: (1.00, 0.72, 0.42)
        case .amber: (0.98, 0.82, 0.40)
        case .mint: (0.50, 0.88, 0.75)
        case .green: (0.60, 0.88, 0.55)
        case .sky: (0.52, 0.82, 0.98)
        case .blue: (0.58, 0.72, 1.00)
        case .lavender: (0.75, 0.70, 1.00)
        case .purple: (0.85, 0.65, 1.00)
        case .gray: (0.75, 0.75, 0.80)
        }
    }

    var color: Color {
        dynamicColor(light: lightRGB, dark: darkRGB)
    }

    var accent: Color {
        dynamicColor(light: accentLightRGB, dark: accentDarkRGB)
    }

    private func dynamicColor(
        light: (Double, Double, Double),
        dark: (Double, Double, Double)
    ) -> Color {
        Color(UIColor { trait in
            let rgb = trait.userInterfaceStyle == .dark ? dark : light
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

    static func accent(for colorId: String) -> Color {
        ShelfColor(rawValue: colorId)?.accent ?? ShelfColor.gray.accent
    }
}
