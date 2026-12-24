import Charts
import SwiftUI

struct ProgressScreenView: View {
    @EnvironmentObject private var sessionStore: SessionStore
    @Environment(\.scenePhase) private var scenePhase

    @State private var isOnScreen = false
    @State private var reloadAfterLoading = false
    @State private var range: ProgressRange = .days30
    @State private var loading = false
    @State private var error: String?

    @State private var analytics: AnalyticsResponse?
    @State private var weightEntries: WeightEntriesResponse?
    @State private var profile: ProfileData?
    @State private var streakDays = 0
    @State private var showWeightSheet = false
    @State private var unsavedWeight: Double?

    private let stabilityReporter = ConsoleStabilityReporter()

    var body: some View {
        NavigationStack {
            ZStack {
                MacroMeshTokens.groupedBackground.ignoresSafeArea()
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if loading, weightEntries == nil {
                            VStack(alignment: .leading, spacing: 14) {
                                WeightSummary(weight: 150, changeLast7Days: 1, onLogWeight: {})
                                RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium)
                                    .fill(MacroMeshTokens.field)
                                    .frame(height: 220)
                            }
                            .redacted(reason: .placeholder)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Loading progress")
                        } else {
                            if let error {
                                InlineRecoveryCard(message: error) {
                                    // "Try again" repeats what failed, so a weight that wasn't saved isn't quietly dropped.
                                    if let unsavedWeight { logWeight(unsavedWeight) } else { load() }
                                }
                            }

                            if let weight = currentWeight ?? latestWeight {
                                WeightSummary(weight: weight, changeLast7Days: trustedWeightDeltaLast7Days,
                                              onLogWeight: { showWeightSheet = true })
                            } else {
                                EmptyStateCard(title: "No weigh-ins yet", message: "Your weight and its trend show here.",
                                               buttonTitle: "Log weight", action: { showWeightSheet = true })
                            }
                            if let chartTrendModel, !(weightEntries?.entries.isEmpty ?? true) {
                                WeightChart(
                                    points: chartTrendModel.trustedPoints,
                                    range: $range,
                                    excludedCount: chartTrendModel.excludedCount
                                )
                            }
                            WeighInList(rows: WeighInList.rows(from: weightEntries))
                            if WeekFacts.hasContent(analytics: analytics, streakDays: streakDays) {
                                WeekFacts(analytics: analytics, streakDays: streakDays, dailyCalorieGoal: profile?.dailyCalorieGoal)
                            }
                        }
                    }
                    .padding(.horizontal, MacroMeshTokens.margin)
                    .padding(.top, 12)
                    .padding(.bottom, 16)
                }
            }
            .macroMeshTabBarSpacer()
            .navigationBarTitleDisplayMode(.inline)
            .navigationTitle("Progress")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button(action: load) {
                        Image(systemName: "arrow.clockwise")
                            .foregroundStyle(MacroMeshTokens.accent)
                            .frame(minWidth: 44, minHeight: 44)
                    }
                    .disabled(loading)
                    .accessibilityLabel("Refresh Progress")
                }
            }
            .onAppear {
                isOnScreen = true
                load()
            }
            .onDisappear { isOnScreen = false }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active, isOnScreen { load() }
            }
            // Apple Health weigh-ins arrive after the app opens, often while this screen is already showing.
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshTargetsChanged)) { _ in
                if isOnScreen { load() }
            }
            .sheet(isPresented: $showWeightSheet) {
                WeightEntrySheet(weightEntries: weightEntries, latestWeight: currentWeight ?? latestWeight, onSave: logWeight)
            }
        }
    }

    private var latestWeight: Double? {
        weightEntries?.trend.latestWeightLbs ?? analytics?.weightTrend.latestWeightLbs ?? profile?.weightLbs
    }

    private var chartTrendModel: WeightTrendModel? {
        guard let entries = weightEntries?.entries else { return nil }
        if range == .days30 { return trendModel }
        return WeightTrendModel.build(entries: entries, range: range)
    }

    private var trendModel: WeightTrendModel? {
        guard let entries = weightEntries?.entries else { return nil }
        return WeightTrendModel.build(entries: entries, range: .days30)
    }

    private var currentWeight: Double? {
        // Use the latest sanitized + de-duped weigh-in as the "current" weight,
        // even if it’s excluded from trend math.
        trendModel?.rawPoints.max(by: { $0.date < $1.date })?.weightLbs
    }

    private var trustedWeightDeltaLast7Days: Double? {
        guard let model = trendModel else { return nil }
        return model.trustedDeltaLast7Days
    }

    private func logWeight(_ weight: Double) {
        BackendService.createWeightEntry(weightLbs: weight) { result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    unsavedWeight = nil
                    load()
                case .failure(let err):
                    sessionStore.apply(err)
                    unsavedWeight = weight
                    error = RetryCopy.nonDestructiveFailure(action: "save that weight", error: err)
                }
            }
        }
    }

    private func load() {
        guard !loading else {
            // The running load may have started before the change this one is for.
            reloadAfterLoading = true
            return
        }
        loading = true
        if unsavedWeight == nil { error = nil }

        let group = DispatchGroup()

        group.enter()
        BackendService.fetchGrowthData { summary, result in
            DispatchQueue.main.async {
                if let summary { analytics = summary }
                defer { group.leave() }
                switch result {
                case .success(let response):
                    weightEntries = response
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Progress", message: err.localizedDescription))
                    error = RetryCopy.nonDestructiveFailure(action: "load Progress", error: err)
                }
            }
        }

        group.enter()
        BackendService.fetchProfile { result in
            DispatchQueue.main.async {
                defer { group.leave() }
                if case .success(let response) = result {
                    profile = response
                }
            }
        }

        group.enter()
        BackendService.fetchDashboard { result in
            DispatchQueue.main.async {
                defer { group.leave() }
                if case .success(let response) = result {
                    streakDays = response.streaks?.currentStreakDays ?? 0
                }
            }
        }

        group.notify(queue: .main) {
            loading = false
            if reloadAfterLoading {
                reloadAfterLoading = false
                load()
            }
        }
    }
}

private struct WeightSummary: View {
    let weight: Double
    let changeLast7Days: Double?
    let onLogWeight: () -> Void

    private var weightText: String { String(format: "%.1f lbs", weight) }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack {
                    SectionHeader("Weight").fixedSize()
                    Spacer(minLength: 8)
                    logButton.fixedSize()
                }
                VStack(alignment: .leading, spacing: 0) {
                    SectionHeader("Weight")
                    logButton
                }
            }
            Text(weightText)
                .font(.mm(size: 46, .bold, relativeTo: .largeTitle).monospacedDigit())
                .tracking(-1.5)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .accessibilityLabel("Current weight")
                .accessibilityValue(weightText)
            if let changeText {
                Text(changeText)
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var logButton: some View {
        Button("Log weight", action: onLogWeight)
            .font(.mm(.subheadline, .semibold))
            .foregroundStyle(MacroMeshTokens.accent)
            .buttonStyle(TextButtonStyle())
    }

    private var changeText: String? {
        guard let change = changeLast7Days else { return nil }
        if abs(change) < 0.2 { return "Steady over 7 days" }
        return "\(change < 0 ? "Down" : "Up") \(String(format: "%.1f", abs(change))) lbs over 7 days"
    }
}

enum ProgressRange: String, CaseIterable, Identifiable {
    case days7 = "7D"
    case days30 = "30D"
    case days90 = "90D"
    case all = "All"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .days7: "Last 7 days"
        case .days30: "Last 30 days"
        case .days90: "Last 90 days"
        case .all: "All time"
        }
    }
}

struct ProgressRangePicker: View {
    @Binding var range: ProgressRange

    var body: some View {
        Menu {
            Picker("Time range", selection: $range) {
                ForEach(ProgressRange.allCases) { option in
                    Text(option.title).tag(option)
                }
            }
        } label: {
            HStack(spacing: MacroMeshTokens.Space.xs) {
                Text(range.title)
                Image(systemName: "chevron.down")
                    .imageScale(.small)
                    .accessibilityHidden(true)
            }
            .font(.mm(.subheadline, .semibold))
            .foregroundStyle(MacroMeshTokens.accent)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Select time range")
        .accessibilityValue(range.title)
    }
}

struct WeightChartPoint: Identifiable, Equatable {
    let date: Date
    let weightLbs: Double

    var id: Date { date }
}

private struct WeightTrendModel: Equatable {
    let rawPoints: [WeightChartPoint]
    let trustedPoints: [WeightChartPoint]
    let excludedCount: Int

    let trustedDeltaLast7Days: Double?

    // MARK: - Tuning
    private static let maxNormalDailyDelta: Double = 5
    private static let maxNormalWeeklyDelta: Double = 10

    static func build(entries: [WeightEntry], range: ProgressRange) -> WeightTrendModel {
        // 1) sanitize invalid/future points
        // 2) de-dupe same-day points (keep latest)
        // 3) apply range filter
        let sanitized = WeightChartSanitizer.sanitize(entries: entries)
        let deduped = WeightChartSanitizer.dedupeLatestPerDay(sanitized)
            .sorted { $0.date < $1.date }
            .map { WeightChartPoint(date: $0.date, weightLbs: $0.weight) }

        let cutoff: Date?
        switch range {
        case .days7:
            cutoff = Calendar.current.date(byAdding: .day, value: -7, to: Date())
        case .days30:
            cutoff = Calendar.current.date(byAdding: .day, value: -30, to: Date())
        case .days90:
            cutoff = Calendar.current.date(byAdding: .day, value: -90, to: Date())
        case .all:
            cutoff = nil
        }

        let raw: [WeightChartPoint]
        if let cutoff {
            raw = deduped.filter { $0.date >= cutoff }
        } else {
            raw = deduped
        }

        let trusted = buildTrustedTrendPoints(raw)
        let excludedCount = max(raw.count - trusted.count, 0)

        let delta7 = computeTrustedDeltaLast7Days(trusted)

        return WeightTrendModel(
            rawPoints: raw,
            trustedPoints: trusted,
            excludedCount: excludedCount,
            trustedDeltaLast7Days: delta7
        )
    }

    private static func buildTrustedTrendPoints(_ points: [WeightChartPoint]) -> [WeightChartPoint] {
        let sorted = points.sorted { $0.date < $1.date }
        guard sorted.count >= 2 else { return sorted }

        var trusted: [WeightChartPoint] = [sorted[0]]

        for next in sorted.dropFirst() {
            guard let prev = trusted.last else { break }

            let days = max(Calendar.current.dateComponents([.day], from: prev.date, to: next.date).day ?? 1, 1)
            let perDay = abs(next.weightLbs - prev.weightLbs) / Double(days)

            guard perDay <= maxNormalDailyDelta else {
                continue
            }

            trusted.append(next)
        }

        return trusted
    }

    private static func computeTrustedDeltaLast7Days(_ points: [WeightChartPoint]) -> Double? {
        let cutoff = Calendar.current.date(byAdding: .day, value: -7, to: Date()) ?? Date().addingTimeInterval(-7 * 86400)
        let window = points.filter { $0.date >= cutoff }.sorted { $0.date < $1.date }
        guard let first = window.first?.weightLbs, let last = window.last?.weightLbs, window.count >= 2 else { return nil }
        let delta = last - first
        // Don’t report massive weekly changes if the remaining "trusted" window is still unstable.
        guard abs(delta) <= maxNormalWeeklyDelta else { return nil }
        return delta
    }
}

private struct WeightChart: View {
    let points: [WeightChartPoint]
    @Binding var range: ProgressRange
    let excludedCount: Int

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var selectedPoint: WeightChartPoint? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ProgressRangePicker(range: $range)
            if points.isEmpty {
                Text("No weigh-ins in this range.")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            } else {
                chart
            }
            if excludedCount > 0 {
                Text("The chart leaves out \(excludedCount) unusual weigh-in\(excludedCount == 1 ? "" : "s").")
                    .font(.mm(.caption))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
        }
        .onChange(of: points) { _, _ in selectedPoint = nil }
    }

    private var chart: some View {
        Chart {
            chartContent
        }
        .chartYScale(domain: yDomain)
        .chartXScale(domain: xDomain)
        .chartXAxis {
            AxisMarks(values: axisDates) { value in
                AxisGridLine().foregroundStyle(.clear)
                AxisTick().foregroundStyle(.clear)
                AxisValueLabel(
                    centered: false,
                    anchor: dynamicTypeSize.isAccessibilitySize ? .top : nil,
                    collisionResolution: dynamicTypeSize.isAccessibilitySize ? .disabled : .automatic
                ) {
                    if let date = value.as(Date.self) {
                        Text(Self.axisDateFormatter.string(from: date))
                            .font(.mm(.caption2))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                            .fixedSize(horizontal: dynamicTypeSize.isAccessibilitySize, vertical: true)
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { value in
                AxisGridLine().foregroundStyle(MacroMeshTokens.separator)
                AxisValueLabel {
                    if let weight = value.as(Double.self) {
                        Text(weight.formatted(.number.precision(.fractionLength(0...1))))
                            .font(.mm(.caption2))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                }
            }
        }
        .frame(height: 240)
        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: points)
        .accessibilityLabel("Weight trend chart")
        .accessibilityValue("\(range.title), \(points.count) weigh-ins")
        .accessibilityIdentifier("progress-weigh-ins-chart")
        .chartOverlay { proxy in
            GeometryReader { geometry in
                Rectangle().fill(.clear).contentShape(Rectangle())
                    .onTapGesture(coordinateSpace: .local) { location in
                        guard let plotFrame = proxy.plotFrame else { return }
                        let plot = geometry[plotFrame]
                        guard plot.contains(location) else { return }
                        guard let date: Date = proxy.value(atX: location.x - plot.minX) else { return }
                        selectedPoint = nearestPoint(to: date)
                    }
            }
        }
        .overlay(alignment: .topLeading) {
            if let selectedPoint {
                chartTooltip(point: selectedPoint)
                    .padding(.top, 8)
                    .padding(.leading, 8)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }

    @ChartContentBuilder
    private var chartContent: some ChartContent {
        ForEach(points) { point in
            LineMark(
                x: .value("Date", point.date),
                y: .value("Weight in pounds", point.weightLbs)
            )
            .foregroundStyle(MacroMeshTokens.accent)
            .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .butt, lineJoin: .miter))
            .accessibilityLabel(Text(point.date, format: .dateTime.month().day().year()))
            .accessibilityValue(Text("\(point.weightLbs, specifier: "%.1f") pounds"))
        }

        // Every weigh-in has its own mark, so one on its own still shows.
        ForEach(points) { point in
            PointMark(
                x: .value("Date", point.date),
                y: .value("Weight in pounds", point.weightLbs)
            )
            .symbol(.square)
            .symbolSize(36)
            .foregroundStyle(MacroMeshTokens.accent)
            .accessibilityHidden(true)
        }

        if let selectedPoint {
            RuleMark(x: .value("Selected", selectedPoint.date))
                .foregroundStyle(MacroMeshTheme.border)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                .accessibilityHidden(true)
        }
    }

    private var xDomain: ClosedRange<Date> {
        guard let first = points.first?.date, let last = points.last?.date else {
            let now = Date()
            return now...now
        }

        let fraction = dynamicTypeSize.isAccessibilitySize ? 0.28 : 0.10
        let padding = max(last.timeIntervalSince(first) * fraction, 86_400)
        return first.addingTimeInterval(-padding)...last.addingTimeInterval(padding)
    }

    private var axisDates: [Date] {
        let count = min(points.count, dynamicTypeSize.isAccessibilitySize ? 2 : 4)
        guard count > 1 else { return points.map(\.date) }
        return (0..<count).map { tick in
            points[tick * (points.count - 1) / (count - 1)].date
        }
    }

    private static let axisDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("Md")
        return formatter
    }()

    private var yDomain: ClosedRange<Double> {
        let values = points.map(\.weightLbs)
        guard let minValue = values.min(), let maxValue = values.max() else { return 0...1 }
        let padding = max((maxValue - minValue) * 0.12, 1)
        return (minValue - padding)...(maxValue + padding)
    }

    private func nearestPoint(to date: Date) -> WeightChartPoint? {
        guard !points.isEmpty else { return nil }
        return points.min(by: { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) })
    }

    private static let tooltipDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter
    }()

    @ViewBuilder
    private func chartTooltip(point: WeightChartPoint) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(String(format: "%.1f lbs", point.weightLbs))
                .font(.mm(.caption, .bold))
                .foregroundColor(MacroMeshTokens.textPrimary)
            Text(Self.tooltipDateFormatter.string(from: point.date))
                .font(.mm(.caption2))
                .foregroundColor(MacroMeshTokens.textSecondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(MacroMeshTokens.surface)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(MacroMeshTheme.border, lineWidth: 1)
        )
    }
}

/// Newest first, with the change since the weigh-in before it.
private struct WeighInList: View {
    struct Row: Identifiable {
        let id: String
        let date: Date
        let weight: Double
        let change: Double?
    }

    static let collapsedCount = 5
    let rows: [Row]
    @State private var showsAll = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    static func rows(from response: WeightEntriesResponse?) -> [Row] {
        let entries = WeightChartSanitizer.dedupeLatestPerDay(WeightChartSanitizer.sanitize(entries: response?.entries ?? []))
            .sorted { $0.date > $1.date }
        return entries.enumerated().map { index, entry in
            let previous = entries.dropFirst(index + 1).first
            return Row(id: entry.id, date: entry.date, weight: entry.weight, change: previous.map { entry.weight - $0.weight })
        }
    }

    var body: some View {
        if !rows.isEmpty {
            AppCard {
                VStack(alignment: .leading, spacing: 4) {
                    SectionHeader("Weigh-ins")
                    ForEach(showsAll ? rows : Array(rows.prefix(Self.collapsedCount))) { row in
                        let stacked = dynamicTypeSize.isAccessibilitySize
                        let layout = stacked
                            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
                        layout {
                            Text(row.date, format: .dateTime.month(.abbreviated).day())
                                .foregroundStyle(MacroMeshTokens.textPrimary)
                            if !stacked { Spacer(minLength: 8) }
                            if let change = row.change, abs(change) >= 0.05 {
                                Text(String(format: "%+.1f", change))
                                    .foregroundStyle(MacroMeshTokens.textSecondary)
                                    .accessibilityLabel("Change \(String(format: "%+.1f", change)) pounds")
                            }
                            Text(String(format: "%.1f lbs", row.weight))
                                .foregroundStyle(MacroMeshTokens.textPrimary)
                        }
                        .font(.mm(.body).monospacedDigit())
                        .padding(.vertical, 8)
                        .accessibilityElement(children: .combine)
                    }
                    if rows.count > Self.collapsedCount, !showsAll {
                        Button("Show more") { showsAll = true }
                            .font(.mm(.callout, .medium))
                            .foregroundStyle(MacroMeshTokens.accent)
                            .buttonStyle(TextButtonStyle())
                    }
                }
            }
        }
    }
}

/// The last seven days of food. A fact with nothing behind it is left out.
private struct WeekFacts: View {
    let analytics: AnalyticsResponse?
    let streakDays: Int
    let dailyCalorieGoal: Int?

    static func hasContent(analytics: AnalyticsResponse?, streakDays: Int) -> Bool {
        (analytics?.analytics.sevenDayAverageCalories ?? 0) > 0 || streakDays > 0
    }

    var body: some View {
        let average = analytics?.analytics.sevenDayAverageCalories ?? 0
        AppCard {
            VStack(alignment: .leading, spacing: 4) {
                SectionHeader("Last 7 days")
                if average.isFinite, average > 0 {
                    calories(average: average, goal: Double(dailyCalorieGoal ?? 0))
                }
                ForEach(facts) { fact in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(fact.title)
                        Spacer(minLength: 8)
                        Text(fact.value).monospacedDigit()
                    }
                    .font(.mm(.body))
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                    .padding(.vertical, 8)
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private struct Fact: Identifiable {
        let title: String
        let value: String
        var id: String { title }
    }

    private var facts: [Fact] {
        var facts: [Fact] = []
        if let summary = analytics?.analytics, summary.sevenDayAverageCalories > 0 {
            if summary.sevenDayAverageProtein > 0 {
                facts.append(Fact(title: "Average protein", value: "\(summary.sevenDayAverageProtein.displayWhole) g"))
            }
            if let days = summary.proteinGoalHitDays { facts.append(Fact(title: "Days near your protein goal", value: "\(days) of 7")) }
            if let days = summary.sevenDayLoggedDays { facts.append(Fact(title: "Days logged", value: "\(days) of 7")) }
        }
        if streakDays > 0 { facts.append(Fact(title: "Current streak", value: streakDays == 1 ? "1 day" : "\(streakDays) days")) }
        return facts
    }

    private func calories(average: Double, goal: Double) -> some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xs) {
            Text(goal > 0
                ? "\(average.displayWhole.formatted()) calories a day, goal \(goal.displayWhole.formatted())"
                : "\(average.displayWhole.formatted()) calories a day")
                .font(.mm(.body))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if goal > 0 {
                Chart {
                    BarMark(x: .value("Average", average))
                        .foregroundStyle(MacroMeshTokens.accent)
                        .cornerRadius(0)
                    RuleMark(x: .value("Goal", goal))
                        .foregroundStyle(MacroMeshTokens.textPrimary)
                        .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 3]))
                }
                .chartXScale(domain: 0...(max(average, goal) * 1.08))
                .chartXAxis(.hidden)
                .chartYAxis(.hidden)
                .frame(height: 28)
                .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("progress-calorie-comparison")
    }
}

#Preview {
    ProgressScreenView()
}
