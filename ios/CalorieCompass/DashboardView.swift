import SwiftUI

enum MealCoach {
    // Work from Today summaries already on the device. Only suggest a single trusted portion.
    static func suggestion(caloriesLeft: Double, proteinLeft: Double, meals: [MealResponse]) -> String? {
        guard caloriesLeft > 0, proteinLeft >= 5 else { return nil }
        let candidates = meals.filter { meal in
            guard meal.itemCount == 1, meal.trustedCount == 1,
                  let name = meal.rawText, !name.isEmpty, name.count <= 48,
                  let calories = meal.totalCalories, let protein = meal.totalProtein else { return false }
            return calories > 0 && calories <= caloriesLeft && protein >= 5 && protein <= proteinLeft
        }
        guard let meal = candidates.max(by: { ($0.totalProtein ?? 0) < ($1.totalProtein ?? 0) }),
              let name = meal.rawText, let protein = meal.totalProtein, let calories = meal.totalCalories else { return nil }
        return "\(proteinLeft.displayWhole) g protein left. Repeating \(name) would add about \(protein.displayWhole) g for \(calories.displayWhole) cal."
    }
}

enum DashboardFreshness: Equatable {
    case current, refresh, newDay

    static func onReturn(lastLoadedAt: Date?, now: Date, calendar: Calendar = .current) -> DashboardFreshness {
        guard let lastLoadedAt else { return .current }
        guard calendar.isDate(lastLoadedAt, inSameDayAs: now) else { return .newDay }
        return now.timeIntervalSince(lastLoadedAt) >= 30 ? .refresh : .current
    }
}

struct DashboardInsight: Equatable {
    let title: String
    let message: String
    let icon: String
}

struct DashboardQuickAction: Equatable, Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let icon: String
    let launch: LogToolLaunch
}

struct DashboardV1Model: Equatable {
    let caloriesUsedText: String
    let calorieGoalText: String
    let remainingCaloriesText: String
    let proteinProgressText: String
    let primaryInsight: DashboardInsight
    let secondaryInsights: [DashboardInsight]
    let quickActions: [DashboardQuickAction]

    static func build(dashboard: DashboardResponse?, localTargets: GoalTargets? = nil) -> DashboardV1Model {
        let used = dashboard?.displayedCalories ?? 0
        let goal = localTargets.map { Double($0.dailyCalorieGoal) } ?? dashboard?.displayedGoalCalories ?? 2_000
        let remaining = max(goal - used, 0)
        let protein = dashboard?.displayedProtein ?? 0
        let proteinGoal = localTargets.map { Double($0.proteinGoal) } ?? dashboard?.displayedProteinGoal ?? 120
        let meals = dashboard?.mealCount ?? dashboard?.recentMeals?.count ?? 0

        let title = dashboard?.dailySummary?.title?.nilIfBlank ?? (used > 0 ? "Steady progress" : "Ready for your first log")
        let message = dashboard?.dailySummary?.description?.nilIfBlank ?? (used > 0 ? "Keep protein visible and review each serving before saving." : "Start with one meal to build today's picture.")

        let secondaryInsights = [
            DashboardInsight(title: "Protein", message: "\(format(protein))/\(format(proteinGoal)) g logged", icon: "bolt.heart.fill"),
            DashboardInsight(title: "Meals", message: meals == 1 ? "1 meal saved today" : "\(meals) meals saved today", icon: "fork.knife"),
            DashboardInsight(title: "Review", message: "Nothing logs until you confirm it.", icon: "checkmark.seal.fill")
        ]

        return DashboardV1Model(
            caloriesUsedText: "\(format(used)) cal",
            calorieGoalText: "\(format(goal)) goal",
            remainingCaloriesText: "\(format(remaining)) cal",
            proteinProgressText: "\(format(protein))/\(format(proteinGoal)) g",
            primaryInsight: DashboardInsight(title: title, message: message, icon: "sparkles"),
            secondaryInsights: secondaryInsights,
            quickActions: [
                DashboardQuickAction(id: "food-search", title: "Food Search", subtitle: "Find verified foods", icon: "magnifyingglass", launch: .foodSearch),
                DashboardQuickAction(id: "scan-barcode", title: "Scan Barcode", subtitle: "Use camera or UPC", icon: "barcode.viewfinder", launch: .barcodeCamera),
                DashboardQuickAction(id: "quick-add", title: "Quick Add", subtitle: "Calories and macros", icon: "plus.circle.fill", launch: .quickAdd),
                DashboardQuickAction(id: "scan-label", title: "Scan Label", subtitle: "OCR text capture", icon: "doc.text.viewfinder", launch: .nutritionLabel)
            ]
        )
    }

    private static func format(_ value: Double) -> String {
        value == floor(value) ? String(value.displayWhole) : String(format: "%.1f", value)
    }
}

struct DashboardView: View {
    var localTargets: GoalTargets? = nil
    var openSetup: (() -> Void)? = nil
    var retryTargets: (() -> Void)? = nil
    var retryingTargets = false
    var targetRetryMessage: String? = nil
    var sessionStatus: SessionBannerModel?
    var dismissSessionStatus: (() -> Void)?
    var showMealSaveConfirmation = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var sessionStore: SessionStore
    @State private var dashboard: DashboardResponse? = nil
    @State private var editingMeal: MealResponse?
    @State private var mealActionMessage: String?
    @State private var lastLoadedAt: Date?
    @State private var loadedUserID: String?
    private var sessionUserID: String? { sessionStore.state.sessionResponse?.user?.id }
    @State private var dashboardRequest: UUID?
    private var loading: Bool { dashboardRequest != nil }
    @State private var error: String? = nil
    private let stabilityReporter = ConsoleStabilityReporter()

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.lg) {
                    todayHeader
                    todayStatusLine
                    if loading && dashboard == nil {
                        calorieSummaryCard
                            .redacted(reason: .placeholder)
                            .accessibilityHidden(true)
                        ProgressView("Loading Today")
                    } else {
                        if let error {
                            MMInlineError(message: recoverableDashboardMessage(error), retry: loadDashboard)
                                .accessibilityIdentifier("today-recovery")
                        }
                        calorieSummaryCard
                        if let openSetup {
                            MMCard {
                                VStack(alignment: .leading, spacing: 12) {
                                    MMSectionHeader("Set your targets", subtitle: "Choose daily calorie and macro targets for you.")
                                    Button("Start setup", action: openSetup)
                                        .buttonStyle(MMSecondaryButton())
                                }
                            }
                        }
                        if let retryTargets {
                            MMCard {
                                VStack(alignment: .leading, spacing: 12) {
                                    Text(targetRetryMessage ?? "Your targets are on this iPhone. Try saving them to your profile again.")
                                    Button(retryingTargets ? "Saving targets…" : "Retry saving targets", action: retryTargets)
                                        .disabled(retryingTargets)
                                }
                            }
                        }
                        recentMealsSection
                        weeklyRecapSlot
                        streaksCard
                    }
                }
                .padding(.horizontal, MacroMeshTokens.Space.md)
                .padding(.vertical, MacroMeshTokens.Space.md)
            }
            .refreshable { loadDashboard() }
            .background(MacroMeshTokens.groupedBackground)
            .safeAreaInset(edge: .top, spacing: 0) {
                if showMealSaveConfirmation {
                    Label("Meal saved", systemImage: "checkmark.circle.fill")
                        .font(MacroMeshTokens.TypeStyle.callout.weight(.semibold))
                        .foregroundStyle(MacroMeshTokens.verified)
                        .padding(.horizontal, MacroMeshTokens.Space.md)
                        .padding(.vertical, MacroMeshTokens.Space.xs)
                        .background(MacroMeshTokens.surface, in: Capsule())
                        .padding(.bottom, MacroMeshTokens.Space.xs)
                        .frame(maxWidth: .infinity)
                        .background(MacroMeshTokens.groupedBackground)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { loggingDock }
            .toolbar(.hidden, for: .navigationBar)
            .onAppear {
                if loadedUserID != sessionUserID || (lastLoadedAt.map({ Date().timeIntervalSince($0) >= 30 }) ?? true) { loadDashboard() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { refreshAfterReturning() }
            }
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: DispatchQueue.main)) { _ in
                if scenePhase == .active { refreshAfterReturning() }
            }
            .onChange(of: sessionUserID) { _, _ in
                dashboard = nil
                lastLoadedAt = nil
                startDashboardRequest()
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealsDidChange)) { _ in
                mealActionMessage = nil
                startDashboardRequest()
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealMutationFailed)) { note in
                mealActionMessage = note.object as? String
            }
            .sheet(item: $editingMeal) { meal in
                SavedMealEditorSheet(meal: meal)
                    .environmentObject(sessionStore)
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshTargetsChanged)) { _ in startDashboardRequest() }
        }
    }

    private var todayHeader: some View {
        HStack(alignment: .top, spacing: MacroMeshTokens.Space.xs) {
            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                Text("Today")
                    .font(.largeTitle.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(Date.now, format: .dateTime.weekday(.wide).month(.abbreviated).day())
                    .font(MacroMeshTokens.TypeStyle.callout)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
            Spacer(minLength: 0)
            Button(action: loadDashboard) {
                Group {
                    if loading { ProgressView() } else { Image(systemName: "arrow.clockwise") }
                }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(MacroMeshTokens.accent)
            .disabled(loading)
            .accessibilityLabel("Refresh Today")
        }
    }

    // The launch branch can insert its status beneath the Today heading.
    @ViewBuilder private var todayStatusLine: some View {
        OfflineStatusBanner()
        if let sessionStatus, let dismissSessionStatus, sessionStore.state.authSession.mode != .guest {
            SessionBannerView(model: sessionStatus, onRetry: sessionStore.refresh, onDismiss: dismissSessionStatus)
        }
    }

    // The launch branch can insert its weekly recap after the meal timeline.
    private var weeklyRecapSlot: some View { EmptyView() }

    private var v1Model: DashboardV1Model {
        DashboardV1Model.build(dashboard: dashboard, localTargets: localTargets)
    }

    private var calorieSummaryCard: some View {
        let used = dashboard?.displayedCalories ?? 0
        let goal = localTargets.map { Double($0.dailyCalorieGoal) } ?? dashboard?.displayedGoalCalories ?? 2_000
        let remaining = max(goal - used, 0)
        let over = max(used - goal, 0)
        let isOver = over.displayWhole > 0
        let progress = goal > 0 ? min(max(used / goal, 0), 1) : 0
        return MMCard(padding: MacroMeshTokens.Space.lg) {
            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    Text(isOver ? "Calories over target" : remaining > 0 ? "Calories remaining" : "Calorie target reached")
                        .font(MacroMeshTokens.TypeStyle.headline)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                    Text("\((isOver ? over : remaining).displayWhole)")
                        .font(MacroMeshTokens.TypeStyle.display)
                        .foregroundStyle(MacroMeshTokens.textPrimary)
                        .contentTransition(reduceMotion ? .identity : .numericText(value: isOver ? over : remaining))
                        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: remaining)
                    Text("\(used.displayWhole) of \(goal.displayWhole) kcal logged")
                        .font(MacroMeshTokens.TypeStyle.callout.monospacedDigit())
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                    ProgressView(value: progress)
                        .tint(MacroMeshTokens.calories)
                        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: progress)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Calories")
                .accessibilityValue("\(used.displayWhole) of \(goal.displayWhole) calories, \((isOver ? over : remaining).displayWhole) \(isOver ? "over" : "remaining")")
                .accessibilityIdentifier("today-calorie-target")

                Divider()
                MMMacroBar(title: "Protein", value: dashboard?.displayedProtein ?? 0, goal: localTargets.map { Double($0.proteinGoal) } ?? dashboard?.displayedProteinGoal ?? 120, unit: "g", tint: MacroMeshTokens.protein)
                MMMacroBar(title: "Carbs", value: dashboard?.displayedCarbs ?? 0, goal: localTargets.map { Double($0.carbsGoal) } ?? dashboard?.displayedCarbsGoal ?? 220, unit: "g", tint: MacroMeshTokens.carbs)
                MMMacroBar(title: "Fat", value: dashboard?.displayedFat ?? 0, goal: localTargets.map { Double($0.fatGoal) } ?? dashboard?.displayedFatGoal ?? 70, unit: "g", tint: MacroMeshTokens.fat)
                if let dashboard, error == nil,
                   let tip = MealCoach.suggestion(
                    caloriesLeft: remaining,
                    proteinLeft: (localTargets.map { Double($0.proteinGoal) } ?? dashboard.displayedProteinGoal) - dashboard.displayedProtein,
                    meals: dashboard.recentMeals ?? []
                   ) {
                    Text(tip)
                        .font(.footnote)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private var loggingDock: some View {
        Group {
            if #available(iOS 26, *), !reduceTransparency {
                GlassEffectContainer(spacing: MacroMeshTokens.Space.xs) {
                    HStack(spacing: MacroMeshTokens.Space.xs) {
                        loggingTools {
                            loggingToolLabel
                                .glassEffect(.regular.interactive())
                        }
                        Button(action: openLog) {
                            logLabel.foregroundStyle(MacroMeshTokens.onAccent)
                        }
                            .buttonStyle(.glassProminent)
                            .buttonBorderShape(.capsule)
                            .tint(MacroMeshTokens.accent)
                    }
                }
            } else {
                HStack(spacing: MacroMeshTokens.Space.xs) {
                    loggingTools {
                        if reduceTransparency {
                            loggingToolLabel.background(MacroMeshTokens.surface, in: Capsule())
                        } else {
                            loggingToolLabel.background(.regularMaterial, in: Capsule())
                        }
                    }
                    Button(action: openLog) {
                        logLabel
                            .padding(.horizontal, MacroMeshTokens.Space.md)
                            .foregroundStyle(MacroMeshTokens.onAccent)
                            .background(MacroMeshTokens.accent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.horizontal, MacroMeshTokens.Space.md)
        .padding(.vertical, MacroMeshTokens.Space.xs)
        .background { if dynamicTypeSize.isAccessibilitySize { MacroMeshTokens.groupedBackground } }
    }

    private var logLabel: some View {
        Label("Log a meal", systemImage: "plus")
            .font(MacroMeshTokens.TypeStyle.headline)
            .frame(minHeight: 44)
    }

    private var loggingToolLabel: some View {
        Image(systemName: "ellipsis")
            .font(.headline)
            .foregroundStyle(MacroMeshTokens.accent)
            .frame(minWidth: 44, minHeight: 44)
    }

    private func loggingTools<LabelView: View>(@ViewBuilder label: () -> LabelView) -> some View {
        Menu {
            ForEach(v1Model.quickActions) { action in
                Button {
                    openLog(tool: action.launch)
                } label: {
                    Label(action.title, systemImage: action.icon)
                }
            }
        } label: {
            label()
        }
        .accessibilityLabel("Logging tools")
    }

    private var streaksCard: some View {
        MMCard {
            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.sm) {
                MMSectionHeader("Streaks")
                streakMetric("Current", value: "\(dashboard?.streaks?.currentStreakDays ?? 0)d")
                Divider()
                streakMetric("Meals this week", value: "\(dashboard?.streaks?.mealsLoggedThisWeek ?? 0)")
                Divider()
                streakMetric("Protein goal days", value: "\(dashboard?.streaks?.proteinGoalHitDaysThisWeek ?? 0)/7")
            }
        }
    }

    private func streakMetric(_ title: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(MacroMeshTokens.TypeStyle.callout)
            Spacer(minLength: MacroMeshTokens.Space.xs)
            Text(value).font(MacroMeshTokens.TypeStyle.numeric)
        }
    }

    private struct TimelineMeal: Identifiable {
        let id: String
        let meal: MealResponse
    }

    private var recentMealsSection: some View {
        let entries = (dashboard?.recentMeals ?? []).enumerated().map { index, meal in
            TimelineMeal(id: meal.id ?? "missing-id-\(index)", meal: meal)
        }
        let mealTypes = OrderedMealTypes.labels
        let mealCount = dashboard?.mealCount ?? entries.count
        return VStack(alignment: .leading, spacing: MacroMeshTokens.Space.sm) {
            Text("Meals")
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
            if let mealActionMessage {
                Text(mealActionMessage)
                    .font(MacroMeshTokens.TypeStyle.footnote)
                    .foregroundStyle(MacroMeshTokens.warning)
            }
            if entries.isEmpty {
                MMCard {
                    Text("No meals logged yet")
                        .font(MacroMeshTokens.TypeStyle.callout)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
            } else {
                ForEach(mealTypes, id: \.self) { type in
                    let meals = entries.filter { OrderedMealTypes.label(for: $0.meal) == type }
                    if !meals.isEmpty {
                        MMCard {
                            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xs) {
                                Text(type)
                                    .font(MacroMeshTokens.TypeStyle.headline)
                                    .foregroundStyle(MacroMeshTokens.textPrimary)
                                    .accessibilityAddTraits(.isHeader)
                                ForEach(meals) { entry in
                                    if entry.id != meals.first?.id { Divider() }
                                    MealPreviewCard(meal: entry.meal, onLogAgain: logAgain,
                                        onOpen: entry.meal.id == nil ? nil : { editingMeal = entry.meal })
                                }
                            }
                        }
                    }
                }
                if mealCount > entries.count {
                    Button("See all \(mealCount) meals in History") {
                        NotificationCenter.default.post(name: .macroMeshOpenHistoryTab, object: nil)
                    }
                    .font(MacroMeshTokens.TypeStyle.callout.weight(.medium))
                    .foregroundStyle(MacroMeshTokens.accent)
                    .frame(minHeight: 44)
                }
            }
        }
    }

    private enum OrderedMealTypes {
        static let labels = MealTypeOption.allCases.map(\.label) + ["Other meals"]

        static func label(for meal: MealResponse) -> String {
            MealTypeOption(rawValue: meal.mealType?.lowercased() ?? "")?.label ?? "Other meals"
        }
    }

    private func logAgain(_ meal: MealResponse) {
        LogHandoff.shared.send(.repeatMeal(meal))
    }

    private func openLog() {
        NotificationCenter.default.post(name: .macroMeshOpenLogTab, object: nil)
    }

    private func openLog(tool: LogToolLaunch) {
        LogHandoff.shared.send(.tool(tool))
    }

    private func recoverableDashboardMessage(_ error: String) -> String {
        if error.localizedCaseInsensitiveContains("profile") || error.localizedCaseInsensitiveContains("no data") {
            return "Try again to load Today’s meals and targets."
        }
        return "We couldn’t refresh today yet. Nothing was changed."
    }

    func loadDashboard() {
        guard !loading else { return }
        startDashboardRequest()
    }

    // Writes and account changes supersede older reads. A tab appearance can reuse the new read.
    /// The app can sit in memory overnight, so Today must not keep showing the day it was opened on.
    private func refreshAfterReturning() {
        switch DashboardFreshness.onReturn(lastLoadedAt: lastLoadedAt, now: Date()) {
        case .current:
            // A failed load is worth another try. The very first load starts when the screen appears.
            if error != nil { loadDashboard() }
        case .refresh:
            loadDashboard()
        case .newDay:
            dashboard = nil
            lastLoadedAt = nil
            startDashboardRequest()
        }
    }

    private func startDashboardRequest() {
        let request = UUID()
        dashboardRequest = request
        error = nil
        let requestedUserID = sessionUserID
        BackendService.fetchDashboard { result in
            DispatchQueue.main.async {
                guard dashboardRequest == request else { return }
                dashboardRequest = nil
                guard requestedUserID == sessionUserID else { return }
                switch result {
                case .success(let resp):
                    dashboard = resp
                    lastLoadedAt = Date()
                    loadedUserID = requestedUserID
                    error = nil
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Today", message: err.localizedDescription))
                    error = RetryCopy.nonDestructiveFailure(action: "refresh Today", error: err)
                }
            }
        }
    }
}

struct MealPreviewCard: View {
    let meal: MealResponse
    var onLogAgain: ((MealResponse) -> Void)? = nil
    var onOpen: (() -> Void)? = nil

    private var model: HistoryMealCardModel { HistoryMealCardModel.build(meal: meal) }

    var body: some View {
        HStack(alignment: .center, spacing: MacroMeshTokens.Space.xs) {
            if let onOpen {
                Button(action: onOpen) { detail }
                    .buttonStyle(.plain)
                    .accessibilityLabel(model.accessibilityLabelText)
                    .accessibilityHint("Opens the meal editor")
            } else {
                detail
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(model.accessibilityLabelText)
            }
            if let onLogAgain {
                Button {
                    onLogAgain(meal)
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .foregroundStyle(MacroMeshTokens.accent)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Log again")
                .accessibilityHint("Opens the same foods and portions in Log to review before saving.")
            }
        }
    }

    private var detail: some View {
        MMSavedMealDetail(model: model)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
    }
}

struct InlineRecoveryCard: View {
    let message: String
    let retry: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        AppCard(padding: 12) {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 8) {
                    messageLabel
                    retryButton
                }
            } else {
                HStack(spacing: 12) {
                    messageLabel
                    retryButton
                }
            }
        }
    }

    private var messageLabel: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "arrow.triangle.2.circlepath.circle.fill")
                .foregroundStyle(MacroMeshTokens.warning)
                .accessibilityHidden(true)
            Text(message)
                .font(.caption)
                .foregroundStyle(MacroMeshTokens.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var retryButton: some View {
        Button(action: retry) {
            Text("Retry")
                .font(.caption.weight(.semibold))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(MacroMeshTokens.accent)
    }
}
