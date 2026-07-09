import SwiftUI
import SwiftData

@main
struct SoonishApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
        }
        .modelContainer(for: [ShelfCategory.self, WantItem.self])
    }
}
