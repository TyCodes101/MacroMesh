import Charts
import SwiftUI

struct AnalyticsSummaryCard: View {
    let analytics: AnalyticsResponse?

    var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader("Analytics", subtitle: analytics?.analytics.macroConsistencySummary ?? "Log meals to unlock weekly patterns.")
                HStack(spacing: 10) {
                    MetricPill(title: "7-day cal", value: "\(Int(analytics?.analytics.sevenDayAverageCalories ?? 0))", icon: "chart.bar.fill", tint: MacroMeshTheme.primary)
                    MetricPill(title: "7-day protein", value: "\(Int(analytics?.analytics.sevenDayAverageProtein ?? 0))g", icon: "bolt.fill", tint: MacroMeshTheme.blue)
                }
                HStack(spacing: 10) {
                    MetricPill(title: "30-day cal", value: "\(Int(analytics?.analytics.thirtyDayAverageCalories ?? 0))", icon: "calendar", tint: MacroMeshTheme.orange)
                    MetricPill(title: "Best protein", value: "\(Int(analytics?.analytics.highestProteinDay?.protein ?? 0))g", icon: "star.fill", tint: MacroMeshTheme.purple)
                }
            }
        }
    }
}

struct WeightTrackingCard: View {
    let response: WeightEntriesResponse?
    let onLogWeight: () -> Void

    private var subtitle: String {
        guard let latestWeight = response?.trend.latestWeightLbs else {
            return "Track weight without changing your goals automatically."
        }

        return String(format: "Latest %.1f lbs", latestWeight)
    }

    var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    SectionHeader("Weight", subtitle: subtitle)
                    Spacer()
                    Button("Log", action: onLogWeight)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(MacroMeshTheme.primary)
                        .clipShape(Capsule())
                }
                if let trend = response?.trend, trend.latestWeightLbs != nil {
                    Text("\(trend.changeLbs, specifier: "%.1f") lbs \(trend.direction) across recent entries")
                        .font(.caption)
                        .foregroundColor(MacroMeshTheme.muted)
                }
                ForEach(Array((response?.entries ?? []).prefix(3))) { entry in
                    HStack {
                        Text(entry.date.prefix(10))
                            .font(.caption)
                            .foregroundColor(MacroMeshTheme.muted)
                        Spacer()
                        Text("\(entry.weightLbs, specifier: "%.1f") lbs")
                            .font(.caption.weight(.semibold))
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
                        AppCard(padding: 18) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Weight")
                                    .font(.title2.weight(.bold))
                                    .foregroundColor(MacroMeshTheme.text)
                                Text("Log consistently — trend is what matters.")
                                    .font(.subheadline)
                                    .foregroundColor(MacroMeshTheme.muted)
                            }
                        }

                        currentWeightCard
                        trendCard

                        AppCard(padding: 16) {
                            VStack(alignment: .leading, spacing: 10) {
                                SectionHeader("Quick save", subtitle: "Enter your weight — then save with one tap.")
                                TextField("Weight in lbs", text: $weightText)
                                    .keyboardType(.decimalPad)
                                    .font(.title3.weight(.semibold))
                                    .padding(14)
                                    .background(MacroMeshTheme.cardSubtle)
                                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                    .accessibilityLabel("Weight in pounds")

                                if let weightError {
                                    Text(weightError)
                                        .font(.footnote)
                                        .foregroundStyle(MacroMeshTokens.warning)
                                }

                                Button {
                                    save()
                                } label: {
                                    Label("Save weigh-in", systemImage: "checkmark.circle.fill")
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(PrimaryCTAButtonStyle())
                                .accessibilityHint("Saves this weight entry.")
                            }
                        }
                    }
                    .padding(.horizontal, 18)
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
                        .font(.system(.largeTitle, design: .rounded, weight: .bold))
                        .foregroundColor(MacroMeshTheme.text)
                    Text("lbs")
                        .font(.headline)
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
                        .font(.caption)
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
