import SwiftUI

/// Maintain, lose and gain calories that follow your weight, plus the Apple Health and weekly-update switches.
/// Self-contained and built only from shared design tokens (MacroMeshTheme, AppCard, SectionHeader) so the
/// redesign can restyle it in one place.
struct AdaptiveTargetsCard: View {
    let onLogWeight: () -> Void

    @ObservedObject private var health = HealthSyncStore.shared
    @State private var state: AdaptiveStateResponse?
    @State private var loading = false
    @State private var busy = false
    @State private var message: String?
    @State private var showGoalSheet = false
    @State private var confirmWeekly = false
    @State private var showHealthPrompt = false

    var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 14) {
                SectionHeader("Your calories", subtitle: subtitle)

                if let state {
                    optionsRow(state)
                    if let trend = trendLine(state.preview) {
                        Text(trend)
                            .font(.mm(.footnote, .semibold))
                            .foregroundColor(MacroMeshTheme.text)
                    }
                    Text(explanation(state))
                        .font(.mm(.footnote))
                        .foregroundColor(MacroMeshTheme.muted)
                        .fixedSize(horizontal: false, vertical: true)

                    if let check = state.lastCheckIn, state.settings.enabled {
                        let before = AdaptiveTargetsCopy.calories(check.previousCalorieGoal)
                        let after = AdaptiveTargetsCopy.calories(check.newCalorieGoal)
                        Text(before == after ? "Last check-in kept \(after) cal/day." : "Last check-in moved your goal from \(before) to \(after) cal/day.")
                            .font(.mm(.footnote, .medium))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Toggle(isOn: Binding(get: { state.settings.enabled }, set: { enabled in
                        if enabled { confirmWeekly = true } else { setEnabled(false) }
                    })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Update my target weekly")
                                .font(.mm(.subheadline, .semibold))
                                .foregroundColor(MacroMeshTheme.text)
                            Text("Adjust calories and protein automatically each week.")
                                .font(.mm(.caption))
                                .foregroundColor(MacroMeshTheme.muted)
                        }
                    }
                    .tint(MacroMeshTheme.primary)
                    .disabled(busy)
                    .accessibilityHint("Lets MacroMesh adjust your daily calorie target once a week based on your weight trend.")

                    Divider().overlay(MacroMeshTheme.border)
                    actionsRow(state)
                } else if loading {
                    HStack(spacing: 8) {
                        ProgressView()
                        Text("Working out your numbers…")
                            .font(.mm(.footnote))
                            .foregroundColor(MacroMeshTheme.muted)
                    }
                } else {
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(SecondaryCTAButtonStyle())
                }

                if let message {
                    Text(message)
                        .font(.mm(.caption))
                        .foregroundColor(MacroMeshTheme.muted)
                }
            }
        }
        .alert("Enable weekly adjustments?", isPresented: $confirmWeekly) {
            Button("Enable weekly updates") { setEnabled(true) }
            Button("Keep current goal", role: .cancel) {}
        } message: {
            if let state {
                let current = AdaptiveTargetsCopy.calories(state.settings.dailyCalorieGoal)
                let proposed = AdaptiveTargetsCopy.calories(state.preview.recommendedCalories)
                Text("Current goal: \(current) cal/day. Estimated next goal: \(proposed) cal/day. When due, a check-in will update calories and protein using the latest available data.")
            }
        }
        .task { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .macroMeshTargetsChanged)) { _ in
            Task { await load() }
        }
        .sheet(isPresented: $showGoalSheet) {
            if let settings = state?.settings {
                AdaptiveGoalSheet(settings: settings) { goalWeight, pace in
                    Task { await save(AdaptiveSettingsPatch(goalWeightLbs: .some(goalWeight), weeklyRateLbs: .some(pace))) }
                }
                .presentationDetents([.medium])
            }
        }
        .confirmationDialog("Connect Apple Health", isPresented: $showHealthPrompt, titleVisibility: .visible) {
            Button("Read weight only") { Task { await connectHealth(write: false) } }
            Button("Read weight and save my calories to Health") { Task { await connectHealth(write: true) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("MacroMesh reads weight, body fat and active energy, including from smart scales that sync to Apple Health. You choose what to allow next.")
        }
    }

    // MARK: - Pieces

    private var subtitle: String {
        guard let state else { return "Maintain, lose or gain, updated as your weight changes." }
        if state.settings.enabled {
            return "Next check-in \(Self.dayLabel(state.nextCheckInDay))"
        }
        return "Updated as your weight changes."
    }

    private func optionsRow(_ state: AdaptiveStateResponse) -> some View {
        let active = AdaptiveTargetsCopy.activeOption(goal: state.settings.goal, goalReached: state.preview.goalReached)
        return HStack(spacing: 8) {
            optionTile("Lose", option: state.preview.options.lose, isActive: active == "LOSE_WEIGHT")
            optionTile("Maintain", option: state.preview.options.maintain, isActive: active == "MAINTAIN")
            optionTile("Gain", option: state.preview.options.gain, isActive: active == "GAIN_MUSCLE")
        }
    }

    private func optionTile(_ title: String, option: CalorieOption, isActive: Bool) -> some View {
        VStack(spacing: 4) {
            Text(title)
                .font(.mm(.caption, .semibold))
                .foregroundColor(isActive ? MacroMeshTheme.primaryDark : MacroMeshTheme.muted)
            Text(AdaptiveTargetsCopy.calories(option.calories))
                .font(.mm(.title3, .bold))
                .foregroundColor(MacroMeshTheme.text)
                .minimumScaleFactor(0.8)
                .lineLimit(1)
            Text(title == "Maintain" ? "cal/day" : AdaptiveTargetsCopy.rate(option.ratePerWeekLbs))
                .font(.mm(.caption2))
                .foregroundColor(MacroMeshTheme.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(MacroMeshTheme.field)
        .clipShape(RoundedRectangle(cornerRadius: MacroMeshTheme.radiusMedium, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: MacroMeshTheme.radiusMedium, style: .continuous)
                .strokeBorder(isActive ? MacroMeshTheme.primary : Color.clear, lineWidth: 2)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(title): \(option.calories) calories a day\(isActive ? ", your goal" : "")")
    }

    private func actionsRow(_ state: AdaptiveStateResponse) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if health.isAvailable {
                if health.isConnected {
                    HStack {
                        Label(healthStatus, systemImage: "heart.fill")
                            .font(.mm(.footnote))
                            .foregroundColor(MacroMeshTheme.text)
                        Spacer()
                        Menu {
                            Button("Sync now") { Task { await syncNow() } }
                                .disabled(health.isSyncing)
                            Button("Stop syncing", role: .destructive) { health.disconnect() }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .accessibilityLabel("Apple Health options")
                    }
                } else {
                    Button { showHealthPrompt = true } label: {
                        Label("Connect Apple Health", systemImage: "heart")
                    }
                    .buttonStyle(SecondaryCTAButtonStyle())
                    .accessibilityHint("Imports weight from Apple Health and smart scales.")
                }
            }
            HStack(spacing: 10) {
                Button("Log weight", action: onLogWeight)
                    .buttonStyle(SecondaryCTAButtonStyle())
                Button("Goal and pace") { showGoalSheet = true }
                    .buttonStyle(SecondaryCTAButtonStyle())
            }
        }
    }

    private var healthStatus: String {
        if health.isSyncing { return "Syncing Apple Health…" }
        if health.lastError != nil { return "Apple Health sync failed" }
        guard let last = health.lastSync else { return "Apple Health connected" }
        return "Apple Health synced \(last.formatted(.relative(presentation: .named)))"
    }

    private func trendLine(_ preview: AdaptivePreview) -> String? {
        guard let trend = preview.trendWeightLbs else { return nil }
        var line = String(format: "Trend weight %.1f lb", trend)
        if let weekly = preview.weeklyTrendChangeLbs {
            line += abs(weekly) < 0.1 ? ", steady" : String(format: ", %@ %.1f lb/week", weekly < 0 ? "down" : "up", abs(weekly))
        }
        return line
    }

    private func explanation(_ state: AdaptiveStateResponse) -> String {
        if state.settings.enabled, let last = state.lastCheckIn { return last.summary }
        let preview = state.preview
        if preview.isMeasured {
            return "Measured from \(preview.data.loggedDays) logged days and \(preview.data.weighIns) weigh-ins: you burn about \(AdaptiveTargetsCopy.calories(preview.estimatedMaintenance)) a day."
        }
        let needs = preview.needs.isEmpty ? "" : " Add \(preview.needs.joined(separator: " and ")) to measure what you really burn."
        return "Estimated from your profile.\(needs)"
    }

    static func dayLabel(_ day: String) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: day) else { return day }
        if Calendar.current.isDateInToday(date) { return "today" }
        return date.formatted(.dateTime.weekday(.wide))
    }

    // MARK: - Actions

    private func load() async {
        loading = state == nil
        defer { loading = false }
        do {
            state = try await AdaptiveTargetsAPI.fetchState()
        } catch {
            if state == nil { message = "Couldn't load your calorie numbers." }
        }
    }

    private func setEnabled(_ enabled: Bool) {
        Task {
            await save(AdaptiveSettingsPatch(enabled: enabled))
            guard enabled, state?.settings.enabled == true, state?.checkInDue == true else { return }
            guard !health.isSyncing, !health.isConnected || health.lastError == nil else {
                message = "Sync Apple Health before your next check-in."
                return
            }
            // First check-in runs right away so the switch visibly does something.
            let activeEnergy = await health.averageActiveEnergy()
            if let outcome = try? await AdaptiveTargetsAPI.checkIn(averageActiveEnergyKcal: activeEnergy), outcome.changedTargets {
                NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
            } else {
                await load()
            }
        }
    }

    private func save(_ patch: AdaptiveSettingsPatch) async {
        busy = true
        defer { busy = false }
        do {
            state = try await AdaptiveTargetsAPI.updateSettings(patch)
            message = nil
        } catch {
            message = "Couldn't save that. Please try again."
        }
    }

    private func connectHealth(write: Bool) async {
        guard await health.connect(writeDietaryEnergy: write) else {
            message = health.lastError
            return
        }
        await syncNow()
    }

    private func syncNow() async {
        let response = await health.syncWeights()
        if let response, response.inserted + response.updated + response.deleted > 0 {
            message = response.syncSummary
            NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
        } else if let error = health.lastError {
            message = error
        } else {
            message = "No new weigh-ins found."
        }
    }
}

/// Goal weight and weekly pace. Pace options stay within the engine's safety limits.
struct AdaptiveGoalSheet: View {
    let settings: AdaptiveSettings
    let onSave: (Double?, Double?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var goalWeight: String
    @State private var pace: Double

    init(settings: AdaptiveSettings, onSave: @escaping (Double?, Double?) -> Void) {
        self.settings = settings
        self.onSave = onSave
        _goalWeight = State(initialValue: settings.goalWeightLbs.map { String(format: "%.0f", $0) } ?? "")
        let defaultPace = settings.goal == "GAIN_MUSCLE" ? 0.5 : 1.0
        _pace = State(initialValue: settings.weeklyRateLbs ?? defaultPace)
    }

    private var paces: [Double] { settings.goal == "GAIN_MUSCLE" ? [0.25, 0.5] : [0.5, 1.0, 1.5, 2.0] }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Goal weight (lb)", text: $goalWeight)
                        .keyboardType(.decimalPad)
                } footer: {
                    Text("Reach it and your target switches to maintain.")
                }
                if settings.goal != "MAINTAIN" {
                    Section {
                        Picker("Weekly pace", selection: $pace) {
                            ForEach(paces, id: \.self) { Text(String(format: "%.2g lb/week", $0)).tag($0) }
                        }
                    } footer: {
                        Text("MacroMesh never plans to lose more than 1% of your body weight a week or go below a safe minimum.")
                    }
                }
            }
            .plainFormBackground()
            .font(.mm(.body))
            .navigationTitle("Goal and pace")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let weight = Double(goalWeight.trimmingCharacters(in: .whitespaces)).flatMap { (50...1000).contains($0) ? $0 : nil }
                        onSave(weight, settings.goal == "MAINTAIN" ? nil : pace)
                        dismiss()
                    }
                }
            }
        }
        .tint(MacroMeshTheme.primary)
    }
}
