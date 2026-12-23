import SwiftUI

@main
struct MacroMeshApp: App {
    static let ageEligibilityKey = "macroMesh.ageEligibilityConfirmed"
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    init() {
        MacroMeshFont.register()
    }

    var body: some Scene {
        WindowGroup {
            AgeEligibilityView()
                .font(.mm(.body))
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
            // Scrolls only when large text makes it taller than the phone, so the answers can always be reached.
            ViewThatFits(in: .vertical) {
                question
                ScrollView { question }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(MacroMeshTokens.background)
        }
    }

    private var question: some View {
        VStack(alignment: .leading, spacing: 16) {
            MacroMeshBrandMark(size: 56).accessibilityHidden(true)
            Text("Are you 13 or older?").font(.mm(.largeTitle, .bold))
            Text("MacroMesh is available to people ages 13 and up. Your answer stays on this device.")
            if declined {
                Text("You must be at least 13 to use MacroMesh. You can close the app now.")
                Button("Back") { declined = false }.buttonStyle(TextButtonStyle())
            } else {
                Button("Yes, I’m 13 or older") {
                    eligible = true
                    AppErrorReporter.shared.start()
                    CrashReporting.configure(consent: UserDefaults.standard.bool(forKey: AppErrorReporter.preferenceKey))
                }
                    .buttonStyle(PrimaryCTAButtonStyle())
                Button("No, I’m under 13") { declined = true }.buttonStyle(TextButtonStyle(fullWidth: true))
            }
        }
        .foregroundStyle(MacroMeshTokens.textPrimary)
        .tint(MacroMeshTokens.accent)
        .frame(maxWidth: 420, alignment: .leading)
        .padding(MacroMeshTokens.margin)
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
