import SwiftUI

struct ShelfCardView: View {
    let category: ShelfCategory
    let count: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(category.name)
                .font(.headline)
                .foregroundStyle(Color.primary)
                .lineLimit(1)

            Text("\(count) items")
                .font(.subheadline)
                .foregroundStyle(Color.primary.opacity(0.55))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(ShelfColor.color(for: category.colorId).opacity(0.55))
        )
    }
}
