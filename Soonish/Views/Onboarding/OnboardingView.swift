import SwiftUI

/// First-launch walkthrough: swipeable pages, one small mockup
/// illustration per idea, plain one-line copy underneath.
struct OnboardingView: View {
    var onDone: () -> Void

    @State private var page = 0

    private let steps = AppGuideContent.steps
    private var isLastPage: Bool { page == steps.count - 1 }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button(action: onDone) {
                    Text("Skip")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .opacity(isLastPage ? 0 : 1)
            }
            .padding(.horizontal, 24)
            .padding(.top, 16)
            .frame(height: 40)

            TabView(selection: $page) {
                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                    VStack(spacing: 28) {
                        Spacer()

                        step.illustration

                        VStack(spacing: 8) {
                            Text(step.title)
                                .font(.title3.weight(.bold))
                                .multilineTextAlignment(.center)

                            Text(step.body_)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                                .lineSpacing(3)
                        }
                        .padding(.horizontal, 32)

                        Spacer()
                        Spacer()
                    }
                    .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .animation(.easeInOut(duration: 0.25), value: page)
            #if DEBUG
            .onAppear {
                if let index = CommandLine.arguments.firstIndex(of: "-onboardingPage"),
                   CommandLine.arguments.count > index + 1,
                   let value = Int(CommandLine.arguments[index + 1]) {
                    page = value
                }
            }
            #endif

            HStack(spacing: 8) {
                ForEach(steps.indices, id: \.self) { index in
                    Capsule()
                        .fill(index == page ? Color.brand : Color.primary.opacity(0.15))
                        .frame(width: index == page ? 16 : 6, height: 6)
                        .animation(.easeOut(duration: 0.2), value: page)
                }
            }
            .padding(.bottom, 24)

            Button {
                if isLastPage {
                    onDone()
                } else {
                    withAnimation { page += 1 }
                }
            } label: {
                Text(isLastPage ? "Get started" : "Next")
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(Color.brand)
                    )
                    .foregroundStyle(.white)
            }
            .buttonStyle(PressableCardStyle())
            .padding(.horizontal, 24)
            .padding(.bottom, 24)
        }
        .background(Color(.systemBackground))
    }
}

#Preview {
    OnboardingView(onDone: {})
}
