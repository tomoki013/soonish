import SwiftUI

/// Shared item card. The "why" leads: when you scan the list months
/// later, the reason is what makes you want to go again.
struct ItemCardView: View {
    let item: WantItem
    var category: ShelfCategory?
    var showsMemo = false
    var subtitleOverride: String?

    private var timing: WantTiming {
        WantTiming.from(item.feeling)
    }

    private var accent: Color {
        category.map { ShelfColor.accent(for: $0.colorId) } ?? Color.secondary
    }

    var body: some View {
        HStack(spacing: 12) {
            Capsule()
                .fill(accent.opacity(category == nil ? 0.25 : 0.8))
                .frame(width: 4)

            VStack(alignment: .leading, spacing: 5) {
                Text(item.title)
                    .font(.body.weight(.medium))
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)

                if !item.reason.isEmpty {
                    Text(item.reason)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                subtitleRow

                if showsMemo, !item.memo.isEmpty {
                    Text(item.memo)
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 0)

            Image(systemName: timing.icon)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(timing.tint)
                .accessibilityLabel(timing.label)
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(Color(.secondarySystemGroupedBackground))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(.quaternary, lineWidth: 0.5)
        )
    }

    @ViewBuilder
    private var subtitleRow: some View {
        if let subtitleOverride {
            Text(subtitleOverride)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        } else if let category {
            HStack(spacing: 4) {
                Image(systemName: category.iconId)
                    .font(.system(size: 10, weight: .semibold))
                Text(category.name)
                    .font(.caption.weight(.medium))
            }
            .foregroundStyle(accent)
            .lineLimit(1)
        }
    }
}
