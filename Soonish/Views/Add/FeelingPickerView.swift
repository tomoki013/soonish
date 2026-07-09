import SwiftUI

struct FeelingPickerView: View {
    @Binding var selection: WantFeeling

    var body: some View {
        LazyVGrid(
            columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())],
            spacing: 10
        ) {
            ForEach(WantFeeling.allCases) { feeling in
                let isSelected = feeling == selection

                Button {
                    selection = feeling
                } label: {
                    Text(feeling.label)
                        .font(.subheadline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(
                            Capsule().fill(isSelected ? Color.primary.opacity(0.12) : Color.primary.opacity(0.04))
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
