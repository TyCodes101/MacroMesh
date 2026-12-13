import SwiftUI

@main
struct MacroMeshApp: App {
    @StateObject private var apiClient = APIClient()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(apiClient)
        }
    }
}
