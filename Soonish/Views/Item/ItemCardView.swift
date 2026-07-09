import SwiftUI

/// Shared item card. Neutral color regardless of shelf color.
/// Shows shelf name only where the design asks for it
/// (recent list, find results) via `categoryName`.
struct ItemCardView: View {
    let item: WantItem
    var categoryName: String?
    var showsMemo = false
    var subtitleOverride: String?

    private var feelingLabel: String {
        WantFeeling(rawValue: item.feeling)?.label ?? item.feeling
    }

    private var subtitle: String {
        if let subtitleOverride {
            return subtitleOverride
        }
        if let categoryName {
            return "\(categoryName) · \(feelingLabel)"
        }
        return feelingLabel
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.title)
                .font(.body.weight(.medium))
                .foregroundStyle(Color.primary)
                .lineLimit(1)

            Text(subtitle)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)

            if showsMemo, !item.memo.isEmpty {
                Text(item.memo)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(Color(.secondarySystemGroupedBackground))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(.quaternary, lineWidth: 0.5)
        )
    }
}
