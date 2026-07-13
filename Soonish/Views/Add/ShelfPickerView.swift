import SwiftUI

struct ShelfPickerView: View {
    let categories: [ShelfCategory]
    @Binding var selectedCategoryId: UUID?

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHGrid(
                rows: [GridItem(.fixed(36), spacing: 8), GridItem(.fixed(36))],
                spacing: 8
            ) {
                ForEach(categories) { category in
                    let isSelected = category.id == selectedCategoryId
                    let accent = ShelfColor.accent(for: category.colorId)

                    Button {
                        selectedCategoryId = category.id
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: category.iconId)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(isSelected ? accent : .secondary)
                            Text(category.name)
                                .font(.subheadline.weight(isSelected ? .semibold : .regular))
                                .lineLimit(1)
                        }
                        .padding(.vertical, 8)
                        .padding(.horizontal, 12)
                        .background(
                            Capsule().fill(
                                isSelected
                                    ? ShelfColor.color(for: category.colorId).opacity(0.65)
                                    : Color.primary.opacity(0.05)
                            )
                        )
                        .foregroundStyle(isSelected ? Color.primary : Color.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20)
        }
        .frame(height: 80)
        .padding(.horizontal, -20)
    }
}
