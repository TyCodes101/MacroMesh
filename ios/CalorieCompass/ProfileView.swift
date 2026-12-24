import AuthenticationServices
import Foundation
import SwiftUI

struct ProfileData: Codable, Equatable {
    var name: String
    var age: Int?
    var heightCm: Int?
    var weightLbs: Double?
    var goal: String?
    var activityLevel: String?
    var dailyCalorieGoal: Int?
    var proteinGoal: Int?
    var nutritionPreferences: String?
    var hasPersonalTargets: Bool? = nil
}

struct ProfileView: View {
    @EnvironmentObject private var sessionStore: SessionStore
    /// The account the values on screen belong to.
    @State private var loadedUserID: String?
    @State private var profile: ProfileData? = nil
    @State private var loading = false
    @State private var error: String? = nil
    @State private var editing = false
    @State private var saveError: String? = nil
    @State private var dirtyProfile: ProfileData? = nil
    @State private var saving = false
    @State private var showGoalWizard = false
    @State private var showWeightSheet = false
    @State private var analytics: AnalyticsResponse?
    @State private var dashboard: DashboardResponse?
    @State private var weightEntries: WeightEntriesResponse?
    @State private var profileActionMessage: String?
    @State private var showReminders = false
    @State private var showPrivacyAbout = false
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @State private var showAIConsent = false
    private let stabilityReporter = ConsoleStabilityReporter()

    var body: some View {
        NavigationStack {
            ZStack {
                MacroMeshTokens.groupedBackground.ignoresSafeArea()
                if loading && profile == nil {
                    ProgressView("Loading Profile")
                } else if let error, profile == nil {
                    ProfileFallbackView(message: error, retry: loadProfile)
                } else if profile == nil {
                    ProfileFallbackView(message: "We couldn’t load Profile.", retry: loadProfile)
                } else {
                    ProfileDashboardView(
                        model: ProfileDashboardModel.build(
                            profile: profile,
                            isGuest: sessionStore.state.authSession.isGuest,
                            analytics: analytics,
                            dashboard: dashboard,
                            weightEntries: weightEntries
                        ),
                        onUpdateGoals: { showGoalWizard = true },
                        onLogWeight: { showWeightSheet = true },
                        onCustomFoods: { LogHandoff.shared.send(.tool(.customFood)) },
                        onReminders: { showReminders = true },
                        onPrivacyAbout: { showPrivacyAbout = true },
                        onEditProfile: {
                            dirtyProfile = profile
                            saveError = nil
                            editing = true
                        },
                        accountRows: {
                            AccountSignInEntryPoint(
                                authSession: sessionStore.state.authSession,
                                onSessionChanged: sessionStore.refresh
                            )
                        },
                        privacyRows: {
                            Toggle("AI logging", isOn: Binding(
                                get: { aiConsent.canSend },
                                set: { enabled in
                                    if enabled {
                                        showAIConsent = true
                                    } else {
                                        aiConsent = .denied
                                        Telemetry.shared.record(.consent, ["granted": .flag(false)])
                                    }
                                }
                            ))
                        }
                    )
                    .macroMeshTabBarSpacer()
                    // The rows that start these are all over the page, so the answer shows wherever it is scrolled to.
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if let profileActionMessage {
                            NoticeBox { Text(profileActionMessage).font(.mm(.subheadline)) }
                                .padding(.horizontal, MacroMeshTokens.margin)
                                .padding(.vertical, 8)
                                .background(MacroMeshTokens.background)
                        }
                    }
                }
            }
            .task(id: profileActionMessage) {
                guard let message = profileActionMessage else { return }
                UIAccessibility.post(notification: .announcement, argument: message)
                // "Saving…" stays until its result replaces it. A result leaves once there was time to read it.
                guard !message.hasSuffix("…") else { return }
                try? await Task.sleep(for: .seconds(message.count < 40 ? 4 : 10))
                if !Task.isCancelled { profileActionMessage = nil }
            }
            .navigationTitle("Profile")
            .sheet(isPresented: $editing) {
                ProfileEditorSheet(
                    profile: $dirtyProfile,
                    saveError: saveError,
                    saving: saving,
                    onCancel: { editing = false },
                    onSave: saveProfile
                )
            }
            .alert("Allow AI logging?", isPresented: $showAIConsent) {
                Button("Allow AI logging") {
                    aiConsent = .granted
                    Telemetry.shared.record(.consent, ["granted": .flag(true)])
                }
                Button("Not now", role: .cancel) {
                    aiConsent = .denied
                    Telemetry.shared.record(.consent, ["granted": .flag(false)])
                }
            } message: {
                Text(AIMealLoggingConsent.disclosure)
            }
            .onAppear {
                loadedUserID = sessionStore.state.authSession.userId ?? loadedUserID
                loadProfile()
                loadGrowthData()
            }
            .onChange(of: sessionStore.state.authSession.userId) { _, userID in
                guard let userID else { return }
                if let loadedUserID, loadedUserID != userID {
                    // Another account: its screen must never start with the last person's numbers.
                    profile = nil
                    dirtyProfile = nil
                    analytics = nil
                    dashboard = nil
                    weightEntries = nil
                    editing = false
                    showGoalWizard = false
                    showWeightSheet = false
                }
                loadedUserID = userID
                loadProfile()
                loadGrowthData()
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshTargetsChanged)) { note in
                // The weekly check-in changed the targets. Saving the profile sends all of it back, so an old copy
                // here would undo that.
                guard profile != nil, note.userInfo?["profileSaved"] as? Bool != true else { return }
                loadProfile()
                loadGrowthData()
            }
            .scrollDismissesKeyboard(.interactively)
            .sheet(isPresented: $showGoalWizard) {
                GoalSetupWizardSheet(profile: profile) { result in
                    applyGoalSetup(result)
                }
            }
            .sheet(isPresented: $showWeightSheet) {
                WeightEntrySheet(weightEntries: weightEntries, latestWeight: weightEntries?.trend.latestWeightLbs ?? profile?.weightLbs) { weight in
                    logWeight(weight)
                }
            }
            .sheet(isPresented: $showReminders) {
                RemindersEntrySheet()
            }
            .sheet(isPresented: $showPrivacyAbout) {
                PrivacyAboutSheet(isGuest: sessionStore.state.authSession.isGuest)
            }
        }
    }

    private func loadProfile() {
        let recovering = error != nil
        loading = true; error = nil
        let userID = loadedUserID
        BackendService.fetchProfile { result in
            DispatchQueue.main.async {
                guard userID == loadedUserID else { return }
                loading = false
                switch result {
                case .success(let raw):
                    profile = raw
                    // Coming back to the tab reloads the profile. Don't wipe what is being typed.
                    if !editing { dirtyProfile = raw }
                    if recovering { profileActionMessage = nil }
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Profile", message: err.localizedDescription))
                    error = err.localizedDescription
                    if profile != nil {
                        profileActionMessage = RetryCopy.nonDestructiveFailure(action: "refresh your profile", error: err)
                    }
                }
            }
        }
    }

    private func loadGrowthData() {
        let userID = loadedUserID
        BackendService.fetchGrowthData { summary, result in
            DispatchQueue.main.async {
                guard userID == loadedUserID else { return }
                if let summary { analytics = summary }
                if case .success(let response) = result {
                    weightEntries = response
                }
            }
        }

        BackendService.fetchDashboard { result in
            DispatchQueue.main.async {
                if userID == loadedUserID, case .success(let response) = result {
                    dashboard = response
                }
            }
        }
    }

    private func saveProfile() {
        saving = true; saveError = nil
        guard let candidate = dirtyProfile else {
            saving = false
            saveError = "Profile changes are unavailable. Reload and try again."
            return
        }
        BackendService.saveProfile(candidate) { result in
            DispatchQueue.main.async {
                saving = false
                switch result {
                case .success(let saved):
                    profile = saved; editing = false
                    profileActionMessage = "Profile updated."
                    NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil, userInfo: ["profileSaved": true])
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Profile", message: err.localizedDescription))
                    saveError = RetryCopy.nonDestructiveFailure(action: "save your profile", error: err)
                }
            }
        }
    }

    private func applyGoalSetup(_ result: GoalSetupResult) {
        let candidate = result.applying(to: profile)
        dirtyProfile = candidate
        saving = true
        profileActionMessage = "Saving goals…"
        BackendService.saveProfile(candidate) { saveResult in
            DispatchQueue.main.async {
                saving = false
                switch saveResult {
                case .success(let saved):
                    profile = saved
                    dirtyProfile = saved
                    UserDefaults.standard.set(result.sex, forKey: OnboardingState.sexKey)
                    NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil, userInfo: ["profileSaved": true])
                    profileActionMessage = "Goals updated."
                    loadGrowthData()
                case .failure(let error):
                    sessionStore.apply(error)
                    profileActionMessage = RetryCopy.nonDestructiveFailure(action: "save your goals", error: error)
                }
            }
        }
    }

    private func logWeight(_ weight: Double) {
        profileActionMessage = "Saving weight…"
        BackendService.createWeightEntry(weightLbs: weight) { result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    profile?.weightLbs = weight
                    dirtyProfile = profile
                    profileActionMessage = "Weight logged."
                    loadGrowthData()
                case .failure(let error):
                    sessionStore.apply(error)
                    profileActionMessage = RetryCopy.nonDestructiveFailure(action: "save that weight", error: error)
                }
            }
        }
    }
}

struct ProfileFallbackView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        EmptyStateCard(title: "Profile unavailable", message: message, buttonTitle: "Try again", action: retry)
            .padding(MacroMeshTokens.margin)
    }
}

extension String {
    var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    var nilIfBlankForTesting: String? { nilIfBlank }
}
