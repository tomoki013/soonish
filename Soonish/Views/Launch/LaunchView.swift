import SwiftUI

/// Shown briefly (0.7-1.0s) on every launch. Fades in and out.
struct LaunchView: View {
    var body: some View {
        ZStack {
            Color(.systemBackground)
                .ignoresSafeArea()

            VStack(spacing: 16) {
                Text(verbatim: "Soonish")
                    .font(.system(size: 34, weight: .semibold, design: .rounded))

                Text("Save it for someday.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

#Preview {
    LaunchView()
}
