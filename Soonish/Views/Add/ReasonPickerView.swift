import SwiftUI

/// "Why did it catch you?" — preset chips plus free text.
/// The reason matters more than the title when you meet it again later,
/// so it gets its own picker instead of hiding in a memo field.
struct ReasonPickerView: View {
    @Binding var reason: String

    private static let presetKeys: [String.LocalizationValue] = [
        "Looks delicious",
        "Love the vibe",
        "Someone recommended it",
        "Been curious for a while",
        "Just because"
    ]

    private var presets: [String] {
        Self.presetKeys.map { String(localized: $0) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(presets, id: \.self) { preset in
                        let isSelected = reason == preset

                        Button {
                            reason = isSelected ? "" : preset
                        } label: {
                            Text(preset)
                                .font(.footnote.weight(isSelected ? .semibold : .regular))
                                .lineLimit(1)
                                .padding(.vertical, 8)
                                .padding(.horizontal, 12)
                                .background(
                                    Capsule().fill(
                                        isSelected
                                            ? Color.brand.opacity(0.15)
                                            : Color.primary.opacity(0.05)
                                    )
                                )
                                .foregroundStyle(isSelected ? Color.brand : Color.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 20)
            }
            .padding(.horizontal, -20)

            TextField("Optional", text: $reason, axis: .vertical)
                .lineLimit(1...3)
                .textFieldStyle(.roundedBorder)
        }
    }
}
