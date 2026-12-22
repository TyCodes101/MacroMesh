import SwiftUI

enum MainTab: Hashable {
    case today
    case log
    case history
    case progress
    case profile
}

extension Notification.Name {
    static let macroMeshOpenLogTab = Notification.Name("macroMeshOpenLogTab")
    static let macroMeshOpenHistoryTab = Notification.Name("macroMeshOpenHistoryTab")
    /// A request is waiting in `LogHandoff`.
    static let macroMeshLogRequested = Notification.Name("macroMeshLogRequested")
    static let macroMeshReminderOpened = Notification.Name("macroMeshReminderOpened")
    static let macroMeshTargetsChanged = Notification.Name("macroMeshTargetsChanged")
}

struct ContentView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var sessionStore = SessionStore()
    @State private var selectedTab: MainTab = .today
    @State private var completedSaveCount = 0
    @State private var showMealSaveConfirmation = false
    @State private var showSessionPill = true
    @State private var dataOwnerID: String?
    @AppStorage(OnboardingState.completionKey) private var onboardingVersion = 0
    @AppStorage(OnboardingState.exampleKey) private var showLogExamples = false
    @AppStorage(OnboardingState.pendingKey) private var pendingGoalData: Data?
    @State private var checkedProfile: ProfileData?
    @State private var showingSetup = false
    @State private var sessionTargetPreview: GoalTargets?
    @State private var retryingTargets = false
    @State private var targetRetryMessage: String?

    private var pendingGoals: PendingGoalSetup? {
        guard let pendingGoalData,
              let pending = try? JSONDecoder().decode(PendingGoalSetup.self, from: pendingGoalData),
              pending.owner == sessionStore.state.authSession.userId else { return nil }
        return pending
    }

    private var canOpenSetup: Bool {
        guard let checkedProfile, pendingGoals == nil else { return false }
        return OnboardingState.needsTargets(profile: checkedProfile, arguments: ProcessInfo.processInfo.arguments)
    }

    var body: some View {
        ZStack(alignment: .top) {
            MacroMeshScreen {
                TabView(selection: $selectedTab) {
                    DashboardView(localTargets: pendingGoals?.targets ?? sessionTargetPreview,
                        openSetup: canOpenSetup ? { showingSetup = true } : nil,
                        retryTargets: pendingGoals != nil ? retryLocalTargets : nil,
                        retryingTargets: retryingTargets, targetRetryMessage: targetRetryMessage,
                        sessionStatus: showSessionPill ? sessionStore.state.banner : nil,
                        dismissSessionStatus: { showSessionPill = false },
                        showMealSaveConfirmation: showMealSaveConfirmation)
                        .id(dataOwnerID)
                        .tabItem { Label("Today", systemImage: "house") }
                        .tag(MainTab.today)
                    LogChatView(showingOnboarding: showingSetup) { opensToday in
                        completedSaveCount += 1
                        showMealSaveConfirmation = true
                        if opensToday { selectedTab = .today }
                    }
                        .id(dataOwnerID)
                        .tabItem { Label("Log", systemImage: "plus.bubble") }
                        .tag(MainTab.log)
                    HistoryView()
                        .id(dataOwnerID)
                        .tabItem { Label("History", systemImage: "clock") }
                        .tag(MainTab.history)
                    ProgressScreenView()
                        .id(dataOwnerID)
                        .tabItem { Label("Progress", systemImage: "chart.bar") }
                        .tag(MainTab.progress)
                    ProfileView()
                        .tabItem { Label("Profile", systemImage: "person") }
                        .tag(MainTab.profile)
                }
                .tint(MacroMeshTokens.accent)
            }

        }
        .environmentObject(sessionStore)
        .sensoryFeedback(.success, trigger: completedSaveCount)
        .task(id: completedSaveCount) {
            guard completedSaveCount > 0 else { return }
            do { try await Task.sleep(for: .seconds(5)) }
            catch { return }
            showMealSaveConfirmation = false
        }
        .fullScreenCover(isPresented: $showingSetup) {
            if let checkedProfile {
                FirstRunSetup(profile: checkedProfile, save: saveTargets, onComplete: finishSetup, onSkip: { step in
                    Telemetry.shared.record(.setupSkipped, ["atStep": .text(step.rawValue)])
                    onboardingVersion = OnboardingState.version
                    showingSetup = false
                    selectedTab = .today
                })
            }
        }
        .onAppear {
            if #unavailable(iOS 26) { configureTabBarAppearance() }
            sessionStore.refresh()
            openReminder()
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            if phase == .active {
                MealReminderScheduler.shared.refreshMeals()
                recordUsageOpen()
                AdaptiveTargetsSync.shared.runOnForeground()
            }
            if phase == .background { Telemetry.shared.background() }
        }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) }
                catch { return }
                Telemetry.shared.flush()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshReminderOpened)) { _ in openReminder() }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
            MealReminderScheduler.shared.refreshMeals()
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealsDidChange)) { _ in
            MealReminderScheduler.shared.refreshMeals()
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshTargetsChanged)) { notification in
            sessionTargetPreview = nil
            // A Health import or weekly refresh is not confirmation of an unsent profile edit.
            if pendingGoals != nil && notification.userInfo?["profileSaved"] as? Bool == true {
                pendingGoalData = nil
            }
            loadSetupProfile()
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshOpenLogTab)) { _ in
            selectedTab = .log
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshLogRequested)) { _ in
            selectedTab = .log
        }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshOpenHistoryTab)) { _ in
            selectedTab = .history
        }
        .onChange(of: sessionStore.state) { _, state in
            if let userID = state.authSession.userId {
                if dataOwnerID != userID {
                    showMealSaveConfirmation = false
                    checkedProfile = nil
                    sessionTargetPreview = nil
                    targetRetryMessage = nil
                }
                dataOwnerID = userID
                MealReminderScheduler.shared.prepareOwner(userID)
                HealthSyncStore.shared.prepareOwner(userID)
                loadSetupProfile()
                if scenePhase == .active { recordUsageOpen() }
            }
            showSessionPill = true
        }
    }

    private func recordUsageOpen() {
        switch sessionStore.state {
        case .guest: Telemetry.shared.recordOpen(mode: "guest")
        case .authenticated: Telemetry.shared.recordOpen(mode: "account")
        default: break
        }
    }

    private func loadSetupProfile() {
        let arguments = ProcessInfo.processInfo.arguments
        guard !arguments.contains("--macromesh-ui-testing"), !arguments.contains("--macromesh-skip-onboarding"),
              let userID = sessionStore.state.authSession.userId else { return }
        BackendService.fetchProfile { response in
            DispatchQueue.main.async {
                guard sessionStore.state.authSession.userId == userID, case .success(let profile) = response else { return }
                checkedProfile = profile
                if case .guest = sessionStore.state, pendingGoals == nil,
                   OnboardingState.shouldShow(completedVersion: onboardingVersion, profile: profile, arguments: arguments) {
                    showingSetup = true
                }
            }
        }
    }

    private func saveTargets(_ result: GoalSetupResult, completion: @escaping (Result<ProfileData, Error>) -> Void) {
        BackendService.saveProfile(result.applying(to: checkedProfile)) { response in
            DispatchQueue.main.async { completion(response) }
        }
    }

    private func finishSetup(_ result: GoalSetupResult, saved: Bool) {
        guard let owner = sessionStore.state.authSession.userId else { return }
        let candidate = result.applying(to: checkedProfile)
        if saved {
            checkedProfile = candidate
            pendingGoalData = nil
            sessionTargetPreview = result.targets
            NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
        } else {
            pendingGoalData = try? JSONEncoder().encode(PendingGoalSetup(owner: owner, candidate: candidate, targets: result.targets))
        }
        (OnboardingSimulation.defaults ?? .standard).set(result.sex, forKey: OnboardingState.sexKey)
        let goal = switch result.goal {
        case "LOSE_WEIGHT": "lose"
        case "GAIN_MUSCLE": "gain"
        default: "maintain"
        }
        Telemetry.shared.record(.setupStep, ["step": .text(OnboardingStep.reminders.rawValue)])
        Telemetry.shared.record(.setupCompleted, ["goal": .text(goal),
            "remindersOn": .flag(!MealReminderScheduler.shared.settings.enabled.isDisjoint(with: ReminderSlot.meals))])
        onboardingVersion = OnboardingState.version
        showLogExamples = true
        showingSetup = false
        selectedTab = .log
    }

    private func retryLocalTargets() {
        guard let pending = pendingGoals, !retryingTargets else { return }
        retryingTargets = true
        targetRetryMessage = nil
        BackendService.saveProfile(pending.candidate) { response in
            DispatchQueue.main.async {
                retryingTargets = false
                guard pendingGoals == pending else { return }
                switch response {
                case .success(let profile):
                    checkedProfile = profile
                    sessionTargetPreview = pending.targets
                    pendingGoalData = nil
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                case .failure(let error):
                    targetRetryMessage = RetryCopy.nonDestructiveFailure(action: "save your goals", error: error)
                }
            }
        }
    }

    private func openReminder() {
        guard let slot = MealReminderScheduler.shared.takeDestination() else { return }
        if slot == .weighIn {
            selectedTab = .profile
        } else {
            selectedTab = .log
            NotificationCenter.default.post(name: .macroMeshOpenLogTab, object: nil)
        }
    }

    private func configureTabBarAppearance() {
        let appearance = UITabBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.035, green: 0.07, blue: 0.08, alpha: 0.98)
                : UIColor(red: 0.98, green: 0.99, blue: 0.98, alpha: 0.98)
        }
        appearance.shadowColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor.white.withAlphaComponent(0.08)
                : UIColor.black.withAlphaComponent(0.08)
        }
        appearance.stackedLayoutAppearance.selected.iconColor = MacroMeshTokens.accentUIColor
        appearance.stackedLayoutAppearance.selected.titleTextAttributes = [.foregroundColor: MacroMeshTokens.accentUIColor]
        appearance.stackedLayoutAppearance.normal.iconColor = .secondaryLabel
        appearance.stackedLayoutAppearance.normal.titleTextAttributes = [.foregroundColor: UIColor.secondaryLabel]
        UITabBar.appearance().standardAppearance = appearance
        UITabBar.appearance().scrollEdgeAppearance = appearance
    }
}

#Preview {
    ContentView()
}
