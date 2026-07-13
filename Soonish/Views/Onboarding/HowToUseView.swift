import SwiftUI

/// Same walkthrough as first launch, reachable any time from Settings.
struct HowToUseView: View {
    var body: some View {
        ScrollView {
            VStack(spacing: 36) {
                ForEach(AppGuideContent.steps) { step in
                    VStack(spacing: 14) {
                        step.illustration

                        VStack(spacing: 6) {
                            Text(step.title)
                                .font(.headline)
                                .multilineTextAlignment(.center)

                            Text(step.body_)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                                .lineSpacing(3)
                        }
                        .padding(.horizontal, 24)
                    }
                }
            }
            .padding(.vertical, 28)
        }
        .navigationTitle(Text("How to use"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
