// ProfileView.swift
// MacroMesh iOS - Phase 5 native profile and account status
// Native Profile with backend fetch/edit/confirm, robust states
import AuthenticationServices
import Charts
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
    @State private var profile: ProfileData? = nil
    @State private var loading = false
    @State private var error: String? = nil
    @State private var editing = false
    @State private var saveError: String? = nil
    @State private var dirtyProfile: ProfileData? = nil
    @State private var saving = false
    @State private var showConfirmSave = false
    @State private var showSuccess = false
    @State private var showGoalWizard = false
    @State private var showWeightSheet = false
    @State private var analytics: AnalyticsResponse?
    @State private var dashboard: DashboardResponse?
    @State private var weightEntries: WeightEntriesResponse?
    @State private var profileActionMessage: String?
    @State private var showWeeklyReport = false
    @State private var showReminders = false
    @State private var showPrivacyAbout = false
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @State private var showAIConsent = false
    @FocusState private var focusedProfileField: Bool
    private let stabilityReporter = ConsoleStabilityReporter()

    var body: some View {
        NavigationStack {
            ZStack {
                MacroMeshTokens.groupedBackground.ignoresSafeArea()
                if loading && profile == nil {
                    VStack(spacing: 12) {
                        ProgressView()
                        Text("Preparing your profile…")
                            .font(.headline)
                            .foregroundStyle(MacroMeshTokens.textPrimary)
                        Text("MacroMesh is loading your guest defaults.")
                            .font(.caption)
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                    .padding()
                } else if let error = error {
                    ProfileFallbackView(message: profileFallbackMessage(error), retry: loadProfile)
                } else if profile == nil {
                    ProfileFallbackView(message: "We couldn’t load Profile yet. Your guest session is safe — try again.", retry: loadProfile)
                } else if editing {
                    ScrollView {
                        ProfileEditorCard(
                            profile: $dirtyProfile,
                            saveError: saveError,
                            saving: saving,
                            onCancel: {
                                focusedProfileField = false
                                editing = false
                                dirtyProfile = profile
                            },
                            onSave: {
                                focusedProfileField = false
                                showConfirmSave = true
                            }
                        )
                        .padding(MacroMeshTokens.Space.md)
                    }
                    .macroMeshTabBarSpacer()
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
                        onWeeklyReport: { showWeeklyReport = true },
                        onCustomFoods: { NotificationCenter.default.post(name: .macroMeshOpenLogTab, object: nil) },
                        onReminders: { showReminders = true },
                        onPrivacyAbout: { showPrivacyAbout = true },
                        onEditProfile: {
                            dirtyProfile = profile
                            editing = true
                        },
                        accountRows: {
                            AccountSignInEntryPoint(
                                authSession: sessionStore.state.authSession,
                                onSessionChanged: sessionStore.refresh
                            )
                            if sessionStore.state.authSession.isSignedIn {
                                AccountStatusSection(response: sessionStore.state.sessionResponse)
                                SessionAndPrivacyNote()
                            } else {
                                GuestProfileNote()
                            }
                            if let profileActionMessage {
                                Text(profileActionMessage)
                                    .font(.footnote)
                                    .foregroundStyle(MacroMeshTokens.textSecondary)
                            }
                            if showSuccess {
                                Text("Profile updated! Save confirmed.")
                                    .foregroundStyle(MacroMeshTokens.verified)
                            }
                        },
                        privacyRows: {
                            Toggle("AI meal logging", isOn: Binding(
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
                }
            }
            .navigationTitle("Profile")
            .alert("Allow AI meal logging?", isPresented: $showAIConsent) {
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
                loadProfile()
                loadGrowthData()
            }
            .onChange(of: sessionStore.state.authSession.userId) { _, userID in
                guard userID != nil else { return }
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
            .sheet(isPresented: $showWeeklyReport) {
                WeeklyReportSheet(analytics: analytics, dashboard: dashboard, weightEntries: weightEntries)
            }
            .sheet(isPresented: $showReminders) {
                RemindersEntrySheet()
            }
            .sheet(isPresented: $showPrivacyAbout) {
                PrivacyAboutSheet(isGuest: sessionStore.state.authSession.isGuest)
            }
            .alert(isPresented: $showConfirmSave) {
                Alert(
                    title: Text("Confirm save?"),
                    message: Text("Save changes to your profile?"),
                    primaryButton: .destructive(Text("Save")) {
                        saveProfile()
                    },
                    secondaryButton: .cancel() {
                        showConfirmSave = false
                    }
                )
            }
        }
    }

    private func loadProfile() {
        loading = true; error = nil
        BackendService.fetchProfile { result in
            DispatchQueue.main.async {
                loading = false
                switch result {
                case .success(let raw):
                    profile = raw; dirtyProfile = raw
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Profile", message: err.localizedDescription))
                    error = err.localizedDescription
                }
            }
        }
    }

    private func loadGrowthData() {
        BackendService.fetchAnalytics { result in
            DispatchQueue.main.async {
                if case .success(let response) = result {
                    analytics = response
                }
            }
        }
        BackendService.fetchWeightEntries { result in
            DispatchQueue.main.async {
                if case .success(let response) = result {
                    weightEntries = response
                }
            }
        }

        BackendService.fetchDashboard { result in
            DispatchQueue.main.async {
                if case .success(let response) = result {
                    dashboard = response
                }
            }
        }
    }

    private func profileFallbackMessage(_ error: String) -> String {
        if error.localizedCaseInsensitiveContains("profile") || error.localizedCaseInsensitiveContains("no data") {
            return "We couldn’t load Profile details yet. Guest defaults are still available — reload in a moment."
        }
        return "We couldn’t refresh Profile yet. Nothing was changed — check your connection and try again."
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
                saving = false; showConfirmSave = false
                switch result {
                case .success(let saved):
                    profile = saved; editing = false; showSuccess = true
                    NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { showSuccess = false }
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
        profileActionMessage = "Saving goal setup..."
        BackendService.saveProfile(candidate) { saveResult in
            DispatchQueue.main.async {
                saving = false
                switch saveResult {
                case .success(let saved):
                    profile = saved
                    dirtyProfile = saved
                    UserDefaults.standard.set(result.sex, forKey: OnboardingState.sexKey)
                    NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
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
        profileActionMessage = "Saving weight..."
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
        VStack(spacing: 14) {
            Image(systemName: "person.crop.circle")
                .font(.largeTitle)
                .foregroundColor(.accentColor)
            Text("Guest profile")
                .font(.title3)
                .fontWeight(.semibold)
            Text(message)
                .font(.subheadline)
                .foregroundColor(MacroMeshTheme.muted)
                .multilineTextAlignment(.center)
            Button("Reload profile", action: retry)
                .buttonStyle(PrimaryCTAButtonStyle())
        }
        .padding(20)
        .frame(maxWidth: .infinity)
        .background(MacroMeshTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .padding()
    }
}

struct GuestProfileNote: View {
    var body: some View {
        Text("You can keep using MacroMesh as a guest. Edit Profile lets you tune local defaults without changing sign-in or account settings.")
            .font(.footnote)
            .foregroundColor(MacroMeshTheme.muted)
            .padding(.top, 4)
    }
}

extension String {
    var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    var nilIfBlankForTesting: String? { nilIfBlank }
}
