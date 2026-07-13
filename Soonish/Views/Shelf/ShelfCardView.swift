import SwiftUI

/// Shelf tile: flat color, icon, name, count. Quiet on purpose —
/// the shelf colors carry the personality, nothing else has to.
struct ShelfCardView: View {
    let category: ShelfCategory
    let count: Int

    private var fill: Color { ShelfColor.color(for: category.colorId) }
    private var accent: Color { ShelfColor.accent(for: category.colorId) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                Image(systemName: category.iconId)
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(accent)

                Spacer()

                Text("\(count)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(accent)
                    .monospacedDigit()
                    .opacity(count == 0 ? 0.4 : 1)
            }

            Spacer(minLength: 14)

            Text(category.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .padding(14)
        .frame(height: 92)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(fill.opacity(0.6))
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(category.name))
        .accessibilityValue(Text("\(count) items"))
    }
}
