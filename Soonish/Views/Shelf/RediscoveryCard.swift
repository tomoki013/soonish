import SwiftUI

/// A daily re-encounter card: the reason you kept something, surfaced
/// again after it has rested a while. The reason is set in serif type —
/// a little editorial, like a note from your past self.
struct RediscoveryCard: View {
    let item: WantItem
    var category: ShelfCategory?

    private var fill: Color {
        category.map { ShelfColor.color(for: $0.colorId) } ?? ShelfColor.gray.color
    }

    private var accent: Color {
        category.map { ShelfColor.accent(for: $0.colorId) } ?? ShelfColor.gray.accent
    }

    private var timing: WantTiming {
        WantTiming.from(item.feeling)
    }

    private var keptAgo: String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return formatter.localizedString(for: item.createdAt, relativeTo: .now)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                if let category {
                    HStack(spacing: 5) {
                        Image(systemName: category.iconId)
                            .font(.system(size: 11, weight: .medium))
                        Text(category.name)
                            .font(.caption.weight(.medium))
                    }
                    .foregroundStyle(accent)
                }

                Spacer()

                Image(systemName: timing.icon)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(timing.tint)
            }

            Spacer(minLength: 0)

            if !item.reason.isEmpty {
                Text(item.reason)
                    .font(.system(.title3, design: .serif))
                    .foregroundStyle(Color.primary.opacity(0.85))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
            }

            VStack(alignment: .leading, spacing: 3) {
                Text(item.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)

                Text("Kept \(keptAgo)")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: 170, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(fill.opacity(0.5))
        )
    }
}
