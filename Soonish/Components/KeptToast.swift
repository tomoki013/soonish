import SwiftUI

/// Quiet confirmation toast shown after keeping an item.
/// Fades in, stays briefly, fades out. No sound, no bounce.
struct KeptToastModifier: ViewModifier {
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if isPresented {
                Text("Kept")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
                    .background(Capsule().fill(.ultraThinMaterial))
                    .overlay(Capsule().strokeBorder(.quaternary, lineWidth: 0.5))
                    .padding(.bottom, 16)
                    .transition(.opacity)
                    .onAppear {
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
