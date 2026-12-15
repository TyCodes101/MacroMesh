import SwiftUI

@main
struct MacroMeshApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
                .defaultAppStorage(OnboardingSimulation.defaults ?? .standard)
        }
    }
}

enum OnboardingSimulation {
    static let defaults: UserDefaults? = {
        #if DEBUG
        guard ProcessInfo.processInfo.arguments.contains("--macromesh-onboarding-testing"),
              AppConfig.current.backendBaseURL.host == "127.0.0.1" else { return nil }
        let defaults = UserDefaults(suiteName: "macroMesh.onboarding.test.\(UUID())")
        // Only the localhost event-delivery test starts with an explicit opt-in.
        if ProcessInfo.processInfo.arguments.contains("--test-usage-opt-in") {
            defaults?.set(true, forKey: Telemetry.preferenceKey)
        }
        return defaults
        #else
        return nil
        #endif
    }()
}
