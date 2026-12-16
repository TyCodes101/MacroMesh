import SwiftUI
import UserNotifications
import UIKit

struct WeeklyReportSheet: View {
    let analytics: AnalyticsResponse?
    let dashboard: DashboardResponse?
    let weightEntries: WeightEntriesResponse?

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationView {
            MacroMeshScreen {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        AppCard(padding: 18) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("This week at a glance")
                                    .font(.title2.weight(.bold))
                                    .foregroundColor(MacroMeshTheme.text)
                                Text("A quick scan of your recent logging and weigh-ins.")
                                    .font(.subheadline)
                                    .foregroundColor(MacroMeshTheme.muted)
                            }
                        }

                        WeeklyAtAGlanceCard(analytics: analytics, dashboard: dashboard, weightEntries: weightEntries)

                        if analytics != nil {
                            AnalyticsSummaryCard(analytics: analytics)
                        }

                        if weightEntries != nil {
                            WeightTrackingCard(response: weightEntries, onLogWeight: {})
                        }

                        if let streaks = dashboard?.streaks {
                            AppCard(padding: 16) {
                                VStack(alignment: .leading, spacing: 10) {
                                    SectionHeader("Momentum", subtitle: streaks.summary ?? "Build consistency one meal at a time.")
                                    HStack(spacing: 10) {
                                        MetricPill(title: "Streak", value: "\(streaks.currentStreakDays)d", icon: "flame.fill", tint: MacroMeshTheme.orange)
                                        MetricPill(title: "Meals", value: "\(streaks.mealsLoggedThisWeek)", icon: "calendar", tint: MacroMeshTheme.primary)
                                        MetricPill(title: "Protein", value: "\(streaks.proteinGoalHitDaysThisWeek)/7", icon: "bolt.fill", tint: MacroMeshTheme.blue)
                                    }
                                }
                            }
                        }

                        AppCard(padding: 14) {
                            Text("Tip: Trends get better with consistency. Log a few meals and 2–3 weigh-ins to unlock clearer insights.")
                                .font(.caption)
                                .foregroundColor(MacroMeshTheme.muted)
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}

private struct WeeklyAtAGlanceCard: View {
    let analytics: AnalyticsResponse?
    let dashboard: DashboardResponse?
    let weightEntries: WeightEntriesResponse?

    var body: some View {
        let tiles = buildTiles()

        return AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Highlights", subtitle: "Real data from your last 7 days.")

                if tiles.isEmpty {
                    EmptyStateCard(
                        icon: "sparkles",
                        title: "Not enough data yet",
                        message: "Log and save a few meals this week to unlock a weekly summary.",
                        buttonTitle: nil,
                        action: nil
                    )
                } else {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        ForEach(tiles) { tile in
                            WeeklyHighlightTile(tile: tile)
                        }
                    }
                }
            }
        }
    }

    private func buildTiles() -> [WeeklyHighlightTileModel] {
        var out: [WeeklyHighlightTileModel] = []

        if let meals = dashboard?.streaks?.mealsLoggedThisWeek, meals > 0 {
            out.append(WeeklyHighlightTileModel(id: "meals", title: "Meals logged", value: "\(meals)", icon: "fork.knife", tint: MacroMeshTheme.primary))
        }

        if let avgCals = analytics?.analytics.sevenDayAverageCalories, avgCals > 0 {
            out.append(WeeklyHighlightTileModel(id: "avg-cals", title: "Avg calories", value: "\(avgCals.displayWhole)", icon: "flame.fill", tint: MacroMeshTheme.orange))
        }

        if let avgProtein = analytics?.analytics.sevenDayAverageProtein, avgProtein > 0 {
            out.append(WeeklyHighlightTileModel(id: "avg-protein", title: "Avg protein", value: "\(avgProtein.displayWhole)g", icon: "bolt.heart.fill", tint: MacroMeshTheme.primary))
        }

        if let delta = weightDeltaLast7Days {
            out.append(WeeklyHighlightTileModel(id: "weight", title: "Weight change", value: String(format: "%+.1f lbs", delta), icon: "scalemass", tint: delta > 0 ? MacroMeshTheme.orange : MacroMeshTheme.blue))
        }

        if let best = analytics?.analytics.highestProteinDay {
            out.append(WeeklyHighlightTileModel(id: "best-protein", title: "Best protein day", value: "\(best.protein.displayWhole)g", icon: "star.fill", tint: MacroMeshTheme.purple))
        }

        // Prefer showing 4 tiles max for hierarchy.
        return Array(out.prefix(4))
    }

    private var weightDeltaLast7Days: Double? {
        let parsed = (weightEntries?.entries ?? []).compactMap { entry -> (Date, Double)? in
            guard let date = DateParser.parseMealDate(entry.date) else { return nil }
            return (date, entry.weightLbs)
        }
        .sorted { $0.0 < $1.0 }

        let cutoff = Calendar.current.date(byAdding: .day, value: -7, to: Date()) ?? Date().addingTimeInterval(-7 * 86400)
        let window = parsed.filter { $0.0 >= cutoff }
        guard let first = window.first?.1, let last = window.last?.1, window.count >= 2 else { return nil }
        return last - first
    }
}

private struct WeeklyHighlightTileModel: Identifiable {
    let id: String
    let title: String
    let value: String
    let icon: String
    let tint: Color
}

private struct WeeklyHighlightTile: View {
    let tile: WeeklyHighlightTileModel

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: tile.icon)
                    .foregroundColor(tile.tint)
                Spacer()
            }
            Text(tile.value)
                .font(.title3.weight(.bold))
                .foregroundColor(MacroMeshTheme.text)
                .minimumScaleFactor(0.75)
            Text(tile.title)
                .font(.caption.weight(.semibold))
                .foregroundColor(MacroMeshTheme.muted)
        }
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 96, alignment: .leading)
        .background(MacroMeshTheme.cardSubtle.opacity(0.7))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

enum ReminderSlot: String, CaseIterable, Codable, Identifiable {
    case breakfast, lunch, dinner, weighIn

    var id: String { rawValue }
    var title: String { self == .weighIn ? "Weekly weigh-in" : rawValue.capitalized }
    var body: String {
        switch self {
        case .breakfast: "Add breakfast to your log."
        case .lunch: "Log lunch in a few seconds."
        case .dinner: "Add dinner when you have a moment."
        case .weighIn: "Add this week’s weight to keep your trend up to date."
        }
    }
    var defaultTime: Int {
        switch self {
        case .breakfast: 8 * 60
        case .lunch: 12 * 60 + 30
        case .dinner: 18 * 60 + 30
        case .weighIn: 7 * 60 + 30
        }
    }
    static let meals: [Self] = [.breakfast, .lunch, .dinner]
}

struct MealReminderSettings: Codable, Equatable {
    static let key = "macroMesh.reminders.settings"
    var enabled: Set<ReminderSlot> = []
    var times: [ReminderSlot: Int] = [:]

    func minutes(for slot: ReminderSlot) -> Int { times[slot] ?? slot.defaultTime }
}

struct ReminderMeal: Codable, Equatable {
    let type: String?
    let loggedAt: Date
    var id: String? = nil

    func slot(in calendar: Calendar) -> ReminderSlot? {
        if let type, !type.isEmpty { return ReminderSlot.meals.first { $0.rawValue == type.lowercased() } }
        let time = calendar.component(.hour, from: loggedAt) * 60 + calendar.component(.minute, from: loggedAt)
        if time < 630 { return .breakfast }
        if time <= 900 { return .lunch }
        return .dinner
    }
}

@MainActor
protocol MealNotificationCenter {
    func authorization() async -> UNAuthorizationStatus
    func requestPermission() async throws -> Bool
    func pendingIDs() async -> [String]
    func remove(_ ids: [String])
    func add(_ request: UNNotificationRequest) async throws
}

@MainActor
struct SystemMealNotificationCenter: MealNotificationCenter {
    let center = UNUserNotificationCenter.current()
    func authorization() async -> UNAuthorizationStatus { await center.notificationSettings().authorizationStatus }
    func requestPermission() async throws -> Bool { try await center.requestAuthorization(options: [.alert, .sound]) }
    func pendingIDs() async -> [String] { await center.pendingNotificationRequests().map(\.identifier) }
    func remove(_ ids: [String]) { center.removePendingNotificationRequests(withIdentifiers: ids) }
    func add(_ request: UNNotificationRequest) async throws { try await center.add(request) }
}

@MainActor
final class MealReminderScheduler: ObservableObject {
    static let shared = MealReminderScheduler(center: SystemMealNotificationCenter())
    static let prefix = "macromesh.meal."
    private static let mealCacheKey = "macroMesh.reminders.today"
    private struct MealCache: Codable {
        let owner: String?
        let entries: [ReminderMeal]
    }
    @Published private(set) var settings: MealReminderSettings
    @Published private(set) var authorization: UNAuthorizationStatus = .notDetermined
    @Published private(set) var requestingPermission = false
    @Published private(set) var scheduleFailed = false
    private let center: any MealNotificationCenter
    private let defaults: UserDefaults
    private var meals: [ReminderMeal] = []
    private var owner: String?
    private var revision = 0
    private var mealRevision = 0
    private var resetVersion = 0
    private var rebuildTask: Task<Void, Never>?
    private var pendingDestination: ReminderSlot?

    init(center: any MealNotificationCenter, defaults: UserDefaults = .standard) {
        self.center = center
        self.defaults = defaults
        settings = defaults.data(forKey: MealReminderSettings.key)
            .flatMap { try? JSONDecoder().decode(MealReminderSettings.self, from: $0) } ?? MealReminderSettings()
        if let data = defaults.data(forKey: Self.mealCacheKey), let cache = try? JSONDecoder().decode(MealCache.self, from: data) {
            owner = cache.owner
            meals = cache.entries
        }
    }

    var allowed: Bool { [.authorized, .provisional, .ephemeral].contains(authorization) }

    func setEnabled(_ on: Bool, for slot: ReminderSlot) async {
        if on {
            guard !requestingPermission else { return }
            requestingPermission = true
            let resetMarker = resetVersion
            authorization = await center.authorization()
            if authorization == .notDetermined {
                _ = try? await center.requestPermission()
                authorization = await center.authorization()
            }
            requestingPermission = false
            guard allowed, resetMarker == resetVersion else { return }
            settings.enabled.insert(slot)
        } else {
            settings.enabled.remove(slot)
        }
        Telemetry.shared.record(.reminderToggled, ["slot": .text(slot.rawValue), "on": .flag(on)])
        save()
        refreshMeals()
    }

    func changeTime(_ date: Date, for slot: ReminderSlot, calendar: Calendar = .autoupdatingCurrent) {
        settings.times[slot] = calendar.component(.hour, from: date) * 60 + calendar.component(.minute, from: date)
        save()
        rebuild()
    }

    private func save() { defaults.set(try? JSONEncoder().encode(settings), forKey: MealReminderSettings.key) }

    func reset() {
        resetVersion += 1
        mealRevision += 1
        meals = []
        owner = nil
        settings = MealReminderSettings()
        pendingDestination = nil
        defaults.removeObject(forKey: MealReminderSettings.key)
        defaults.removeObject(forKey: Self.mealCacheKey)
        rebuild()
    }

    func prepareOwner(_ userID: String) {
        guard owner != userID else { return }
        owner = userID
        meals = []
        saveMealCache()
        refreshMeals()
    }

    func refreshMeals() {
        mealRevision += 1
        let requestedRevision = mealRevision
        rebuild()
        guard !settings.enabled.isDisjoint(with: ReminderSlot.meals),
              !ProcessInfo.processInfo.arguments.contains("--macromesh-ui-testing"),
              !ProcessInfo.processInfo.arguments.contains("--macromesh-onboarding-testing") else { return }
        BackendService.fetchMeals { [weak self] result in
            Task { @MainActor in
                guard let self, self.mealRevision == requestedRevision, case .success(let entries) = result else { return }
                self.meals = entries.compactMap { meal in
                    guard let date = meal.localMealDate else { return nil }
                    return ReminderMeal(type: meal.mealType, loggedAt: date, id: meal.id)
                }
                self.saveMealCache()
                self.rebuild()
            }
        }
    }

    func didSave(type: String?, id: String, date: Date) {
        meals.removeAll { $0.id == id }
        meals.append(ReminderMeal(type: type, loggedAt: date, id: id))
        saveMealCache()
        rebuild()
    }

    func didDelete(id: String) {
        meals.removeAll { $0.id == id }
        saveMealCache()
        rebuild()
    }

    private func saveMealCache() {
        let today = meals.filter { Calendar.autoupdatingCurrent.isDateInToday($0.loggedAt) }
        if today.isEmpty {
            defaults.removeObject(forKey: Self.mealCacheKey)
        } else {
            defaults.set(try? JSONEncoder().encode(MealCache(owner: owner, entries: today)), forKey: Self.mealCacheKey)
        }
    }

    func rebuild() {
        revision += 1
        guard rebuildTask == nil else { return }
        rebuildTask = Task {
            defer { rebuildTask = nil }
            while !Task.isCancelled {
                let current = revision
                await reschedule()
                if current == revision { break }
            }
        }
    }

    func reschedule(now: Date = Date(), calendar: Calendar = .autoupdatingCurrent) async {
        authorization = await center.authorization()
        if authorization == .denied, !settings.enabled.isEmpty {
            settings.enabled.removeAll()
            save()
        }
        let ids = await center.pendingIDs().filter { $0.hasPrefix(Self.prefix) }
        center.remove(ids)
        scheduleFailed = false
        guard allowed else { return }
        for request in Self.requests(settings: settings, meals: meals, now: now, calendar: calendar) {
            do { try await center.add(request) }
            catch { scheduleFailed = true }
        }
    }

    static func coveredSlots(meals: [ReminderMeal], now: Date, calendar: Calendar) -> Set<ReminderSlot> {
        let today = meals.filter { calendar.isDate($0.loggedAt, inSameDayAs: now) }
        return today.count >= 3 ? Set(ReminderSlot.meals) : Set(today.compactMap { $0.slot(in: calendar) })
    }

    static func requests(settings: MealReminderSettings, meals: [ReminderMeal], now: Date, calendar: Calendar) -> [UNNotificationRequest] {
        let covered = coveredSlots(meals: meals, now: now, calendar: calendar)
        let today = calendar.startOfDay(for: now)
        let dayFormatter = DateFormatter()
        dayFormatter.locale = Locale(identifier: "en_US_POSIX")
        dayFormatter.calendar = Calendar(identifier: .gregorian)
        dayFormatter.timeZone = calendar.timeZone
        dayFormatter.dateFormat = "yyyy-MM-dd"
        return (0..<7).flatMap { offset -> [UNNotificationRequest] in
            guard let day = calendar.date(byAdding: .day, value: offset, to: today) else { return [] }
            return ReminderSlot.allCases.compactMap { slot in
                guard settings.enabled.contains(slot), offset != 0 || !covered.contains(slot),
                      slot != .weighIn || calendar.component(.weekday, from: day) == 2 else { return nil }
                let minutes = settings.minutes(for: slot)
                guard let date = calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: day),
                      calendar.isDate(date, inSameDayAs: day), date > now else { return nil }
                let content = UNMutableNotificationContent()
                content.title = slot.title
                content.body = slot.body
                content.sound = .default
                let components = calendar.dateComponents([.calendar, .timeZone, .year, .month, .day, .hour, .minute], from: date)
                return UNNotificationRequest(identifier: "\(prefix)\(slot.rawValue).\(dayFormatter.string(from: day))",
                    content: content, trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
            }
        }
    }

    static func slot(for identifier: String) -> ReminderSlot? {
        guard identifier.hasPrefix(prefix) else { return nil }
        return ReminderSlot(rawValue: String(identifier.dropFirst(prefix.count).prefix { $0 != "." }))
    }

    func canPresent(_ slot: ReminderSlot) -> Bool {
        allowed && settings.enabled.contains(slot)
            && !Self.coveredSlots(meals: meals, now: Date(), calendar: .autoupdatingCurrent).contains(slot)
    }

    func open(_ slot: ReminderSlot) {
        Telemetry.shared.record(.reminderOpened, ["slot": .text(slot.rawValue)])
        pendingDestination = slot
        NotificationCenter.default.post(name: .macroMeshReminderOpened, object: nil)
    }

    func takeDestination() -> ReminderSlot? {
        defer { pendingDestination = nil }
        return pendingDestination
    }
}

struct ReminderControls: View {
    @ObservedObject var scheduler = MealReminderScheduler.shared
    @Environment(\.openURL) private var openURL
    var slots = ReminderSlot.allCases

    var body: some View {
        Section {
            ForEach(slots) { slot in
                Toggle(slot.title, isOn: Binding(get: { scheduler.allowed && scheduler.settings.enabled.contains(slot) },
                    set: { on in Task { await scheduler.setEnabled(on, for: slot) } }))
                    .disabled(scheduler.requestingPermission || scheduler.authorization == .denied)
                    .accessibilityIdentifier("reminder-\(slot.rawValue)")
                if scheduler.allowed && scheduler.settings.enabled.contains(slot) {
                    DatePicker(slot == .weighIn ? "Monday at" : "\(slot.title) time", selection: time(for: slot), displayedComponents: .hourAndMinute)
                }
            }
            if scheduler.authorization == .denied {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
            }
        } footer: {
            Text(status)
        }
    }

    private var status: String {
        if scheduler.requestingPermission { return "Waiting for notification permission." }
        if scheduler.authorization == .denied { return "Notifications are off for MacroMesh in iOS Settings." }
        if scheduler.scheduleFailed { return "Some reminders couldn’t be scheduled. Change a reminder or reopen the app to retry." }
        let enabled = slots.filter { scheduler.settings.enabled.contains($0) }.map { $0.title.lowercased() }
        guard scheduler.allowed, !enabled.isEmpty else { return "Reminders are off." }
        return "Reminders are on for \(ListFormatter.localizedString(byJoining: enabled))."
    }

    private func time(for slot: ReminderSlot) -> Binding<Date> {
        let calendar = Calendar.autoupdatingCurrent
        return Binding(get: {
            let minutes = scheduler.settings.minutes(for: slot)
            return calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date()) ?? Date()
        }, set: { scheduler.changeTime($0, for: slot) })
    }
}

struct RemindersEntrySheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form { ReminderControls() }
                .navigationTitle("Reminders")
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
        }
        .tint(MacroMeshTheme.primary)
        .task { MealReminderScheduler.shared.refreshMeals() }
    }
}

struct PrivacyAboutSheet: View {
    @AppStorage(AppErrorReporter.preferenceKey) private var shareDiagnostics = false
    @AppStorage(Telemetry.preferenceKey) private var shareUsageStats = false
    let isGuest: Bool

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationView {
            MacroMeshScreen {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        AppCard(padding: 18) {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("Privacy & About")
                                    .font(.title2.weight(.bold))
                                    .foregroundColor(MacroMeshTheme.text)
                                Text(isGuest ? "Guest mode is always available. You can sign in when you want." : "You’re signed in. Your data is associated with your account.")
                                    .font(.subheadline)
                                    .foregroundColor(MacroMeshTheme.muted)
                            }
                        }

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 12) {
                                SectionHeader("Privacy & Data", subtitle: "Choose what you share.")
                                PrivacyBulletRow(systemImage: "chart.bar", text: "Saved meals and goals power your daily totals and trends. Guest data can also be stored on our servers.")
                                PrivacyBulletRow(systemImage: "message", text: "With AI logging on, OpenAI can process messages and meal context before you save. Change this in Profile.")
                                PrivacyBulletRow(systemImage: "trash.fill", text: isGuest ? "Use Delete my data in Profile to remove your guest records." : "Export or delete your account data from Profile.")
                                Text("MacroMesh estimates nutrition. It isn't medical advice. Talk to a doctor or dietitian about medical needs.")
                                Toggle("Share crash and connection diagnostics", isOn: $shareDiagnostics)
                                    .onChange(of: shareDiagnostics) { _, allowed in CrashReporting.configure(consent: allowed) }
                                Text("Includes app and OS versions, crash details, and connection error types. Sentry receives anonymous error reports when configured.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                Toggle("Share usage stats", isOn: Binding(get: { shareUsageStats }, set: { enabled in
                                    shareUsageStats = enabled
                                    Telemetry.shared.setEnabled(enabled)
                                }))
                                Text("A random install ID links actions like saving a meal. These events exclude food names and meal text. Turning this off clears unsent events.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 12) {
                                SectionHeader("Policies & Help")
                                Link("What we collect and why", destination: AppConfig.dataUseURL)
                                Link("Terms of Service", destination: AppConfig.termsURL)
                                Link(destination: AppConfig.privacyPolicyURL) {
                                    Label("Privacy Policy", systemImage: "doc.text")
                                        .font(.subheadline.weight(.semibold))
                                }
                                .accessibilityHint("Opens the MacroMesh privacy policy in Safari.")
                                Link(destination: AppConfig.supportURL) {
                                    Label("Support", systemImage: "questionmark.circle")
                                        .font(.subheadline.weight(.semibold))
                                }
                                .accessibilityHint("Opens MacroMesh support in Safari.")
                            }
                        }

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 10) {
                                SectionHeader("About MacroMesh", subtitle: "A calmer way to stay consistent.")
                                Text("MacroMesh helps you log meals naturally, review every estimate before saving, and track calories + macros over time.")
                                    .font(.subheadline)
                                    .foregroundColor(MacroMeshTheme.muted)
                                Text("Consistency beats perfection — one saved meal at a time.")
                                    .font(.caption)
                                    .foregroundColor(MacroMeshTheme.muted)
                            }
                        }

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 10) {
                                SectionHeader("Version")
                                HStack {
                                    Text("MacroMesh")
                                        .font(.headline)
                                        .foregroundColor(MacroMeshTheme.text)
                                    Spacer()
                                }
                                Text("Version \(appVersion) (\(buildNumber))")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundColor(MacroMeshTheme.text)
                                    .accessibilityLabel("App version \(appVersion), build \(buildNumber)")
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—"
    }

    private var buildNumber: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "—"
    }

}

private struct PrivacyBulletRow: View {
    let systemImage: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: systemImage)
                .foregroundColor(MacroMeshTheme.primary)
                .frame(width: 20)
            Text(text)
                .font(.subheadline)
                .foregroundColor(MacroMeshTheme.text)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}
