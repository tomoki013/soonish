import SwiftUI

/// Fixed bottom navigation. Not floating, icons only,
/// subtle material background with a thin top border.
struct BottomNavigationView: View {
    @Binding var selectedTab: MainTab
    var onAdd: () -> Void

    var body: some View {
        HStack {
            tabButton(.shelf, systemImage: "square.grid.2x2", label: String(localized: "Shelves"))

            Spacer()

            Button(action: onAdd) {
                Image(systemName: "plus")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Color.primary)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(.quaternary))
            }
            .accessibilityLabel(Text("Keep"))

            Spacer()

            tabButton(.find, systemImage: "magnifyingglass", label: String(localized: "Find"))
        }
        .padding(.horizontal, 56)
        .padding(.vertical, 8)
        .background(.bar)
        .overlay(alignment: .top) {
            Divider()
        }
    }

    private func tabButton(_ tab: MainTab, systemImage: String, label: String) -> some View {
        Button {
            selectedTab = tab
        } label: {
            Image(systemName: systemImage)
                .font(.system(size: 20))
                .foregroundStyle(selectedTab == tab ? Color.primary : Color.secondary)
                .frame(width: 44, height: 44)
        }
        .accessibilityLabel(label)
    }
}
