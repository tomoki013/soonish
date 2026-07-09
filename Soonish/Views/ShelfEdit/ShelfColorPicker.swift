import SwiftUI

struct ShelfColorPicker: View {
    @Binding var selectedColorId: String

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 4)

    var body: some View {
        LazyVGrid(columns: columns, spacing: 16) {
            ForEach(ShelfColor.allCases) { shelfColor in
                let isSelected = shelfColor.rawValue == selectedColorId

                Button {
                    selectedColorId = shelfColor.rawValue
                } label: {
                    Circle()
                        .fill(shelfColor.color)
                        .frame(width: 36, height: 36)
                        .overlay(
                            Circle().strokeBorder(
                                isSelected ? Color.primary.opacity(0.6) : Color.primary.opacity(0.08),
                                lineWidth: isSelected ? 2 : 1
                            )
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel(shelfColor.rawValue)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
    }
}
