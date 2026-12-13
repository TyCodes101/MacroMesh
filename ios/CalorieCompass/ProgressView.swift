// ProgressView.swift
// MacroMesh: Premium Progress Tab
import Charts
import SwiftUI

struct ProgressScreenView: View {
    @EnvironmentObject private var sessionStore: SessionStore

    @State private var range: ProgressRange = .days30
    @State private var loading = false
    @State private var error: String?

    @State private var analytics: AnalyticsResponse?
    @State private var weightEntries: WeightEntriesResponse?
    @State private var profile: ProfileData?

    private let stabilityReporter = ConsoleStabilityReporter()

    var body: some View {
        NavigationStack {
            ZStack {
                MacroMeshTokens.groupedBackground.ignoresSafeArea()
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if loading, weightEntries == nil {
                            MMCard(padding: 18) {
                                HStack(spacing: 12) {
                                    ProgressView()
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Loading progress")
                                            .font(.headline)
                                            .foregroundColor(MacroMeshTokens.textPrimary)
                                        Text("Fetching your weight trend and weekly summary…")
                                            .font(.caption)
                                            .foregroundColor(MacroMeshTokens.textSecondary)
                                    }
                                    Spacer()
                                }
                            }
                        } else {
                            if let error {
                                InlineRecoveryCard(message: error, retry: load)
                            }

                            WeightTrendSummaryCard(
                                currentWeight: currentWeight ?? latestWeight,
                                trendDeltaLast7Days: trustedWeightDeltaLast7Days,
                                hasTrend: hasTrustedTrend
                            )
                            if let chartTrendModel, !(weightEntries?.entries.isEmpty ?? true) {
                                WeightTrendChartCard(
                                    points: chartTrendModel.trustedPoints,
                                    range: $range,
                                    excludedCount: chartTrendModel.excludedCount
                                )
                            }

                            WeeklySummaryCard(
                                analytics: analytics,
                                weightDeltaLast7Days: trustedWeightDeltaLast7Days,
                                dailyCalorieGoal: profile?.dailyCalorieGoal
                            )
                            WeightHistoryTimelineView(
                                rows: WeightHistoryTimelineViewBuilder.build(weightEntries: weightEntries)
                            )
                            MilestonesCard(milestones: milestones)
                        }
                    }
                    .padding(.horizontal, 18)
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
            .onAppear(perform: load)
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

    private var hasTrustedTrend: Bool {
        (trendModel?.trustedPoints.count ?? 0) >= 3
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

    private var milestones: [ProgressMilestone] {
        let trustedPairs: [(date: Date, weight: Double)] = (trendModel?.trustedPoints ?? [])
            .map { (date: $0.date, weight: $0.weightLbs) }
        return ProgressMilestoneBuilder.build(weightEntries: weightEntries, analytics: analytics, trustedTrendPoints: trustedPairs)
    }

    private func load() {
        guard !loading else { return }
        loading = true
        error = nil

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

        group.notify(queue: .main) {
            loading = false
        }
    }
}

private enum WeightHistoryTimelineViewBuilder {
    static func build(weightEntries: WeightEntriesResponse?) -> [WeightHistoryTimelineView.Row] {
        let raw = weightEntries?.entries ?? []
        let sanitized = WeightChartSanitizer.sanitize(entries: raw)
        let deduped = WeightChartSanitizer.dedupeLatestPerDay(sanitized)
            .sorted { $0.date > $1.date }

        return deduped.enumerated().map { index, item in
            let next = deduped.dropFirst(index + 1).first
            let delta = next.map { item.weight - $0.weight }
            return WeightHistoryTimelineView.Row(id: item.id, date: item.date, weightLbs: item.weight, deltaLbs: delta)
        }
    }
}

private struct WeightTrendSummaryCard: View {
    let currentWeight: Double?
    let trendDeltaLast7Days: Double?
    let hasTrend: Bool

    var body: some View {
        MMCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Weight trend")

                Text(currentWeightText)
                    .font(.system(.title, design: .rounded, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                    .accessibilityLabel("Current weight")
                    .accessibilityValue(currentWeightText)

                Text(detailText)
                    .font(.subheadline)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
        }
    }

    private var currentWeightText: String {
        guard let currentWeight else { return "No weigh-ins" }
        return String(format: "%.1f lbs", currentWeight)
    }

    private var detailText: String {
        guard hasTrend else { return "We’ll calculate your trend after a few consistent weigh-ins." }
        guard let delta = trendDeltaLast7Days else { return "Log 2–3 consistent weigh-ins to calculate a reliable trend." }
        if abs(delta) < 0.2 {
            return "Stable recently. Keep logging to see clearer trends."
        }
        let direction = delta < 0 ? "Down" : "Up"
        return "\(direction) \(String(format: "%.1f", abs(delta))) lbs over 7 days"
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
            .font(.subheadline.weight(.semibold))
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

private struct WeightTrendChartCard: View {
    let points: [WeightChartPoint]
    @Binding var range: ProgressRange
    let excludedCount: Int

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var selectedPoint: WeightChartPoint? = nil

    private var latestPoint: WeightChartPoint? {
        points.last
    }

    var body: some View {
        MMCard(padding: 16) {
            VStack(alignment: .leading, spacing: 14) {
                Text("Weigh-ins")
                    .font(MacroMeshTokens.TypeStyle.headline)
                    .accessibilityAddTraits(.isHeader)
                ProgressRangePicker(range: $range)

                if points.count >= 3 {
                    chart
                } else {
                    Text("No trend for this range yet. A trend needs three consistent weigh-ins.")
                        .font(.subheadline)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }

                if excludedCount > 0 {
                    Text("Some weigh-ins look unusual and are excluded from your trend.")
                        .font(.caption)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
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
                            .font(.caption2)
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
                            .font(.caption2)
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
            .lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            .accessibilityLabel(Text(point.date, format: .dateTime.month().day().year()))
            .accessibilityValue(Text("\(point.weightLbs, specifier: "%.1f") pounds"))
        }

        if let latestPoint {
            chartLatestPointMark(point: latestPoint)
        }

        if let selectedPoint {
            RuleMark(x: .value("Selected", selectedPoint.date))
                .foregroundStyle(MacroMeshTheme.border)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                .accessibilityHidden(true)
        }
    }

    @ChartContentBuilder
    private func chartLatestPointMark(point: WeightChartPoint) -> some ChartContent {
        let xDate = point.date
        let yWeight = point.weightLbs
        PointMark(
            x: .value("Day", xDate),
            y: .value("Weight", yWeight)
        )
        .symbolSize(90)
        .foregroundStyle(MacroMeshTokens.accent)
        .accessibilityHidden(true)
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
                .font(.caption.weight(.bold))
                .foregroundColor(MacroMeshTokens.textPrimary)
            Text(Self.tooltipDateFormatter.string(from: point.date))
                .font(.caption2)
                .foregroundColor(MacroMeshTokens.textSecondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(MacroMeshTokens.surface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(MacroMeshTheme.border, lineWidth: 1)
        )
    }
}

private struct WeeklySummaryCard: View {
    let analytics: AnalyticsResponse?
    let weightDeltaLast7Days: Double?
    let dailyCalorieGoal: Int?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        MMCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Weekly summary")

                let average = analytics?.analytics.sevenDayAverageCalories ?? 0
                let goal = dailyCalorieGoal ?? 0
                let showComparison = average.isFinite && average > 0 && goal > 0
                if showComparison {
                    calorieComparison(average: average, goal: Double(goal))
                }

                let columns = Array(repeating: GridItem(.flexible()), count: dynamicTypeSize.isAccessibilitySize ? 1 : 2)
                LazyVGrid(columns: columns, spacing: 12) {
                    if !showComparison {
                        SummaryTile(title: "Avg calories", value: avgCaloriesText, icon: "flame.fill", tint: MacroMeshTokens.calories)
                    }
                    SummaryTile(title: "Avg protein", value: avgProteinText, icon: "bolt.heart.fill", tint: MacroMeshTokens.protein)
                    SummaryTile(title: "Weight change", value: weightChangeText, icon: "scalemass", tint: MacroMeshTheme.blue)
                    SummaryTile(title: "Days at calorie goal", value: calorieGoalDaysText, icon: "target", tint: MacroMeshTheme.purple)
                }

                if let summary = analytics?.analytics.weeklySummary, !summary.isEmpty {
                    Label(summary, systemImage: "sparkles")
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(MacroMeshTokens.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if !learnedPatternRows.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(learnedPatternRows, id: \.self) { row in
                            Text(row)
                                .font(.caption)
                                .foregroundColor(MacroMeshTokens.textSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        }
    }

    private func calorieComparison(average: Double, goal: Double) -> some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
            Text("Daily average and goal")
                .font(MacroMeshTokens.TypeStyle.callout.weight(.semibold))
            Chart {
                BarMark(x: .value("7-day average", average))
                    .foregroundStyle(MacroMeshTokens.calories.opacity(0.6))
                RuleMark(x: .value("Daily calorie goal", goal))
                    .foregroundStyle(MacroMeshTokens.calories)
                    .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 3]))
            }
            .chartXScale(domain: 0...(max(average, goal) * 1.08))
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .frame(height: 28)
            .accessibilityHidden(true)
            Text("\(average.displayWhole) kcal average · \(goal.displayWhole) kcal daily goal")
                .font(MacroMeshTokens.TypeStyle.footnote)
                .foregroundStyle(MacroMeshTokens.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("progress-calorie-comparison")
    }

    private var avgCaloriesText: String {
        guard let value = analytics?.analytics.sevenDayAverageCalories, value > 0 else { return "Not enough data" }
        return "\(value.displayWhole)"
    }

    private var avgProteinText: String {
        guard let value = analytics?.analytics.sevenDayAverageProtein, value > 0 else { return "Not enough data" }
        return "\(value.displayWhole)g"
    }

    private var weightChangeText: String {
        guard let delta = weightDeltaLast7Days else { return "Not enough data" }
        return String(format: "%+.1f lbs", delta)
    }

    private var calorieGoalDaysText: String {
        guard let value = analytics?.analytics.calorieGoalHitDays else { return "Not enough data" }
        return "\(value) of 7 days"
    }

    private var learnedPatternRows: [String] {
        guard let summary = analytics?.analytics else { return [] }
        var rows: [String] = []

        if let food = summary.mostLoggedFoods?.first {
            rows.append("Most logged: \(food.name) (\(food.count) time\(food.count == 1 ? "" : "s") in 30 days).")
        }
        if let restaurant = summary.mostLoggedRestaurants?.first {
            rows.append("Most visited restaurant: \(restaurant.name) (\(restaurant.count) time\(restaurant.count == 1 ? "" : "s")).")
        }
        if let weekend = summary.weekendAverageCalories, let weekday = summary.weekdayAverageCalories {
            let difference = Int((weekend - weekday).rounded())
            if abs(difference) >= 50 {
                rows.append("Weekend average was \(abs(difference)) calories \(difference > 0 ? "higher" : "lower") than weekdays.")
            }
        }
        return rows
    }
}

private struct SummaryTile: View {
    let title: String
    let value: String
    let icon: String
    let tint: Color

    var body: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
            HStack(spacing: 8) {
                Image(systemName: icon)
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(MacroMeshTokens.textSecondary)
                Spacer()
            }
            Text(value)
                .font(MacroMeshTokens.TypeStyle.numeric)
                .foregroundColor(MacroMeshTokens.textPrimary)
                .minimumScaleFactor(0.8)
        }
        .padding(.vertical, MacroMeshTokens.Space.xs)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct MilestonesCard: View {
    let milestones: [ProgressMilestone]

    var body: some View {
        MMCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Milestones", subtitle: "Small wins that compound.")

                if milestones.isEmpty {
                    Text("Keep logging to unlock milestones.")
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(MacroMeshTokens.textPrimary)
                } else {
                    VStack(spacing: 10) {
                        ForEach(milestones) { milestone in
                            MilestoneRow(milestone: milestone)
                        }
                    }
                }
            }
        }
    }
}

private struct MilestoneRow: View {
    let milestone: ProgressMilestone

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ZStack {
                Circle().fill(MacroMeshTheme.cardSubtle)
                Image(systemName: milestone.systemImage)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(iconTint)
            }
            .frame(width: 34, height: 34)

            VStack(alignment: .leading, spacing: 2) {
                Text(milestone.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(MacroMeshTokens.textPrimary)
                    .lineLimit(1)

                Text(detailText)
                    .font(.caption)
                    .foregroundColor(MacroMeshTokens.textSecondary)
                    .lineLimit(2)
            }

            Spacer(minLength: 0)

            switch milestone.status {
            case .completed:
                Image(systemName: "checkmark.seal.fill")
                    .foregroundColor(MacroMeshTheme.primary)
            case .inProgress(let progress, _):
                ProgressBar(progress: progress, color: MacroMeshTheme.primary)
                    .frame(width: 84, height: 10)
            case .locked:
                Image(systemName: "lock.fill")
                    .foregroundColor(MacroMeshTokens.textSecondary)
            }
        }
        .padding(12)
        .background(MacroMeshTheme.cardSubtle.opacity(0.7))
        .clipShape(RoundedRectangle(cornerRadius: DesignTokens.radiusMedium, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var iconTint: Color {
        switch milestone.status {
        case .completed: return MacroMeshTheme.primary
        case .inProgress: return MacroMeshTheme.primary
        case .locked: return MacroMeshTokens.textSecondary
        }
    }

    private var detailText: String {
        switch milestone.status {
        case .completed(let detail): return detail
        case .inProgress(_, let detail): return detail
        case .locked(let detail): return detail
        }
    }
}

struct ProgressEmptyStateView: View {
    var onLog: () -> Void

    var body: some View {
        EmptyStateCard(
            icon: "chart.line.uptrend.xyaxis",
            title: "Trend building",
            message: "Log 2–3 consistent weigh-ins to start seeing your trend.",
            buttonTitle: "Log a meal",
            action: onLog
        )
        .accessibilityLabel("Trend building. Log a meal to begin.")
    }
}

#Preview {
    ProgressScreenView()
}
