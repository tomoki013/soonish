import SwiftUI

struct ShelfPickerView: View {
    let categories: [ShelfCategory]
    @Binding var selectedCategoryId: UUID?

    var body: some View {
        LazyVGrid(
            columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())],
            spacing: 10
        ) {
            ForEach(categories) { category in
                let isSelected = category.id == selectedCategoryId

                Button {
                    selectedCategoryId = category.id
                } label: {
                    Text(category.name)
                        .font(.subheadline)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(
                            Capsule().fill(
                                ShelfColor.color(for: category.colorId)
                                    .opacity(isSelected ? 0.7 : 0.25)
                            )
                        )
                        .overlay(
                            Capsule().strokeBorder(
                                isSelected ? Color.primary.opacity(0.35) : Color.clear,
                                lineWidth: 1
                            )
                        )
                        .foregroundStyle(Color.primary)
                }
                .buttonStyle(.plain)
            }
        }
    }
}
