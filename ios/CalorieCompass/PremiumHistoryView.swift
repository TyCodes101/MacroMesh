import SwiftUI

enum MealPrefillBuilder {
    static func buildPrefill(meal: MealResponse) -> String {
        if let items = meal.items, !items.isEmpty {
            let names = items
                .map { $0.food_name.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            if !names.isEmpty {
                let joined = names.prefix(6).joined(separator: ", ")
                return "Log this again: \(joined)."
            }
        }

        let fallback = meal.rawText?.nilIfBlank ?? meal.displayTitle
        return "Log this again: \(fallback)."
    }
}

/// The seven days on screen in History, ending today or a whole number of weeks earlier.
struct HistoryWeek: Equatable {
    struct Day: Identifiable, Equatable {
        let date: Date
        let calories: Double
        let mealCount: Int
        var protein = 0.0
        var carbs = 0.0
        var fat = 0.0
        var id: Date { date }
    }

    struct Macro {
        let title: String
        let grams: KeyPath<Day, Double>
        let caloriesPerGram: Double
        let color: Color
    }

    /// Top of the bar first. Red and green stay apart so the order reads without telling those two colors apart.
    static let macros = [
        Macro(title: "Fat", grams: \.fat, caloriesPerGram: 9, color: MacroMeshTokens.fat),
        Macro(title: "Carbs", grams: \.carbs, caloriesPerGram: 4, color: MacroMeshTokens.carbs),
        Macro(title: "Protein", grams: \.protein, caloriesPerGram: 4, color: MacroMeshTokens.protein)
    ]

    let days: [Day]

    /// Averaged over the days with meals, so a day nobody logged doesn't pull the number down.
    var averageCalories: Int? {
        let logged = days.filter { $0.calories > 0 }
        guard !logged.isEmpty else { return nil }
        return (logged.reduce(0) { $0 + $1.calories } / Double(logged.count)).displayWhole
    }

    var title: String {
        guard let first = days.first?.date, let last = days.last?.date else { return "" }
        let sameMonth = Calendar.current.isDate(first, equalTo: last, toGranularity: .month)
        let end = sameMonth ? last.formatted(.dateTime.day()) : last.formatted(.dateTime.month(.abbreviated).day())
        return "\(first.formatted(.dateTime.month(.abbreviated).day())) to \(end)"
    }

    static func build(meals: [MealResponse], weeksAgo: Int, now: Date = Date(), calendar: Calendar = .current) -> HistoryWeek {
        // Counted from the middle of the day: in some countries clocks change at midnight, so a day can start at 1 AM.
        let noon = calendar.date(byAdding: .hour, value: 12, to: calendar.startOfDay(for: now)) ?? now
        let groups = Dictionary(
            HistorySorting.groupMealsByDay(meals, now: now, calendar: calendar).map { ($0.day, $0.meals) },
            uniquingKeysWith: { first, _ in first }
        )
        return HistoryWeek(days: (-6...0).compactMap { offset in
            guard let day = calendar.date(byAdding: .day, value: offset - 7 * weeksAgo, to: noon) else { return nil }
            let date = calendar.startOfDay(for: day)
            let meals = groups[date] ?? []
            func total(_ value: KeyPath<MealResponse, Double?>) -> Double { meals.reduce(0) { $0 + ($1[keyPath: value] ?? 0) } }
            return Day(date: date, calories: meals.reduce(0) { $0 + $1.safeTotalCalories }, mealCount: meals.count,
                       protein: total(\.totalProtein), carbs: total(\.totalCarbs), fat: total(\.totalFat))
        })
    }
}

struct PremiumHistoryView: View {
    @EnvironmentObject private var sessionStore: SessionStore
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject private var budget = TodayBudget.shared
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var meals: [MealResponse] = []
    @State private var loading = false
    @State private var refreshing = false
    /// The newest load of the first page. Older answers may still list a meal that was just deleted.
    @State private var pageRequest: UUID?
    @State private var isOnScreen = false
    @State private var error: String?
    @State private var actionMessage: String?
    @State private var searching = false
    @State private var searchText = ""
    @State private var selectedFilter: HistoryFilter = .all
    @State private var weeksAgo = 0
    @State private var selectedDay = Calendar.current.startOfDay(for: Date())
    @State private var nextCursor: String?
    @State private var loadingOlder = false
    @State private var olderError: String?
    @State private var selectedMeal: MealResponse?
    @State private var mealPendingDelete: MealResponse?
    @State private var inFlightMealID: String?
    @FocusState private var searchFocused: Bool

    var body: some View {
        NavigationStack {
            ZStack {
                MacroMeshTokens.background.ignoresSafeArea().spoken(actionMessage)
                if meals.isEmpty {
                    emptyScreen
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            if searching { searchHeader } else { weekHeader }
                            if let actionMessage {
                                Text(actionMessage)
                                    .font(.mm(.subheadline))
                                    .foregroundStyle(MacroMeshTokens.textSecondary)
                                    .padding(.vertical, 8)
                            }
                            if searching {
                                searchResults
                            } else {
                                weekSummary
                                dayMeals
                            }
                        }
                        .padding(.horizontal, MacroMeshTokens.margin)
                        .padding(.vertical, 8)
                        .clearsWindowButtons()
                    }
                    .accessibilityIdentifier("Meal history")
                    .scrollDismissesKeyboard(.immediately)
                    .refreshable { refreshMeals() }
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .onAppear {
                isOnScreen = true
                loadMeals()
            }
            .onDisappear { isOnScreen = false }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { keepSelectedDayInView() }
                // Meals can come from the website too, and the app may have been away for days.
                if phase == .active, isOnScreen, inFlightMealID == nil { refreshMeals() }
            }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealsDidChange)) { _ in
                guard inFlightMealID == nil else { return }
                refreshMeals()
            }
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: DispatchQueue.main)) { _ in
                showWeek(0)
            }
            .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange).receive(on: DispatchQueue.main)) { _ in
                keepSelectedDayInView()
            }
            .sheet(item: $selectedMeal) { meal in
                NavigationView {
                    MealDetailView(
                        meal: meal,
                        isMutating: inFlightMealID != nil,
                        onSave: { updateMeal($0, with: $1, completion: $2) },
                        onDelete: { deleteMeal($0) }
                    )
                    .id(meal.updatedSignature)
                }
            }
            .confirmationDialog(
                "Delete this meal?",
                isPresented: Binding(get: { mealPendingDelete != nil }, set: { if !$0 { mealPendingDelete = nil } }),
                titleVisibility: .visible,
                presenting: mealPendingDelete
            ) { meal in
                Button("Delete \(meal.displayTitle)", role: .destructive) { deleteMeal(meal) }
                Button("Cancel", role: .cancel) { mealPendingDelete = nil }
            } message: { meal in
                Text("\(meal.safeTotalCalories.displayWhole) calories will be removed from \(meal.displayDate).")
            }
        }
    }

    private var emptyScreen: some View {
        Group {
            if let error {
                EmptyStateCard(title: "Meals unavailable", message: error, buttonTitle: "Try again", action: loadMeals)
            } else if loading || refreshing {
                loadingWeek
            } else {
                EmptyStateCard(title: "No saved meals yet", message: "Your history starts with your first meal.",
                               buttonTitle: "Log a meal", action: openLog)
            }
        }
        .padding(.horizontal, MacroMeshTokens.margin)
    }

    /// The week as it will look, so nothing moves when the meals arrive.
    private var loadingWeek: some View {
        VStack(alignment: .leading, spacing: 0) {
            weekHeader.disabled(true)
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                Text("1,800").font(.mm(size: 46, .bold, relativeTo: .largeTitle).monospacedDigit())
                Text("calories a day")
            }
            .lineLimit(1)
            .padding(.bottom, 16)
            HistoryWeekBars(days: week.days, goal: nil, selectedDay: $selectedDay)
            macroLegend.padding(.top, 12)
            ForEach(0..<3, id: \.self) { _ in FoodRow(name: "Loading a meal", detail: "Breakfast", calories: 400) }
                .padding(.top, 12)
        }
        .redacted(reason: .placeholder)
        .padding(.vertical, 8)
        .clearsWindowButtons()
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading meals")
    }

    // MARK: Week

    private var week: HistoryWeek { HistoryWeek.build(meals: meals, weeksAgo: weeksAgo) }

    private var oldestDay: Date? { meals.compactMap(\.localMealDate).min() }

    /// The first days of the week may still be on the next page.
    private var weekNeedsOlderMeals: Bool {
        guard nextCursor != nil, let first = week.days.first?.date, let oldestDay else { return false }
        return first < oldestDay
    }

    private var hasEarlierWeek: Bool {
        guard let first = week.days.first?.date, let oldestDay else { return false }
        return oldestDay < first || nextCursor != nil
    }

    private var weekHeader: some View {
        HStack(spacing: 0) {
            Text(week.title)
                .font(.mm(.title3, .semibold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if refreshing || loadingOlder { ProgressView().padding(.trailing, 8) }
            headerButton("Search meals", icon: "magnifyingglass") {
                searching = true
                searchFocused = true
            }
            headerButton("Previous week", icon: "chevron.left") { showWeek(weeksAgo + 1) }
                .disabled(!hasEarlierWeek)
                .opacity(hasEarlierWeek ? 1 : 0.3)
            headerButton("Next week", icon: "chevron.right") { showWeek(weeksAgo - 1) }
                .disabled(weeksAgo == 0)
                .opacity(weeksAgo == 0 ? 0.3 : 1)
        }
        .padding(.trailing, -12)
    }

    private func headerButton(_ label: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private func showWeek(_ next: Int) {
        weeksAgo = max(next, 0)
        let days = week.days
        guard let last = days.last else { return }
        selectedDay = weeksAgo == 0 ? last.date : (days.last { $0.mealCount > 0 } ?? last).date
        if weekNeedsOlderMeals { loadOlderMeals() }
    }

    /// A day starts at another moment in another time zone, so after a flight the picked day matches none on screen.
    private func keepSelectedDayInView() {
        if !week.days.contains(where: { $0.date == selectedDay }) { showWeek(weeksAgo) }
    }

    private var weekSummary: some View {
        let week = week
        return VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 9) { averageNumber(week); averageLabel(week) }
                VStack(alignment: .leading, spacing: 0) { averageNumber(week); averageLabel(week) }
            }
            .accessibilityElement(children: .combine)
            .padding(.bottom, 16)
            HistoryWeekBars(days: week.days, goal: budget.goal, selectedDay: $selectedDay)
                .id(weeksAgo)
            macroLegend.padding(.top, 12)
            if let goal = budget.goal, goal > 0 {
                Text("Dashed line is your \(goal.displayWhole.formatted()) goal")
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .padding(.top, 6)
            }
            if let olderError {
                HStack {
                    Text(olderError).font(.mm(.footnote)).foregroundStyle(MacroMeshTokens.textSecondary)
                    Spacer(minLength: 8)
                    Button("Try again", action: loadOlderMeals).buttonStyle(TextButtonStyle())
                }
            }
        }
    }

    private var macroLegend: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) { macroKeys }
            VStack(alignment: .leading, spacing: 4) { macroKeys }
        }
        .accessibilityHidden(true)
    }

    private var macroKeys: some View {
        ForEach(HistoryWeek.macros, id: \.title) { macro in
            HStack(spacing: 6) {
                Rectangle().fill(macro.color).frame(width: 10, height: 10)
                Text(macro.title).font(.mm(.footnote)).foregroundStyle(MacroMeshTokens.textSecondary).fixedSize()
            }
        }
    }

    @ViewBuilder
    private func averageNumber(_ week: HistoryWeek) -> some View {
        if let average = week.averageCalories {
            Text(average.formatted())
                .font(.mm(size: 46, .bold, relativeTo: .largeTitle).monospacedDigit())
                .tracking(-1.5)
                .foregroundStyle(MacroMeshTokens.textPrimary)
        }
    }

    private func averageLabel(_ week: HistoryWeek) -> some View {
        Text(week.averageCalories == nil ? "No meals this week" : "calories a day")
            .font(.mm(.body))
            .foregroundStyle(MacroMeshTokens.textSecondary)
    }

    private var dayMeals: some View {
        let group = HistorySorting.groupMealsByDay(meals).first { $0.day == selectedDay }
        let isToday = Calendar.current.isDateInToday(selectedDay)
        return VStack(alignment: .leading, spacing: 0) {
            dayHeading(
                isToday ? "Today" : selectedDay.formatted(.dateTime.weekday(.wide)),
                meals: group?.meals ?? []
            )
            if let group {
                ForEach(group.meals) { row($0) }
            } else {
                Text(loadingOlder ? "Loading this day" : isToday ? "Nothing logged yet today." : "Nothing logged this day.")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .padding(.vertical, 8)
            }
        }
        .padding(.top, 14)
    }

    private func dayHeading(_ title: String, meals: [MealResponse]) -> some View {
        let total = meals.reduce(0) { $0 + $1.safeTotalCalories }.displayWhole
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline) {
                dayTitle(title).fixedSize()
                Spacer(minLength: 8)
                dayTotal(total, meals: meals).fixedSize()
            }
            VStack(alignment: .leading, spacing: 2) {
                dayTitle(title)
                dayTotal(total, meals: meals)
            }
        }
        .padding(.top, 8)
        .padding(.bottom, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func dayTitle(_ title: String) -> some View {
        Text(title).font(.mm(.title3, .bold)).foregroundStyle(MacroMeshTokens.textPrimary)
    }

    @ViewBuilder
    private func dayTotal(_ total: Int, meals: [MealResponse]) -> some View {
        if !meals.isEmpty {
            Text(total > 0 ? "\(total.formatted()) eaten" : "Needs review")
                .font(.mm(.subheadline).monospacedDigit())
                .foregroundStyle(total > 0 ? MacroMeshTokens.textSecondary : MacroMeshTokens.warning)
        }
    }

    private func row(_ meal: MealResponse) -> some View {
        HistoryMealCard(
            meal: meal,
            onFavorite: { favoriteMeal(meal) },
            onRepeat: { repeatMeal(meal) },
            onOpen: meal.id == nil ? nil : { selectedMeal = meal },
            onDelete: meal.id == nil ? nil : { mealPendingDelete = meal }
        )
        .opacity(inFlightMealID != nil && inFlightMealID == meal.id ? 0.5 : 1)
    }

    // MARK: Search

    private var searchHeader: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 12) {
                TextField(logTitle: "Food, restaurant or date", text: $searchText)
                    .textFieldStyle(LogToolTextFieldStyle())
                    .focused($searchFocused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Search meals")
                Button("Close") {
                    searching = false
                    clearFilters()
                }
                .font(.mm(.body, .medium))
                .foregroundStyle(MacroMeshTokens.accent)
                .buttonStyle(TextButtonStyle())
                .accessibilityLabel("Close search")
            }
            Menu {
                Picker("Show", selection: $selectedFilter) {
                    ForEach(HistoryFilter.allCases) { Text($0.label).tag($0) }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(selectedFilter.label)
                    Image(systemName: "chevron.down").font(.mm(.caption2))
                }
                .font(.mm(.subheadline, .semibold))
                .foregroundStyle(MacroMeshTokens.accent)
                .frame(minHeight: 44)
            }
            .accessibilityLabel("History filter, \(selectedFilter.label)")
        }
    }

    @ViewBuilder
    private var searchResults: some View {
        let groups = HistorySorting.groupMealsByDay(HistorySorting.filteredMeals(meals, query: searchText, filter: selectedFilter))
        if groups.isEmpty {
            EmptyStateCard(title: "No matching meals", message: "Try another food, restaurant or date.",
                           buttonTitle: nil, action: nil)
                .padding(.vertical, 12)
        } else {
            ForEach(groups) { group in
                VStack(alignment: .leading, spacing: 0) {
                    dayHeading(group.day.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()), meals: group.meals)
                    ForEach(group.meals) { row($0) }
                }
                .padding(.bottom, 8)
            }
        }
        olderMealsFooter
    }

    @ViewBuilder
    private var olderMealsFooter: some View {
        if let olderError {
            VStack(spacing: 8) {
                Text(olderError)
                    .font(.mm(.caption))
                    .foregroundColor(MacroMeshTokens.textSecondary)
                    .multilineTextAlignment(.center)
                Button("Try again", action: loadOlderMeals)
                    .buttonStyle(SecondaryCTAButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
        } else if nextCursor != nil {
            Button(action: loadOlderMeals) {
                if loadingOlder {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                } else {
                    Text("Show older meals")
                        .frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(SecondaryCTAButtonStyle())
            .disabled(loadingOlder)
            .accessibilityHint("Loads meals from earlier days.")
            .onAppear {
                // Load the next page as the footer scrolls into view, unless someone is filtering.
                if searchText.isEmpty && selectedFilter == .all { loadOlderMeals() }
            }
            .padding(.vertical, 8)
        } else if meals.count > HistoryPaging.pageSize {
            Text("That's everything you've logged.")
                .font(.mm(.caption))
                .foregroundColor(MacroMeshTokens.textSecondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
    }

    private func openLog() {
        NotificationCenter.default.post(name: .macroMeshOpenLogTab, object: nil)
    }

    private func clearFilters() {
        searchText = ""
        selectedFilter = .all
    }

    private func loadMeals() {
        guard !loading else { return }
        loading = true
        // This load takes over from a refresh that is still running.
        refreshing = false
        error = nil
        let request = UUID()
        pageRequest = request
        BackendService.fetchMealHistoryPage(limit: HistoryPaging.pageSize) { result in
            DispatchQueue.main.async {
                loading = false
                guard pageRequest == request else { return }
                switch result {
                case .success(let page):
                    meals = page.meals
                    nextCursor = page.nextCursor
                    olderError = nil
                    error = nil
                    if weekNeedsOlderMeals { loadOlderMeals() }
                case .failure(let err):
                    sessionStore.apply(err)
                    error = err.localizedDescription
                }
            }
        }
    }

    private func refreshMeals() {
        refreshing = true
        let request = UUID()
        pageRequest = request
        BackendService.fetchMealHistoryPage(limit: HistoryPaging.pageSize) { result in
            DispatchQueue.main.async {
                // A later change started its own refresh, and only that one knows about it.
                guard pageRequest == request else { return }
                refreshing = false
                switch result {
                case .success(let page):
                    // Keep the older pages, or the week being looked at would go blank after an edit.
                    if let combined = HistoryPaging.refreshing(meals, with: page) {
                        meals = combined
                    } else {
                        meals = page.meals
                        nextCursor = page.nextCursor
                        if !searching, weekNeedsOlderMeals { loadOlderMeals() }
                    }
                    olderError = nil
                    error = nil
                case .failure(let err):
                    sessionStore.apply(err)
                    let message = RetryCopy.nonDestructiveFailure(action: "refresh meals", error: err)
                    // With meals on screen the full-page error never shows, so say it above the list.
                    if meals.isEmpty { error = message } else { actionMessage = message }
                }
            }
        }
    }

    private func loadOlderMeals() {
        guard let cursor = nextCursor, !loadingOlder else { return }
        loadingOlder = true
        olderError = nil
        BackendService.fetchMealHistoryPage(before: cursor, limit: HistoryPaging.pageSize) { result in
            DispatchQueue.main.async {
                loadingOlder = false
                // A refresh replaced the list while this page loaded; its cursor is stale.
                guard nextCursor == cursor else {
                    if !searching, weekNeedsOlderMeals { loadOlderMeals() }
                    return
                }
                switch result {
                case .success(let page):
                    meals = HistoryPaging.appending(page.meals, to: meals)
                    nextCursor = page.nextCursor
                    if !searching, weekNeedsOlderMeals { loadOlderMeals() }
                case .failure(let err):
                    sessionStore.apply(err)
                    olderError = RetryCopy.nonDestructiveFailure(action: "load older meals", error: err)
                }
            }
        }
    }

    private func updateMeal(_ meal: MealResponse, with request: PostMealRequest, completion: @escaping (String?) -> Void) {
        guard let mealID = meal.id, inFlightMealID == nil else {
            completion("Another change is still saving. Try again in a moment.")
            return
        }
        inFlightMealID = mealID
        actionMessage = nil
        BackendService.updateMeal(id: mealID, request: request) { result in
            DispatchQueue.main.async {
                inFlightMealID = nil
                switch result {
                case .success(let response):
                    if let updated = response.meal {
                        meals = HistoryPaging.replacing(updated, in: meals)
                        if selectedMeal?.id == mealID { selectedMeal = updated }
                    }
                    actionMessage = "Updated \(response.meal?.displayTitle ?? meal.displayTitle)."
                    completion(nil)
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                case .failure(let err):
                    sessionStore.apply(err)
                    completion(RetryCopy.nonDestructiveFailure(action: "save those changes", error: err))
                }
            }
        }
    }

    private func deleteMeal(_ meal: MealResponse) {
        mealPendingDelete = nil
        guard let mealID = meal.id, inFlightMealID == nil else { return }
        inFlightMealID = mealID
        actionMessage = nil
        BackendService.deleteMeal(id: mealID) { result in
            DispatchQueue.main.async {
                inFlightMealID = nil
                switch result {
                case .success:
                    meals.removeAll { $0.id == mealID }
                    if selectedMeal?.id == mealID { selectedMeal = nil }
                    actionMessage = "Deleted \(meal.displayTitle)."
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                case .failure(let err):
                    sessionStore.apply(err)
                    actionMessage = RetryCopy.nonDestructiveFailure(action: "delete that meal", error: err)
                }
            }
        }
    }

    private func favoriteMeal(_ meal: MealResponse) {
        guard let items = meal.items, !items.isEmpty else {
            actionMessage = "This meal needs item details before it can become a favorite."
            return
        }

        let request = FavoriteMealRequest(
            reusable_meal_id: nil,
            meal_type: meal.mealType?.lowercased() ?? "snack",
            confidence_score: meal.confidenceScore ?? 0.82,
            raw_text: meal.rawText ?? meal.displayTitle,
            items: items
        )
        BackendService.saveFavoriteMeal(request: request) { result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    actionMessage = "Saved \(meal.displayTitle) as a favorite."
                case .failure(let error):
                    sessionStore.apply(error)
                    actionMessage = RetryCopy.nonDestructiveFailure(action: "save that favorite", error: error)
                }
            }
        }
    }

    private func repeatMeal(_ meal: MealResponse) {
        LogHandoff.shared.send(.repeatMeal(meal))
        actionMessage = nil
    }
}

/// Page size and merge rules for History, kept separate from the view so they can be unit tested.
enum HistoryPaging {
    static let pageSize = 50

    /// Adds an older page, skipping meals already on screen (a meal saved meanwhile can shift a page boundary).
    static func appending(_ older: [MealResponse], to current: [MealResponse]) -> [MealResponse] {
        let known = Set(current.compactMap(\.id))
        return current + older.filter { meal in
            guard let id = meal.id else { return true }
            return !known.contains(id)
        }
    }

    /// Puts a fresh first page in front of the older meals already loaded, or nil when the two don't meet.
    static func refreshing(_ current: [MealResponse], with page: MealHistoryPage) -> [MealResponse]? {
        guard page.nextCursor != nil, let last = page.meals.last?.id,
              let index = current.firstIndex(where: { $0.id == last }), index + 1 < current.count else { return nil }
        return appending(Array(current[(index + 1)...]), to: page.meals)
    }

    /// Swaps in the saved version of an edited meal, keeping its place in the list.
    static func replacing(_ updated: MealResponse, in meals: [MealResponse]) -> [MealResponse] {
        guard let id = updated.id, let index = meals.firstIndex(where: { $0.id == id }) else { return meals }
        var copy = meals
        copy[index] = updated
        return copy
    }
}

private struct HistoryWeekBars: View {
    let days: [HistoryWeek.Day]
    let goal: Double?
    @Binding var selectedDay: Date
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Flat until the week is on screen, so its bars grow into place.
    @State private var appeared = false

    private static let height: CGFloat = 150

    private var ceiling: Double { max(days.map(\.calories).max() ?? 0, goal ?? 0, 1) }

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(days) { day in
                let selected = day.date == selectedDay
                Button { selectedDay = day.date } label: {
                    VStack(spacing: 8) {
                        bar(day, selected: selected)
                        Text(day.date, format: dynamicTypeSize >= .xxLarge ? .dateTime.weekday(.narrow) : .dateTime.weekday(.abbreviated))
                            .font(.mm(.caption))
                            .foregroundStyle(selected ? MacroMeshTokens.textPrimary : MacroMeshTokens.textSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.date.formatted(.dateTime.weekday(.wide).month(.wide).day()))
                .accessibilityValue(day.mealCount == 0 ? "No meals" : "\(day.calories.displayWhole) calories")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .overlay(alignment: .top) {
            if let goal, goal > 0 {
                DashedLine()
                    .stroke(MacroMeshTokens.textSecondary, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .frame(height: 1)
                    .offset(y: Self.height * (1 - goal / ceiling))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .animation(MacroMeshTokens.Motion.snappy(reduceMotion: reduceMotion), value: selectedDay)
        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: appeared)
        .onAppear { appeared = true }
    }

    private func bar(_ day: HistoryWeek.Day, selected: Bool) -> some View {
        let height = day.calories > 0 ? max(Self.height * day.calories / ceiling, 10) : 3
        let parts = HistoryWeek.macros.map { day[keyPath: $0.grams] * $0.caloriesPerGram }
        let total = parts.reduce(0, +)
        return VStack(spacing: 0) {
            if total > 0, day.calories > 0 {
                ForEach(Array(HistoryWeek.macros.enumerated()), id: \.offset) { index, macro in
                    macro.color.frame(height: height * parts[index] / total)
                }
            } else {
                MacroMeshTokens.accent
            }
        }
            .opacity(selected ? 1 : 0.42)
            .frame(maxWidth: 32)
            .frame(height: height)
            .clipShape(Rectangle())
            .scaleEffect(y: appeared || reduceMotion ? 1 : 0, anchor: .bottom)
            .frame(height: Self.height, alignment: .bottom)
    }
}

private struct DashedLine: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}
