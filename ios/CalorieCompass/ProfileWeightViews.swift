import Charts
import SwiftUI

struct AnalyticsSummaryCard: View {
    let analytics: AnalyticsResponse?

    var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Analytics", subtitle: analytics?.analytics.macroConsistencySummary ?? "Log meals to unlock weekly patterns.")
                HStack(spacing: 10) {
                    MetricPill(title: "7-day cal", value: "\(Int(analytics?.analytics.sevenDayAverageCalories ?? 0))")
                    MetricPill(title: "7-day protein", value: "\(Int(analytics?.analytics.sevenDayAverageProtein ?? 0))g")
                }
                HStack(spacing: 10) {
                    MetricPill(title: "30-day cal", value: "\(Int(analytics?.analytics.thirtyDayAverageCalories ?? 0))")
                    MetricPill(title: "Best protein", value: "\(Int(analytics?.analytics.highestProteinDay?.protein ?? 0))g")
                }
            }
        }
    }
}

struct WeightTrackingCard: View {
    let response: WeightEntriesResponse?

    private var subtitle: String {
        guard let latestWeight = response?.trend.latestWeightLbs else {
            return "Track weight without changing your goals automatically."
        }

        return String(format: "Latest %.1f lbs", latestWeight)
    }

    var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Weight", subtitle: subtitle)
                if let trend = response?.trend, trend.latestWeightLbs != nil {
                    Text("\(trend.changeLbs, specifier: "%.1f") lbs \(trend.direction) across recent entries")
                        .font(.mm(.caption))
                        .foregroundColor(MacroMeshTheme.muted)
                }
                ForEach(Array((response?.entries ?? []).prefix(3))) { entry in
                    HStack {
                        Text(entry.date.prefix(10))
                            .font(.mm(.caption))
                            .foregroundColor(MacroMeshTheme.muted)
                        Spacer()
                        Text("\(entry.weightLbs, specifier: "%.1f") lbs")
                            .font(.mm(.caption, .semibold))
                            .foregroundColor(MacroMeshTheme.text)
                    }
                }
            }
        }
    }
}

struct WeightEntrySheet: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let weightEntries: WeightEntriesResponse?
    let latestWeight: Double?
    let onSave: (Double) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var weightText: String
    @State private var weightError: String?

    init(weightEntries: WeightEntriesResponse?, latestWeight: Double?, onSave: @escaping (Double) -> Void) {
        self.weightEntries = weightEntries
        self.latestWeight = latestWeight
        self.onSave = onSave
        _weightText = State(initialValue: latestWeight.map { DecimalInput.text($0, places: 1) } ?? "")
    }

    var body: some View {
        NavigationView {
            MacroMeshScreen {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Group {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Weight")
                                    .font(.mm(.title2, .bold))
                                    .foregroundColor(MacroMeshTheme.text)
                                Text("One reading can jump around. The trend is what counts.")
                                    .font(.mm(.subheadline))
                                    .foregroundColor(MacroMeshTheme.muted)
                            }
                        }

                        currentWeightCard
                        trendCard

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 10) {
                                SectionHeader("Quick save")
                                TextField("Weight in lbs", text: $weightText)
                                    .keyboardType(.decimalPad)
                                    .font(.mm(.title3, .semibold))
                                    .padding(14)
                                    .background(MacroMeshTheme.cardSubtle)
                                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                    .accessibilityLabel("Weight in pounds")

                                if let weightError {
                                    Text(weightError)
                                        .font(.mm(.footnote))
                                        .foregroundStyle(MacroMeshTokens.warning)
                                }

                                Button {
                                    save()
                                } label: {
                                    Text("Save weigh-in")
                                }
                                .buttonStyle(PrimaryCTAButtonStyle())
                                .accessibilityHint("Saves this weight entry.")
                            }
                        }
                    }
                    .padding(.horizontal, MacroMeshTokens.margin)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
            }
            .navigationTitle("Log weight")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private var currentWeightCard: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeader("Current weight", subtitle: latestDateText)
                HStack(alignment: .lastTextBaseline, spacing: 8) {
                    Text(latestWeight.map { String(format: "%.1f", $0) } ?? "—")
                        .font(.mm(.largeTitle, .bold))
                        .foregroundColor(MacroMeshTheme.text)
                    Text("lbs")
                        .font(.mm(.headline))
                        .foregroundColor(MacroMeshTheme.muted)
                    Spacer()
                }
            }
        }
    }

    private var trendCard: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Weight trend", subtitle: "Compared to your previous entry")

                HStack(spacing: 12) {
                    SnapshotMetric(title: "Previous", value: previousWeightText)
                    SnapshotMetric(title: "Change", value: changeText)
                }

                if sparklinePoints.count >= 3 {
                    Chart(sparklinePoints) {
                        LineMark(
                            x: .value("Date", $0.date),
                            y: .value("Weight", $0.weight)
                        )
                        .foregroundStyle(MacroMeshTheme.primary)
                    }
                    .chartXAxis(.hidden)
                    .chartYAxis(.hidden)
                    .frame(height: 70)
                    .accessibilityLabel("Weight sparkline")
                    .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: sparklinePoints)
                } else {
                    Text("Log a couple more weigh-ins to unlock a sparkline trend.")
                        .font(.mm(.caption))
                        .foregroundColor(MacroMeshTheme.muted)
                }
            }
        }
    }

    private var latestDateText: String {
        guard let raw = weightEntries?.entries.first?.date,
              let date = DateParser.weighInDate(raw) else {
            return "Most recent entry"
        }
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return "Updated \(formatter.string(from: date))"
    }

    private var previousWeightText: String {
        guard let prev = sortedEntries.dropFirst().first?.weightLbs else { return "Not enough data" }
        return String(format: "%.1f lbs", prev)
    }

    private var changeText: String {
        guard let latest = sortedEntries.first?.weightLbs,
              let prev = sortedEntries.dropFirst().first?.weightLbs else { return "Not enough data" }
        return String(format: "%+.1f lbs", latest - prev)
    }

    private var sortedEntries: [WeightEntry] {
        let sanitized = WeightChartSanitizer.sanitize(entries: weightEntries?.entries ?? [])
        let deduped = WeightChartSanitizer.dedupeLatestPerDay(sanitized)
            .sorted { $0.date > $1.date }
        return deduped.map { WeightEntry(id: $0.id, date: ISO8601DateFormatter().string(from: $0.date), weightLbs: $0.weight) }
    }

    private struct SparkPoint: Identifiable, Equatable {
        let id = UUID()
        let date: Date
        let weight: Double
    }

    private var sparklinePoints: [SparkPoint] {
        let sanitized = WeightChartSanitizer.sanitize(entries: weightEntries?.entries ?? [])
        let deduped = WeightChartSanitizer.dedupeLatestPerDay(sanitized)
        let points = deduped
            .sorted { $0.date < $1.date }
            .map { SparkPoint(date: $0.date, weight: $0.weight) }
        return Array(points.suffix(14))
    }

    private func save() {
        guard let weight = DecimalInput.parse(weightText), WeightChartSanitizer.validRange.contains(weight) else {
            weightError = "Enter a weight from 60 to 600 lbs."
            return
        }
        onSave(weight)
        dismiss()
    }
}
