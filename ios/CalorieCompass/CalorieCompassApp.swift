//
//  CalorieCompassApp.swift
//  MacroMesh
//
//  Created for Phase 2A by Peter 🧠
//
import SwiftUI

@main
struct CalorieCompassApp: App {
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
        return UserDefaults(suiteName: "macroMesh.onboarding.test.\(UUID())")
        #else
        return nil
        #endif
    }()
}
