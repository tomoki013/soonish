import SwiftUI

/// Small hand-drawn-feeling mockups of the actual UI, built from plain
/// shapes — no photos, no gradients, no sparkle. Each one previews the
/// screen the step is talking about, at a glance.
enum GuideIllustrations {
    /// Step 1: share sheet with Soonish picked, then the quick-add card behind it.
    struct ShareSheet: View {
        var body: some View {
            IllustrationCard(tint: .sky) {
                VStack(spacing: 14) {
                    Capsule()
                        .fill(Color.primary.opacity(0.15))
                        .frame(width: 34, height: 4)

                    HStack(spacing: 10) {
                        ForEach(0..<4) { index in
                            appIcon(highlighted: index == 1)
                        }
                    }

                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.tertiary)

                    miniForm
                }
                .padding(16)
            }
        }

        private func appIcon(highlighted: Bool) -> some View {
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(highlighted ? ShelfColor.sky.accent : Color.primary.opacity(0.08))
                .frame(width: 34, height: 34)
                .overlay {
                    if highlighted {
                        Image(systemName: "tray.and.arrow.down.fill")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                }
        }

        private var miniForm: some View {
            VStack(alignment: .leading, spacing: 8) {
                RoundedRectangle(cornerRadius: 4)
                    .fill(Color.primary.opacity(0.7))
                    .frame(width: 92, height: 7)

                HStack(spacing: 5) {
                    chip(width: 40, filled: false)
                    chip(width: 30, filled: true)
                    chip(width: 34, filled: false)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color(.secondarySystemGroupedBackground))
            )
        }

        private func chip(width: CGFloat, filled: Bool) -> some View {
            Capsule()
                .fill(filled ? ShelfColor.sky.accent.opacity(0.25) : Color.primary.opacity(0.06))
                .frame(width: width, height: 16)
        }
    }

    /// Step 2: a reason typed in, with preset chips beside it.
    struct Reason: View {
        var body: some View {
            IllustrationCard(tint: .amber) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 6) {
                        pill(width: 58, filled: false)
                        pill(width: 44, filled: true)
                    }
                    HStack(spacing: 6) {
                        pill(width: 50, filled: false)
                        pill(width: 40, filled: false)
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Color.primary.opacity(0.55))
                            .frame(width: 128, height: 6)
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Color.primary.opacity(0.25))
                            .frame(width: 72, height: 6)
                    }
                    .padding(.top, 4)
                }
                .padding(20)
            }
        }

        private func pill(width: CGFloat, filled: Bool) -> some View {
            Capsule()
                .fill(filled ? ShelfColor.amber.accent.opacity(0.3) : Color.primary.opacity(0.06))
                .overlay(
                    Capsule().strokeBorder(
                        filled ? ShelfColor.amber.accent.opacity(0.5) : .clear,
                        lineWidth: 1
                    )
                )
                .frame(width: width, height: 22)
        }
    }

    /// Step 3: the daily hero card, mid-swipe, with the shelf grid underneath.
    struct Rediscover: View {
        var body: some View {
            IllustrationCard(tint: .mint) {
                VStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 8) {
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Color.primary.opacity(0.5))
                            .frame(width: 110, height: 6)
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Color.primary.opacity(0.28))
                            .frame(width: 76, height: 6)
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(ShelfColor.mint.color.opacity(0.7))
                    )

                    HStack(spacing: 5) {
                        Circle().fill(Color.brand).frame(width: 5, height: 5)
                        Circle().fill(Color.primary.opacity(0.15)).frame(width: 5, height: 5)
                        Circle().fill(Color.primary.opacity(0.15)).frame(width: 5, height: 5)
                    }

                    HStack(spacing: 6) {
                        tile(.sky)
                        tile(.rose)
                        tile(.amber)
                        tile(.lavender)
                    }
                }
                .padding(16)
            }
        }

        private func tile(_ color: ShelfColor) -> some View {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(color.color)
                .frame(width: 32, height: 24)
        }
    }

    /// Step 4: the two closing actions, done or put away.
    struct Done: View {
        var body: some View {
            IllustrationCard(tint: .rose) {
                VStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Color.primary.opacity(0.5))
                            .frame(width: 96, height: 6)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)

                    HStack(spacing: 10) {
                        actionButton(
                            icon: "checkmark",
                            label: 46,
                            fill: Color(red: 0.30, green: 0.62, blue: 0.34)
                        )
                        actionButton(
                            icon: "archivebox",
                            label: 54,
                            fill: Color.primary.opacity(0.25)
                        )
                    }
                }
                .padding(20)
            }
        }

        private func actionButton(icon: String, label: CGFloat, fill: Color) -> some View {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 11, weight: .bold))
                RoundedRectangle(cornerRadius: 3)
                    .frame(width: label, height: 6)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Capsule().fill(fill))
        }
    }
}

/// Shared frame for every illustration: fixed size, one flat tint, no shadow.
private struct IllustrationCard<Content: View>: View {
    let tint: ShelfColor
    @ViewBuilder var content: Content

    var body: some View {
        content
            .frame(width: 260, height: 168)
            .background(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(tint.color.opacity(0.28))
            )
    }
}
