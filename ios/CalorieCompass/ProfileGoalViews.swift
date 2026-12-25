import SwiftUI

struct GoalSetupResult: Equatable {
    let name: String
    let age: Int
    let heightCm: Int
    let sex: String
    let weightLbs: Double
    let goalWeightLbs: Double?
    let goal: String
    let activityLevel: String
    let targets: GoalTargets

    func applying(to profile: ProfileData?) -> ProfileData {
        var candidate = profile ?? ProfileData(name: "Guest")
        if let name = name.nilIfBlank { candidate.name = name }
        candidate.age = age
        candidate.heightCm = heightCm
        candidate.weightLbs = weightLbs
        candidate.goal = goal
        candidate.activityLevel = activityLevel
        candidate.dailyCalorieGoal = targets.dailyCalorieGoal
        candidate.proteinGoal = targets.proteinGoal
        candidate.hasPersonalTargets = true
        return candidate
    }
}

struct GoalSetupWizardSheet: View {
    let onSave: (GoalSetupResult) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var draft: GoalSetupDraft
    @FocusState private var keyboardField: GoalSetupField?

    init(profile: ProfileData?, onSave: @escaping (GoalSetupResult) -> Void) {
        _draft = State(initialValue: GoalSetupDraft(profile: profile))
        self.onSave = onSave
    }

    var body: some View {
        NavigationStack {
            Form {
                LabeledField(title: "Name", prompt: "Optional", text: $draft.name)
                GoalAboutFields(draft: $draft, keyboardField: $keyboardField)
                GoalTargetFields(draft: $draft, keyboardField: $keyboardField)
                Toggle("Higher protein target", isOn: $draft.highProtein)
                Button("Save goals") {
                    guard let result = draft.result else { return }
                    onSave(result)
                    AdaptiveTargetsSync.saveGoal(result, pace: draft.pace)
                    dismiss()
                }
                .disabled(draft.result == nil)
            }
            .plainFormBackground()
            .font(.mm(.body))
            .navigationTitle("Update goals")
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { keyboardField = nil }
                }
            }
        }
        .tint(MacroMeshTheme.primary)
    }
}


struct ProfileEditorSheet: View {
    @Binding var profile: ProfileData?
    let saveError: String?
    let saving: Bool
    let onCancel: () -> Void
    let onSave: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                if let saveError {
                    Text(saveError)
                        .spoken(saveError)
                        .font(.mm(.subheadline))
                        .foregroundStyle(MacroMeshTokens.destructive)
                }
                Section {
                    LabeledField(title: "Name", prompt: "Optional", text: textBinding(\.name))
                    LabeledField(title: "Age", prompt: "Optional", text: intBinding(\.age), keyboard: .numberPad)
                    LabeledField(title: "Height (cm)", prompt: "Optional", text: intBinding(\.heightCm), keyboard: .numberPad)
                    ProfileDecimalField(title: "Weight (lbs)", value: doubleBinding(\.weightLbs))
                    LabeledField(title: "Food preferences", prompt: "Such as vegetarian", text: textBinding(\.nutritionPreferences))
                }
                Section {
                    LabeledField(title: "Daily calories", prompt: "Not set", text: intBinding(\.dailyCalorieGoal), keyboard: .numberPad)
                    LabeledField(title: "Daily protein (g)", prompt: "Not set", text: intBinding(\.proteinGoal), keyboard: .numberPad)
                } footer: {
                    VStack(alignment: .leading, spacing: 8) {
                        let minimum = GoalSetupCalculator.minimumCalories(age: profile?.age)
                        if let calories = profile?.dailyCalorieGoal, calories < minimum {
                            Text("MacroMesh uses a minimum goal of \(minimum) calories.")
                        }
                        Text("Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition, or a history of disordered eating.")
                    }
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                }
            }
            .disabled(saving)
            .plainFormBackground()
            .scrollDismissesKeyboard(.interactively)
            .font(.mm(.body))
            .navigationTitle("Edit profile")
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel).disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : "Save", action: onSave).disabled(saving)
                }
            }
        }
        .tint(MacroMeshTokens.accent)
        .interactiveDismissDisabled(saving)
    }

    private func ensureProfile() -> ProfileData {
        if let profile { return profile }
        let fallback = ProfileData(name: "Guest", age: nil, heightCm: nil, weightLbs: nil, goal: nil, activityLevel: nil, dailyCalorieGoal: nil, proteinGoal: nil, nutritionPreferences: nil)
        profile = fallback
        return fallback
    }

    private func textBinding(_ keyPath: WritableKeyPath<ProfileData, String?>) -> Binding<String> {
        Binding(
            get: { profile?[keyPath: keyPath] ?? "" },
            set: { newValue in
                var updated = ensureProfile()
                updated[keyPath: keyPath] = newValue.nilIfBlank
                profile = updated
            }
        )
    }

    private func textBinding(_ keyPath: WritableKeyPath<ProfileData, String>) -> Binding<String> {
        Binding(
            get: { profile?[keyPath: keyPath] ?? "" },
            set: { newValue in
                var updated = ensureProfile()
                updated[keyPath: keyPath] = newValue
                profile = updated
            }
        )
    }

    private func intBinding(_ keyPath: WritableKeyPath<ProfileData, Int?>) -> Binding<String> {
        Binding(
            get: { profile?[keyPath: keyPath].map(String.init) ?? "" },
            set: { newValue in
                var updated = ensureProfile()
                updated[keyPath: keyPath] = Int(newValue.trimmingCharacters(in: .whitespacesAndNewlines))
                profile = updated
            }
        )
    }

    private func doubleBinding(_ keyPath: WritableKeyPath<ProfileData, Double?>) -> Binding<Double?> {
        Binding(
            get: { profile?[keyPath: keyPath] },
            set: { newValue in
                var updated = ensureProfile()
                updated[keyPath: keyPath] = newValue
                profile = updated
            }
        )
    }
}

struct ProfileDecimalField: View {
    let title: String
    @Binding var value: Double?
    /// What was typed, kept apart from the number so "180." can become "180.5".
    @State private var text = ""

    private var savedText: String { value.map { DecimalInput.text($0, places: 1) } ?? "" }

    var body: some View {
        LabeledField(title: title, prompt: "Optional", text: $text, keyboard: .decimalPad)
            .onAppear { text = savedText }
            .onChange(of: text) { _, typed in
                if typed != savedText { value = DecimalInput.parse(typed) }
            }
    }
}
