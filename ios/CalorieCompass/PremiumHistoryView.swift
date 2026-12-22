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

struct PremiumHistoryView: View {
    @EnvironmentObject private var sessionStore: SessionStore
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var meals: [MealResponse] = []
    @State private var loading = false
    @State private var refreshing = false
    @State private var error: String?
    @State private var actionMessage: String?
    @State private var searchText = ""
    @State private var selectedFilter: HistoryFilter = .all
    @State private var nextCursor: String?
    @State private var loadingOlder = false
    @State private var olderError: String?
    @State private var selectedMeal: MealResponse?
    @State private var mealPendingDelete: MealResponse?
    @State private var inFlightMealID: String?
    
    var body: some View {
        NavigationView {
            ZStack {
                MacroMeshTokens.groupedBackground.ignoresSafeArea()
                if loading && meals.isEmpty {
                    HistoryEmptyStateCard(icon: "clock.arrow.circlepath", title: "Loading meals", message: "Your saved meals will appear here in a moment.", buttonTitle: nil, action: nil)
                } else if let error = error, meals.isEmpty {
                    HistoryEmptyStateCard(icon: "wifi.exclamationmark", title: "Meals unavailable", message: error, buttonTitle: "Retry", action: loadMeals)
                } else if meals.isEmpty {
                    HistoryEmptyStateCard(icon: "fork.knife.circle.fill", title: "No saved meals yet", message: "Meals you save from Log will appear here as a clean history of your day.", buttonTitle: "Log a meal", action: openLog)
                } else {
                    ScrollViewReader { proxy in
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 18) {
                                weekStrip { date in proxy.scrollTo(date, anchor: .top) }
                                HistoryFilterBar(selectedFilter: $selectedFilter, searchText: $searchText)
                                HistoryWeeklySummaryCard(summary: weeklySummary)

                                if let actionMessage {
                                    MMCard(padding: 12) {
                                        Text(actionMessage)
                                            .font(.caption)
                                            .foregroundColor(MacroMeshTheme.primaryDark)
                                    }
                                }

                                if visibleMeals.isEmpty {
                                    HistoryEmptyStateCard(
                                        icon: "magnifyingglass",
                                        title: "No matching meals",
                                        message: "Try a food, restaurant, date, meal type, calorie value, or protein value.",
                                        buttonTitle: "Clear filters",
                                        action: clearFilters
                                    )
                                } else {
                                    ForEach(dayGroups) { group in
                                        VStack(alignment: .leading, spacing: 10) {
                                            HistoryDayHeaderCard(date: HistoryDateFormatter.dayHeader.string(from: group.day), meals: group.meals)

                                            VStack(spacing: 10) {
                                                ForEach(group.meals) { meal in
                                                    HistoryMealCard(
                                                        meal: meal,
                                                        onFavorite: { favoriteMeal(meal) },
                                                        onRepeat: { repeatMeal(meal) },
                                                        onOpen: meal.id == nil ? nil : { selectedMeal = meal },
                                                        onDelete: meal.id == nil ? nil : { mealPendingDelete = meal }
                                                    )
                                                    .opacity(inFlightMealID != nil && inFlightMealID == meal.id ? 0.5 : 1)
                                                    .contextMenu {
                                                        if meal.id != nil {
                                                            Button(action: { selectedMeal = meal }) {
                                                                Label("Edit meal", systemImage: "pencil")
                                                            }
                                                        }
                                                        Button(action: { repeatMeal(meal) }) {
                                                            Label("Log again", systemImage: "arrow.clockwise")
                                                        }
                                                        Button(action: { favoriteMeal(meal) }) {
                                                            Label("Add to Favorites", systemImage: "star")
                                                        }
                                                        if meal.id != nil {
                                                            Button(role: .destructive, action: { mealPendingDelete = meal }) {
                                                                Label("Delete meal", systemImage: "trash")
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                        .padding(.top, 4)
                                        .id(group.day)
                                    }
                                }

                                olderMealsFooter
                            }
                            .padding(.horizontal, 18)
                            .padding(.top, 14)
                            .padding(.bottom, 16)
                        }
                        .accessibilityIdentifier("Meal history")
                        .macroMeshTabBarSpacer()
                        .refreshable { refreshMeals() }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .navigationTitle("History")
            .searchable(text: $searchText, placement: .navigationBarDrawer(displayMode: .always), prompt: "Food, restaurant, date, or macros")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(action: refreshMeals) {
                        if refreshing { ProgressView() } else { Image(systemName: "arrow.clockwise") }
                    }
                    .foregroundStyle(MacroMeshTokens.accent)
                    .disabled(loading || refreshing)
                    .accessibilityLabel("Refresh meals")
                }
            }
            .onAppear(perform: loadMeals)
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshMealsDidChange)) { _ in
                guard inFlightMealID == nil else { return }
                refreshMeals()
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
                Text("\(meal.safeTotalCalories.displayWhole) cal will be removed from \(meal.displayDate).")
            }
        }
    }

    private func weekStrip(onSelect: @escaping (Date) -> Void) -> some View {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let dates = (-6...0).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }
        let visibleDates = Set(dayGroups.map(\.day))
        return ScrollView(.horizontal) {
            HStack(spacing: 4) {
                ForEach(dates, id: \.self) { date in
                    let hasMeals = visibleDates.contains(date)
                    let dayLabel = date.formatted(.dateTime.weekday(.wide).month(.wide).day())
                    if hasMeals {
                        Button {
                            onSelect(date)
                        } label: {
                            weekDayTile(date, isToday: date == today, hasMeals: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(dayLabel)
                        .accessibilityHint("Jumps to meals on this date")
                    } else {
                        weekDayTile(date, isToday: date == today, hasMeals: false)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(dayLabel)
                            .accessibilityValue("No meals in this view")
                    }
                }
            }
        }
        .defaultScrollAnchor(.trailing)
        .scrollIndicators(dynamicTypeSize.isAccessibilitySize ? .automatic : .hidden)
        .accessibilityLabel("Last seven days")
    }

    private func weekDayTile(_ date: Date, isToday: Bool, hasMeals: Bool) -> some View {
        let dateText = hasMeals ? MacroMeshTokens.textPrimary : MacroMeshTokens.textSecondary
        let fill = isToday ? MacroMeshTokens.accent : MacroMeshTokens.surface
        return VStack(spacing: MacroMeshTokens.Space.xxs) {
            Text(date, format: .dateTime.weekday(.abbreviated))
                .font(.caption2)
            Text(date, format: .dateTime.day())
                .font(MacroMeshTokens.TypeStyle.numeric)
        }
        .foregroundStyle(isToday ? MacroMeshTokens.onAccent : dateText)
        .padding(.horizontal, 4)
        .frame(minWidth: 44, minHeight: 52)
        .background(fill, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium))
    }

    @ViewBuilder
    private var olderMealsFooter: some View {
        if let olderError {
            VStack(spacing: 8) {
                Text(olderError)
                    .font(.caption)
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
                .font(.caption)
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
        error = nil
        BackendService.fetchMealHistoryPage(limit: HistoryPaging.pageSize) { result in
            DispatchQueue.main.async {
                loading = false
                switch result {
                case .success(let page):
                    meals = page.meals
                    nextCursor = page.nextCursor
                    olderError = nil
                    error = nil
                case .failure(let err):
                    sessionStore.apply(err)
                    error = err.localizedDescription
                }
            }
        }
    }

    private func refreshMeals() {
        guard !refreshing else { return }
        refreshing = true
        BackendService.fetchMealHistoryPage(limit: HistoryPaging.pageSize) { result in
            DispatchQueue.main.async {
                refreshing = false
                switch result {
                case .success(let page):
                    meals = page.meals
                    nextCursor = page.nextCursor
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
                guard nextCursor == cursor else { return }
                switch result {
                case .success(let page):
                    meals = HistoryPaging.appending(page.meals, to: meals)
                    nextCursor = page.nextCursor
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

    private var dayGroups: [HistorySorting.DayGroup] {
        HistorySorting.groupMealsByDay(visibleMeals)
    }

    private var visibleMeals: [MealResponse] {
        HistorySorting.filteredMeals(meals, query: searchText, filter: selectedFilter)
    }

    private var weeklySummary: HistoryWeeklySummary {
        HistoryWeeklySummary.build(meals: meals)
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

    /// Swaps in the saved version of an edited meal, keeping its place in the list.
    static func replacing(_ updated: MealResponse, in meals: [MealResponse]) -> [MealResponse] {
        guard let id = updated.id, let index = meals.firstIndex(where: { $0.id == id }) else { return meals }
        var copy = meals
        copy[index] = updated
        return copy
    }
}

private struct HistoryFilterBar: View {
    @Binding var selectedFilter: HistoryFilter
    @Binding var searchText: String

    var body: some View {
        HStack(spacing: 10) {
            Menu {
                Picker("History filter", selection: $selectedFilter) {
                    ForEach(HistoryFilter.allCases) { filter in
                        Text(filter.label).tag(filter)
                    }
                }
            } label: {
                Label(selectedFilter.label, systemImage: "line.3.horizontal.decrease.circle")
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(MacroMeshTheme.primaryDark)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(MacroMeshTokens.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .accessibilityLabel("History filter, \(selectedFilter.label)")

            Spacer(minLength: 0)

            if selectedFilter != .all || !searchText.isEmpty {
                Button {
                    selectedFilter = .all
                    searchText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title3)
                        .foregroundColor(MacroMeshTokens.textSecondary)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Clear history filters")
            }
        }
    }
}

private enum HistoryDateFormatter {
    static let dayHeader: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .full
        formatter.timeStyle = .none
        return formatter
    }()
}

private struct HistoryWeeklySummary: Equatable {
    let mealsThisWeek: Int
    let averageCalories: Int?
    let bestProteinDayText: String?

    static func build(meals: [MealResponse]) -> HistoryWeeklySummary {
        let cutoff = Calendar.current.date(byAdding: .day, value: -7, to: Date()) ?? Date().addingTimeInterval(-7 * 86400)
        let calendar = Calendar.current
        let recent: [(MealResponse, Date)] = meals.compactMap { meal in
            guard let date = meal.localMealDate else { return nil }
            guard date >= cutoff else { return nil }
            return (meal, date)
        }

        let count = recent.count
        // Average per logged day, not per meal: "Avg calories" next to a daily goal reads as a daily number.
        let avg: Int? = {
            let loggedDays = Set(recent.map { calendar.startOfDay(for: $0.1) }).count
            guard loggedDays > 0 else { return nil }
            let total = recent.reduce(0.0) { $0 + $1.0.safeTotalCalories }
            let perDay = total / Double(loggedDays)
            return perDay > 0 ? Int(perDay.rounded()) : nil
        }()

        let proteinByDay = Dictionary(grouping: recent) { (_, date) in
            calendar.startOfDay(for: date)
        }.mapValues { items in
            items.reduce(0.0) { $0 + $1.0.safeTotalProtein }
        }

        let bestProteinDay = proteinByDay.max(by: { $0.value < $1.value })
        let bestProteinDayText: String? = {
            guard let bestProteinDay, bestProteinDay.value > 0 else { return nil }
            let formatter = DateFormatter()
            formatter.dateStyle = .medium
            formatter.timeStyle = .none
            return "Best protein day: \(formatter.string(from: bestProteinDay.key)) (\(Int(bestProteinDay.value))g)"
        }()

        return HistoryWeeklySummary(mealsThisWeek: count, averageCalories: avg, bestProteinDayText: bestProteinDayText)
    }
}

private struct HistoryWeeklySummaryCard: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let summary: HistoryWeeklySummary

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 12))
        MMCard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                Text("This week")
                    .font(MacroMeshTokens.TypeStyle.headline)
                    .accessibilityAddTraits(.isHeader)

                layout {
                    HistorySummaryPill(label: "Meals", value: "\(summary.mealsThisWeek)")
                    HistorySummaryPill(label: "Avg per day", value: summary.averageCalories.map { "\($0)" } ?? "—")
                }

                if let best = summary.bestProteinDayText {
                    Text(best)
                        .font(.caption)
                        .foregroundColor(MacroMeshTokens.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Log a few meals to unlock a richer weekly summary.")
                        .font(.caption)
                        .foregroundColor(MacroMeshTokens.textSecondary)
                }
            }
        }
    }
}

private struct HistorySummaryPill: View {
    let label: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundColor(MacroMeshTokens.textSecondary)
            Text(value)
                .font(.headline.weight(.bold))
                .foregroundColor(MacroMeshTheme.text)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
