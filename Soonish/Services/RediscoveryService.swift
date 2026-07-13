import Foundation

/// Picks a few saved wants to resurface each day — the "re-encounter"
/// at the heart of the app. Deterministic per day so the picks stay
/// stable all day, with a bias toward items you kept long ago.
enum RediscoveryService {
    static func todaysPicks(
        from items: [WantItem],
        count: Int = 3,
        date: Date = .now
    ) -> [WantItem] {
        guard !items.isEmpty else { return [] }

        let day = Calendar.current.ordinality(of: .day, in: .era, for: date) ?? 0
        var generator = SeededGenerator(seed: UInt64(day))

        let scored = items.map { item -> (item: WantItem, score: Double) in
            let ageInDays = max(0, date.timeIntervalSince(item.createdAt) / 86_400)
            // Up to 3x more likely once an item has rested for months.
            let forgottenBoost = min(3.0, 1.0 + ageInDays / 60.0)
            let luck = Double.random(in: 0...1, using: &generator)
            return (item, luck * forgottenBoost)
        }

        return scored
            .sorted { $0.score > $1.score }
            .prefix(count)
            .map(\.item)
    }
}

/// SplitMix64: tiny deterministic RNG so the daily picks don't reshuffle
/// every time the view re-renders.
private struct SeededGenerator: RandomNumberGenerator {
    private var state: UInt64

    init(seed: UInt64) {
        state = seed &+ 0x9E37_79B9_7F4A_7C15
    }

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
