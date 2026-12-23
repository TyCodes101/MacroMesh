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
                    todayStatusLine
                    dayBand
                        .redacted(reason: loading && dashboard == nil ? .placeholder : [])
                        .accessibilityHidden(loading && dashboard == nil)
                    if let error, !(loading && dashboard == nil) {
                        InlineRecoveryCard(message: recoverableDashboardMessage(error), retry: loadDashboard)
                            .accessibilityIdentifier("today-recovery")
                    }
                    if loading && dashboard == nil {
                        calorieSummary
                            .redacted(reason: .placeholder)
                            .accessibilityHidden(true)
                    } else {
                        calorieSummary
                        if let openSetup {
                            NoticeBox {
                                VStack(alignment: .leading, spacing: 12) {
                                    SectionHeader("Set your targets", subtitle: "Choose daily calorie and macro targets for you.")
                                    Button("Start setup", action: openSetup)
                                        .buttonStyle(PrimaryCTAButtonStyle())
                                }
                            }
                        }
                        if let retryTargets {
                            NoticeBox {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(targetRetryMessage ?? "Your targets are on this iPhone. Try saving them to your profile again.")
                                        .foregroundStyle(MacroMeshTokens.textPrimary)
                                    Button(retryingTargets ? "Saving targets…" : "Retry saving targets", action: retryTargets)
                                        .foregroundStyle(MacroMeshTokens.accent)
                                        .frame(minHeight: 44)
                                        .disabled(retryingTargets)
                                }
                                .font(.mm(.subheadline))
                            }
                        }
                        mealsSection
                        streaksSection
                    }
                }
                .padding(.horizontal, MacroMeshTokens.margin)
                .padding(.vertical, MacroMeshTokens.Space.sm)
            }
            .refreshable { loadDashboard() }
            .background(MacroMeshTokens.background)
            .overlay(alignment: .bottom) {
                ZStack {
                    if showMealSaveConfirmation {
                        Text("Meal saved")
                            .font(.mm(.subheadline, .semibold))
                            .foregroundStyle(MacroMeshTokens.background)
                            .padding(.horizontal, 18)
                            .padding(.vertical, MacroMeshTokens.Space.sm)
                            .background(MacroMeshTokens.textPrimary, in: Capsule())
                            .padding(.bottom, MacroMeshTokens.Space.xs)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
                .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: showMealSaveConfirmation)
                .allowsHitTesting(false)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { logField }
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
                TodayBudget.shared.invalidate()
                startDashboardRequest()
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealsDidChange)) { _ in
                mealActionMessage = nil
                TodayBudget.shared.invalidate()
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
            .onChange(of: localTargets) { _, _ in shareBudget() }
        }
    }

    private var todayHeader: some View {
        HStack(spacing: MacroMeshTokens.Space.xs) {
            Text(Date.now, format: .dateTime.weekday(.wide).month(.abbreviated).day())
                .font(.mm(.title3, .semibold))
                .foregroundStyle(.white)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            if loading { ProgressView().tint(.white).accessibilityLabel("Loading Today") }
        }
        .frame(minHeight: 32)
    }

    @ViewBuilder private var todayStatusLine: some View {
        OfflineStatusBanner()
        if let sessionStatus, let dismissSessionStatus, sessionStore.state.authSession.mode != .guest {
            SessionBannerView(model: sessionStatus, onRetry: sessionStore.refresh, onDismiss: dismissSessionStatus)
        }
    }

    private var v1Model: DashboardV1Model {
        DashboardV1Model.build(dashboard: dashboard, localTargets: localTargets)
    }

    private var calorieGoal: Double {
        localTargets.map { Double($0.dailyCalorieGoal) } ?? dashboard?.displayedGoalCalories ?? 2_000
    }

    /// Today opens on a band of the app's blue: the calories left, over a shelf of what was eaten.
    private var dayBand: some View {
        let used = dashboard?.displayedCalories ?? 0
        let goal = calorieGoal
        let remaining = max(goal - used, 0)
        let over = max(used - goal, 0)
        let isOver = over.displayWhole > 0
        let amount = isOver ? over : remaining
        return VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
            todayHeader
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    calorieNumber(amount)
                    calorieCaption(goal: goal, isOver: isOver).fixedSize()
                }
                VStack(alignment: .leading, spacing: 0) {
                    calorieNumber(amount)
                    calorieCaption(goal: goal, isOver: isOver)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Calories")
            .accessibilityValue("\(used.displayWhole) of \(goal.displayWhole) calories, \(amount.displayWhole) \(isOver ? "over" : "remaining")")
            .accessibilityIdentifier("today-calorie-target")
            PantryShelf(
                foods: (dashboard?.recentMeals ?? []).flatMap { $0.foods ?? [$0.rawText ?? ""] },
                progress: goal > 0 ? used / goal : 0
            )
            .padding(.top, MacroMeshTokens.Space.sm)
        }
        .padding(.horizontal, MacroMeshTokens.Space.sm)
        .padding(.top, MacroMeshTokens.Space.sm)
        .padding(.bottom, MacroMeshTokens.Space.lg)
        .background(MacroMeshTokens.dayBand, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        // Its text lines up with the page, so the band reaches out past the margins.
        .padding(.horizontal, -MacroMeshTokens.Space.sm)
    }

    private var calorieSummary: some View {
        let remaining = max(calorieGoal - (dashboard?.displayedCalories ?? 0), 0)
        return VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
            VStack(spacing: 10) {
                MMMacroBar(title: "Protein", value: dashboard?.displayedProtein ?? 0, goal: localTargets.map { Double($0.proteinGoal) } ?? dashboard?.displayedProteinGoal ?? 120, unit: "g", tint: MacroMeshTokens.protein)
                MMMacroBar(title: "Carbs", value: dashboard?.displayedCarbs ?? 0, goal: localTargets.map { Double($0.carbsGoal) } ?? dashboard?.displayedCarbsGoal ?? 220, unit: "g", tint: MacroMeshTokens.carbs)
                MMMacroBar(title: "Fat", value: dashboard?.displayedFat ?? 0, goal: localTargets.map { Double($0.fatGoal) } ?? dashboard?.displayedFatGoal ?? 70, unit: "g", tint: MacroMeshTokens.fat)
            }
            if let dashboard, error == nil,
               let tip = MealCoach.suggestion(
                caloriesLeft: remaining,
                proteinLeft: (localTargets.map { Double($0.proteinGoal) } ?? dashboard.displayedProteinGoal) - dashboard.displayedProtein,
                meals: dashboard.recentMeals ?? []
               ) {
                Text(tip)
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func calorieNumber(_ value: Double) -> some View {
        Text(value.displayWhole.formatted())
            .font(.mm(size: 68, .bold, relativeTo: .largeTitle).monospacedDigit())
            .tracking(-3)
            .foregroundStyle(.white)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .contentTransition(reduceMotion ? .identity : .numericText(value: value))
            .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: value)
    }

    private func calorieCaption(goal: Double, isOver: Bool) -> some View {
        Text(isOver ? "calories over \(goal.displayWhole.formatted())" : "of \(goal.displayWhole.formatted()) calories left")
            .font(.mm(.body))
            .foregroundStyle(MacroMeshTokens.dayBandCaption)
    }

    /// Looks like the field on Log, because that is where it goes: words on the left, the camera on the right.
    private var logField: some View {
        HStack(spacing: 0) {
            Menu {
                ForEach(v1Model.quickActions) { action in
                    Button(action.title, systemImage: action.icon) { openLog(tool: action.launch) }
                }
            } label: {
                fieldIcon("plus")
            }
            .accessibilityLabel("Logging tools")
            Button { LogHandoff.shared.send(.describe) } label: {
                Text("Add food or describe a meal")
                    .font(dynamicTypeSize.isAccessibilitySize ? .mm(.footnote) : .mm(.body))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                    .minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Button { openLog(tool: .barcodeCamera) } label: { fieldIcon("barcode.viewfinder") }
                .buttonStyle(.plain)
                .accessibilityLabel("Scan a barcode")
        }
        .padding(.horizontal, 4)
        .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
        .padding(.horizontal, MacroMeshTokens.margin)
        .padding(.vertical, 10)
        .background(MacroMeshTokens.background)
    }

    private func fieldIcon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(MacroMeshTokens.accent)
            .frame(width: 46, height: 52)
            .contentShape(Rectangle())
    }

    private var streaksSection: some View {
        let layout = dynamicTypeSize >= .xxLarge
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return AppCard {
            layout {
                streak("\(dashboard?.streaks?.currentStreakDays ?? 0)d", "logging streak")
                streak("\(dashboard?.streaks?.mealsLoggedThisWeek ?? 0)", "meals this week")
                streak("\(dashboard?.streaks?.proteinGoalHitDaysThisWeek ?? 0)/7", "protein goal days")
            }
        }
    }

    private func streak(_ value: String, _ title: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.mm(.title3, .bold).monospacedDigit())
                .foregroundStyle(MacroMeshTokens.textPrimary)
            Text(title)
                .font(.mm(.footnote))
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private struct TimelineMeal: Identifiable {
        let id: String
        let meal: MealResponse
    }

    private var mealsSection: some View {
        let entries = (dashboard?.recentMeals ?? []).enumerated().map { index, meal in
            TimelineMeal(id: meal.id ?? "missing-id-\(index)", meal: meal)
        }
        let ordered = OrderedMealTypes.labels.flatMap { type in
            entries.filter { OrderedMealTypes.label(for: $0.meal) == type }
        }
        let mealCount = dashboard?.mealCount ?? entries.count
        let eaten = dashboard?.displayedCalories.displayWhole ?? 0
        return AppCard {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Meals")
                        .font(.mm(.title3, .bold))
                        .foregroundStyle(MacroMeshTokens.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 8)
                    if eaten > 0 {
                        Text("\(eaten.formatted()) eaten")
                            .font(.mm(.subheadline).monospacedDigit())
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                }
                if let mealActionMessage {
                    Text(mealActionMessage)
                        .font(MacroMeshTokens.TypeStyle.footnote)
                        .foregroundStyle(MacroMeshTokens.warning)
                }
                if entries.isEmpty {
                    Text("Nothing logged yet today.")
                        .font(.mm(.subheadline))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                        .padding(.vertical, 8)
                }
                ForEach(ordered) { entry in
                    HistoryMealCard(
                        meal: entry.meal,
                        onRepeat: { logAgain(entry.meal) },
                        onOpen: entry.meal.id == nil ? nil : { editingMeal = entry.meal }
                    )
                }
                if mealCount > entries.count {
                    Button("See all \(mealCount) meals in History") {
                        NotificationCenter.default.post(name: .macroMeshOpenHistoryTab, object: nil)
                    }
                    .font(.mm(.callout, .medium))
                    .foregroundStyle(MacroMeshTokens.accent)
                    .frame(minHeight: 44)
                }
            }
        }
        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: dashboard?.recentMeals)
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

    private func openLog(tool: LogToolLaunch) {
        LogHandoff.shared.send(.tool(tool))
    }

    private func recoverableDashboardMessage(_ error: String) -> String {
        if error.localizedCaseInsensitiveContains("profile") || error.localizedCaseInsensitiveContains("no data") {
            return "Try again to load Today’s meals and targets."
        }
        return "We couldn’t refresh today yet. Nothing was changed."
    }

    /// Lets Log say what a meal would leave of today's calories.
    private func shareBudget() {
        guard let dashboard else { return }
        TodayBudget.shared.update(goal: calorieGoal, eaten: dashboard.displayedCalories)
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
                    shareBudget()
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

struct InlineRecoveryCard: View {
    let message: String
    let retry: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        NoticeBox {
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
        Text(message)
            .font(.mm(.subheadline))
            .foregroundStyle(MacroMeshTokens.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var retryButton: some View {
        Button(action: retry) {
            Text("Retry")
                .font(.mm(.subheadline, .semibold))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(MacroMeshTokens.accent)
    }
}
