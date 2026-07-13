import Foundation
import SwiftData

/// One SwiftData store in the App Group container, shared between the
/// app and the share extension so "share to Soonish" lands on the
/// same shelf the app reads.
enum SharedStore {
    static let appGroupID = "group.com.soonish.app"

    static let container: ModelContainer = {
        let schema = Schema([ShelfCategory.self, WantItem.self])
        do {
            let config = ModelConfiguration(
                "Soonish",
                schema: schema,
                groupContainer: .identifier(appGroupID)
            )
            return try ModelContainer(for: schema, configurations: [config])
        } catch {
            // Missing entitlement or container: fall back to a local
            // store instead of crashing. Sharing just won't sync.
            let config = ModelConfiguration("Soonish", schema: schema)
            do {
                return try ModelContainer(for: schema, configurations: [config])
            } catch {
                fatalError("Could not create any model container: \(error)")
            }
        }
    }()
}
