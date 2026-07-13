import SwiftUI

/// The four things worth knowing about Soonish, shared between the
/// first-launch walkthrough and the "How to use" page in Settings.
enum AppGuideContent {
    struct Step: Identifiable {
        let id: Int
        let title: LocalizedStringKey
        let body_: LocalizedStringKey
        let illustration: AnyView
    }

    static let steps: [Step] = [
        Step(id: 1, title: "guide.1.title", body_: "guide.1.body", illustration: AnyView(GuideIllustrations.ShareSheet())),
        Step(id: 2, title: "guide.2.title", body_: "guide.2.body", illustration: AnyView(GuideIllustrations.Reason())),
        Step(id: 3, title: "guide.3.title", body_: "guide.3.body", illustration: AnyView(GuideIllustrations.Rediscover())),
        Step(id: 4, title: "guide.4.title", body_: "guide.4.body", illustration: AnyView(GuideIllustrations.Done()))
    ]
}
