import SwiftUI
import SwiftData

enum MainTab {
    case shelf
    case find
}

struct RootView: View {
    @Environment(\.modelContext) private var modelContext
    @AppStorage("hasSeenOnboarding") private var hasSeenOnboarding = false
    @State private var showLaunch = true
    @State private var selectedTab: MainTab = .shelf
    @State private var isAddPresented = false
    @State private var showKeptToast = false

    var body: some View {
        ZStack {
            if hasSeenOnboarding {
                mainContent
            } else {
                OnboardingView {
                    withAnimation(.easeOut(duration: 0.3)) {
                        hasSeenOnboarding = true
                    }
                }
            }

            if showLaunch {
                LaunchView()
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .onAppear {
            SeedCategoryService.seedIfNeeded(context: modelContext)
            #if DEBUG
            DemoDataService.seedIfRequested(context: modelContext)
            if CommandLine.arguments.contains("-tabFind") {
                selectedTab = .find
            }
            if CommandLine.arguments.contains("-openAdd") {
                isAddPresented = true
            }
            #endif
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) {
                withAnimation(.easeOut(duration: 0.35)) {
                    showLaunch = false
                }
            }
        }
    }

    private var mainContent: some View {
        VStack(spacing: 0) {
            Group {
                switch selectedTab {
                case .shelf:
                    ShelfView()
                case .find:
                    FindView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .keptToast(isPresented: $showKeptToast)

            BottomNavigationView(selectedTab: $selectedTab) {
                isAddPresented = true
            }
        }
        .sheet(isPresented: $isAddPresented) {
            AddWantSheet {
                withAnimation(.easeOut(duration: 0.3)) {
                    showKeptToast = true
                }
            }
        }
    }
}

#Preview {
    RootView()
        .modelContainer(for: [ShelfCategory.self, WantItem.self], inMemory: true)
}
