import SwiftUI

struct TimingPickerView: View {
    @Binding var selection: WantTiming

    var body: some View {
        HStack(spacing: 8) {
            ForEach(WantTiming.allCases) { timing in
                let isSelected = timing == selection

                Button {
                    selection = timing
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: timing.icon)
                            .font(.system(size: 11, weight: .medium))
                        Text(timing.label)
                            .font(.subheadline.weight(isSelected ? .semibold : .regular))
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 9)
                    .padding(.horizontal, 6)
                    .background(
                        Capsule().fill(
                            isSelected ? timing.tint.opacity(0.15) : Color.primary.opacity(0.05)
                        )
                    )
                    .foregroundStyle(isSelected ? timing.tint : Color.secondary)
                }
                .buttonStyle(.plain)
            }
        }
    }
}
