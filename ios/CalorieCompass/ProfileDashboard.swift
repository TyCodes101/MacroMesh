import Foundation
import SwiftUI

struct ProfileDashboardModel: Equatable {
    let displayName: String
    let statusPillText: String
    let statusPillTint: Color

    let calorieGoalText: String
    let proteinGoalText: String
    let carbsGoalText: String
    let fatGoalText: String

    let currentWeightText: String
    let weeklyTrendText: String
    let weightDeltaText: String

    let todayCaloriesText: String
    let todayMacrosText: String
    let adherenceText: String

    let streakText: String
    let mealsThisWeekText: String
    let momentumSummaryText: String

    let isGuest: Bool

    static func build(
        profile: ProfileData?,
        isGuest: Bool,
        analytics: AnalyticsResponse?,
        dashboard: DashboardResponse?,
        weightEntries: WeightEntriesResponse?
    ) -> ProfileDashboardModel {
        let name = profile?.name.nilIfBlank ?? (isGuest ? "Guest" : "Profile")
        let statusText = isGuest ? "Guest" : "Account"
        let statusTint = isGuest ? MacroMeshTheme.orange : MacroMeshTheme.blue

        let calorieGoal = profile?.dailyCalorieGoal.map { "\($0)" } ?? "—"
        let proteinGoal = profile?.proteinGoal.map { "\($0)g" } ?? "—"
        let carbsGoal = dashboard?.macroGoals?.carbs.map { "\(Int($0))g" } ?? "—"
        let fatGoal = dashboard?.macroGoals?.fat.map { "\(Int($0))g" } ?? "—"

        let latestWeight = weightEntries?.trend.latestWeightLbs ?? analytics?.weightTrend.latestWeightLbs ?? profile?.weightLbs
        let currentWeightText = latestWeight.map { String(format: "%.1f lbs", $0) } ?? "Add weight"

        // Profile should not show potentially misleading deltas (e.g., outlier weigh-ins).
        // Keep copy safe and let Progress handle deeper trend analysis.
        let weeklyTrendText = latestWeight == nil ? "Trend updates after a few consistent weigh-ins." : "Trend updates after a few consistent weigh-ins."
        let weightDeltaText = ""

        let todayCalories = Int(dashboard?.displayedCalories ?? 0)
        let goalCalories = max(Int(dashboard?.displayedGoalCalories ?? 0), 1)
        let todayCaloriesText = "\(todayCalories) / \(goalCalories)"

        let p = (dashboard?.displayedProtein ?? 0).displayWhole
        let c = Int(dashboard?.displayedCarbs ?? 0)
        let f = Int(dashboard?.displayedFat ?? 0)
        let todayMacrosText = "\(p) g protein, \(c) g carbs, \(f) g fat"

        let adherence = dashboard.map { response -> String in
            let caloriesRatio = min(max((response.displayedCalories) / max(response.displayedGoalCalories, 1), 0), 1.5)
            let score = Int(min(caloriesRatio, 1) * 100)
            return "\(score)%"
        } ?? "—"

        let streak = dashboard?.streaks?.currentStreakDays ?? 0
        let mealsThisWeek = dashboard?.streaks?.mealsLoggedThisWeek ?? 0
        let streakText = streak > 0 ? "\(streak) day streak" : "Start a streak"
        let mealsThisWeekText = "\(mealsThisWeek) meals this week"
        let momentumSummaryText = dashboard?.streaks?.summary?.nilIfBlank ?? (mealsThisWeek > 0 ? "Keep going — consistency compounds." : "Log a meal to kick off your week.")

        return ProfileDashboardModel(
            displayName: name,
            statusPillText: statusText,
            statusPillTint: statusTint,
            calorieGoalText: calorieGoal,
            proteinGoalText: proteinGoal,
            carbsGoalText: carbsGoal,
            fatGoalText: fatGoal,
            currentWeightText: currentWeightText,
            weeklyTrendText: weeklyTrendText,
            weightDeltaText: weightDeltaText,
            todayCaloriesText: todayCaloriesText,
            todayMacrosText: todayMacrosText,
            adherenceText: adherence,
            streakText: streakText,
            mealsThisWeekText: mealsThisWeekText,
            momentumSummaryText: momentumSummaryText,
            isGuest: isGuest
        )
    }
}

struct ProfileDashboardView<AccountRows: View, PrivacyRows: View>: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let model: ProfileDashboardModel
    let onUpdateGoals: () -> Void
    let onLogWeight: () -> Void
    let onWeeklyReport: () -> Void
    let onCustomFoods: () -> Void
    let onReminders: () -> Void
    let onPrivacyAbout: () -> Void
    let onEditProfile: () -> Void
    @ViewBuilder var accountRows: () -> AccountRows
    @ViewBuilder var privacyRows: () -> PrivacyRows

    var body: some View {
        List {
            settingsSection("Goals") {
                metric("Calories", value: model.calorieGoalText)
                metric("Protein", value: model.proteinGoalText)
                metric("Carbs", value: model.carbsGoalText)
                metric("Fat", value: model.fatGoalText)
                metric("Today", value: model.todayCaloriesText)
                metric("Adherence", value: model.adherenceText)
                Text(model.todayMacrosText)
                    .font(MacroMeshTokens.TypeStyle.footnote)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .accessibilityLabel("Macros today. \(model.todayMacrosText)")
                ActionRow(title: "Update goals", systemImage: "target", action: onUpdateGoals)
                ActionRow(title: "Weekly report", systemImage: "chart.line.uptrend.xyaxis", action: onWeeklyReport)
            }

            Section {
                AdaptiveTargetsCard(onLogWeight: onLogWeight)
                    .listRowInsets(EdgeInsets(top: 0, leading: MacroMeshTokens.margin, bottom: 0, trailing: MacroMeshTokens.margin))
                    .listRowBackground(MacroMeshTokens.background)
                    .listRowSeparator(.hidden)
            }

            settingsSection("Body") {
                metric("Current weight", value: model.currentWeightText)
                metric("Streak", value: model.streakText)
                Text(model.weeklyTrendText)
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                ActionRow(title: "Log weight", systemImage: "scalemass", action: onLogWeight)
                    .accessibilityHint("Adds a new weight entry.")
                ActionRow(title: "Edit profile", systemImage: "person.crop.circle", action: onEditProfile)
            }

            settingsSection("Food tools") {
                ActionRow(title: "Custom foods", systemImage: "square.and.pencil", action: onCustomFoods)
            }

            settingsSection("Reminders") {
                ActionRow(title: "Reminders", systemImage: "bell", action: onReminders)
            }

            settingsSection("Account") {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    Text(model.displayName)
                        .font(MacroMeshTokens.TypeStyle.headline)
                    Text(model.isGuest ? "Guest mode" : "Account profile")
                        .font(.mm(.footnote))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
                accountRows()
            }

            settingsSection("Privacy & About") {
                privacyRows()
                ActionRow(title: "Privacy & About", systemImage: "hand.raised", action: onPrivacyAbout)
            }
        }
        .listStyle(.grouped)
        .plainFormBackground()
        .font(.mm(.body))
        .accessibilityIdentifier("profile-settings")
        .tint(MacroMeshTokens.accent)
    }

    private func settingsSection<Rows: View>(_ title: LocalizedStringKey, @ViewBuilder rows: () -> Rows) -> some View {
        Section {
            rows()
                .listRowBackground(MacroMeshTokens.background)
                .listRowSeparatorTint(MacroMeshTokens.line)
        } header: {
            Text(title)
                .font(.mm(.title3, .bold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .textCase(nil)
        }
    }

    private func metric(_ title: String, value: String) -> some View {
        let text = Text(value)
            .font(MacroMeshTokens.TypeStyle.numeric)
            .foregroundStyle(MacroMeshTokens.textPrimary)
        return Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    Text(title)
                    text
                }
                .accessibilityElement(children: .combine)
            } else {
                LabeledContent(title) { text }
            }
        }
    }
}

private struct ActionRow: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let title: String
    let systemImage: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: MacroMeshTokens.Space.sm) {
                if !dynamicTypeSize.isAccessibilitySize {
                    Image(systemName: systemImage)
                        .foregroundStyle(MacroMeshTokens.accent)
                        .frame(width: 28)
                        .accessibilityHidden(true)
                }
                Text(title)
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                Spacer(minLength: 4)
                if !dynamicTypeSize.isAccessibilitySize {
                    Image(systemName: "chevron.right")
                        .font(.mm(.footnote, .semibold))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }
}

struct SnapshotMetric: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.mm(.caption))
                .foregroundColor(MacroMeshTheme.muted)
            Text(value)
                .font(.mm(.subheadline, .semibold))
                .foregroundColor(MacroMeshTheme.text)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
