import Foundation
import SwiftUI

struct ProfileDashboardModel: Equatable {
    struct Goal: Equatable, Identifiable {
        let title: String
        let value: String
        var id: String { title }
    }

    let displayName: String
    /// Only the goals that are set.
    let goals: [Goal]
    let currentWeightText: String?
    let isGuest: Bool

    static func build(
        profile: ProfileData?,
        isGuest: Bool,
        analytics: AnalyticsResponse?,
        dashboard: DashboardResponse?,
        weightEntries: WeightEntriesResponse?
    ) -> ProfileDashboardModel {
        let goals = [
            profile?.dailyCalorieGoal.map { Goal(title: "Calories", value: $0.formatted()) },
            profile?.proteinGoal.map { Goal(title: "Protein", value: "\($0) g") },
            dashboard?.macroGoals?.carbs.map { Goal(title: "Carbs", value: "\(Int($0)) g") },
            dashboard?.macroGoals?.fat.map { Goal(title: "Fat", value: "\(Int($0)) g") }
        ].compactMap { $0 }
        let latestWeight = weightEntries?.trend.latestWeightLbs ?? analytics?.weightTrend.latestWeightLbs ?? profile?.weightLbs

        return ProfileDashboardModel(
            displayName: profile?.name.nilIfBlank ?? (isGuest ? "Guest" : "Profile"),
            goals: goals,
            currentWeightText: latestWeight.map { String(format: "%.1f lbs", $0) },
            isGuest: isGuest
        )
    }
}

struct ProfileDashboardView<AccountRows: View, PrivacyRows: View>: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let model: ProfileDashboardModel
    let onUpdateGoals: () -> Void
    let onLogWeight: () -> Void
    let onCustomFoods: () -> Void
    let onReminders: () -> Void
    let onPrivacyAbout: () -> Void
    let onEditProfile: () -> Void
    @ViewBuilder var accountRows: () -> AccountRows
    @ViewBuilder var privacyRows: () -> PrivacyRows

    var body: some View {
        List {
            settingsSection("Goals") {
                ForEach(model.goals) { metric($0.title, value: $0.value) }
                ActionRow(title: "Update goals", systemImage: "target", action: onUpdateGoals)
            }

            Section {
                AdaptiveTargetsCard()
                    .listRowInsets(EdgeInsets(top: 0, leading: MacroMeshTokens.margin, bottom: 0, trailing: MacroMeshTokens.margin))
                    .listRowBackground(MacroMeshTokens.background)
                    .listRowSeparator(.hidden)
            }

            settingsSection("Body") {
                if let weight = model.currentWeightText { metric("Current weight", value: weight) }
                ActionRow(title: "Log weight", systemImage: "scalemass", action: onLogWeight)
                    .accessibilityHint("Adds a new weight entry.")
                ActionRow(title: "Edit profile", systemImage: "person.crop.circle", action: onEditProfile)
            }

            settingsSection("App") {
                ActionRow(title: "Add a custom food", systemImage: "square.and.pencil", action: onCustomFoods)
                ActionRow(title: "Reminders", systemImage: "bell", action: onReminders)
                privacyRows()
                ActionRow(title: "Privacy & About", systemImage: "hand.raised", action: onPrivacyAbout)
            }

            settingsSection("Account") {
                if !model.isGuest {
                    Text(model.displayName).font(MacroMeshTokens.TypeStyle.headline)
                }
                accountRows()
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
