import SwiftUI

@main
struct MacroMeshApp: App {
    static let ageEligibilityKey = "macroMesh.ageEligibilityConfirmed"
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            AgeEligibilityView()
                .defaultAppStorage(OnboardingSimulation.defaults ?? .standard)
        }
    }
}

/// Keep session bootstrap, logging and foreground tasks behind the local age check.
private struct AgeEligibilityView: View {
    @AppStorage(MacroMeshApp.ageEligibilityKey) private var eligible = false
    @State private var declined = false

    var body: some View {
        if eligible || isUITest {
            ContentView()
        } else {
            VStack(alignment: .leading, spacing: 20) {
                Text("Are you 13 or older?").font(.largeTitle.bold())
                Text("MacroMesh is available to people ages 13 and up. Your answer stays on this device.")
                if declined {
                    Text("You must be at least 13 to use MacroMesh. You can close the app now.")
                    Button("Back") { declined = false }.frame(minHeight: 44)
                } else {
                    Button("Yes, I’m 13 or older") {
                        eligible = true
                        AppErrorReporter.shared.start()
                        CrashReporting.configure(consent: UserDefaults.standard.bool(forKey: AppErrorReporter.preferenceKey))
                    }
                        .buttonStyle(.borderedProminent)
                        .frame(minHeight: 44)
                    Button("No, I’m under 13") { declined = true }.frame(minHeight: 44)
                }
            }
            .frame(maxWidth: 420, alignment: .leading)
            .padding(28)
        }
    }

    private var isUITest: Bool {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        return !arguments.contains("--test-age-eligibility")
            && (OnboardingSimulation.defaults != nil || arguments.contains("--macromesh-ui-testing"))
        #else
        false
        #endif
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
