import SwiftUI

/// Quiet confirmation toast shown after keeping an item.
/// Fades in, stays briefly, fades out. A light haptic, nothing more.
struct KeptToastModifier: ViewModifier {
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if isPresented {
                HStack(spacing: 6) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .semibold))
                    Text("Kept")
                        .font(.subheadline)
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 18)
                .padding(.vertical, 10)
                .background(Capsule().fill(.ultraThinMaterial))
                .overlay(Capsule().strokeBorder(.quaternary, lineWidth: 0.5))
                .padding(.bottom, 16)
                .transition(.opacity)
                .onAppear {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) {
                        withAnimation(.easeOut(duration: 0.3)) {
                            isPresented = false
                        }
                    }
                }
            }
        }
    }
}

extension View {
    func keptToast(isPresented: Binding<Bool>) -> some View {
        modifier(KeptToastModifier(isPresented: isPresented))
    }
}
