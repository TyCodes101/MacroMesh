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

struct GoalSetupCard: View {
    let profile: ProfileData?
    let onLaunch: () -> Void

    var body: some View {
        AppCard(padding: 16) {
            HStack(spacing: 12) {
                Image(systemName: "target")
                    .font(.title2)
                    .foregroundColor(MacroMeshTheme.primary)
                    .frame(width: 40, height: 40)
                    .background(MacroMeshTheme.cardSubtle)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 4) {
                    Text(profile?.dailyCalorieGoal == nil ? "Set up goals" : "Update goals")
                        .font(.headline)
                        .foregroundColor(MacroMeshTheme.text)
                    Text("Guided calories and protein defaults for your current goal.")
                        .font(.caption)
                        .foregroundColor(MacroMeshTheme.muted)
                }
                Spacer()
                Button("Start", action: onLaunch)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(MacroMeshTheme.primary)
                    .clipShape(Capsule())
            }
        }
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
                TextField("Name", text: $draft.name)
                    .focused($keyboardField, equals: .name)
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
            .navigationTitle("Goal setup")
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


struct ProfileEditorCard: View {
    @Binding var profile: ProfileData?
    let saveError: String?
    let saving: Bool
    let onCancel: () -> Void
    let onSave: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Edit profile")
                    .font(.title3)
                    .fontWeight(.semibold)
                Text("Update the defaults MacroMesh uses for goals and nutrition context.")
                    .font(.caption)
                    .foregroundColor(MacroMeshTheme.muted)
            }

            ProfileTextField(title: "Name", placeholder: "Guest", text: textBinding(\.name))
            ProfileNumberField(title: "Age", placeholder: "Add age", value: intBinding(\.age), keyboard: .numberPad)
            ProfileNumberField(title: "Height", placeholder: "cm", value: intBinding(\.heightCm), keyboard: .numberPad)
            ProfileDecimalField(title: "Weight", placeholder: "lbs", value: doubleBinding(\.weightLbs))
            ProfileNumberField(title: "Daily calories", placeholder: "2000", value: intBinding(\.dailyCalorieGoal), keyboard: .numberPad)
            if let calories = profile?.dailyCalorieGoal, calories < 1200 {
                Text("MacroMesh uses a minimum goal of 1,200 calories.")
                    .font(.footnote)
                    .foregroundColor(MacroMeshTheme.muted)
            }
            Text("Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition, or a history of disordered eating.")
                .font(.footnote)
                .foregroundColor(MacroMeshTheme.muted)
            ProfileNumberField(title: "Protein goal", placeholder: "120g", value: intBinding(\.proteinGoal), keyboard: .numberPad)
            ProfileTextField(title: "Preferences", placeholder: "High protein, vegetarian, etc.", text: textBinding(\.nutritionPreferences))

            if let saveError {
                Text(saveError)
                    .font(.caption)
                    .foregroundColor(.red)
            }

            HStack(spacing: 12) {
                Button("Cancel", action: onCancel)
                    .buttonStyle(SecondaryCTAButtonStyle())
                    .frame(maxWidth: .infinity)
                Button(saving ? "Saving…" : "Save changes", action: onSave)
                    .buttonStyle(PrimaryCTAButtonStyle())
                    .frame(maxWidth: .infinity)
                    .disabled(saving)
            }
        }
        .padding(16)
        .background(MacroMeshTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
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

struct ProfileTextField: View {
    let title: String
    let placeholder: String
    @Binding var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption).foregroundColor(MacroMeshTheme.muted)
            TextField(placeholder, text: $text)
                .textFieldStyle(.roundedBorder)
        }
    }
}

struct ProfileNumberField: View {
    let title: String
    let placeholder: String
    @Binding var value: String
    let keyboard: UIKeyboardType

    var body: some View {
        ProfileTextField(title: title, placeholder: placeholder, text: $value)
            .keyboardType(keyboard)
    }
}

struct ProfileDecimalField: View {
    let title: String
    let placeholder: String
    @Binding var value: Double?
    /// What was typed, kept apart from the number so "180." can become "180.5".
    @State private var text = ""

    private var savedText: String { value.map { DecimalInput.text($0, places: 1) } ?? "" }

    var body: some View {
        ProfileTextField(title: title, placeholder: placeholder, text: $text)
            .keyboardType(.decimalPad)
            .onAppear { text = savedText }
            .onChange(of: text) { _, typed in
                if typed != savedText { value = DecimalInput.parse(typed) }
            }
    }
}

struct ProfileSummaryCard: View {
    let profile: ProfileData?
    let isGuest: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(profile?.name.nilIfBlank ?? (isGuest ? "Guest profile" : "Profile"))
                        .font(.title3)
                        .fontWeight(.semibold)
                    Text(isGuest ? "Guest session" : "Account profile")
                        .font(.caption)
                        .foregroundColor(MacroMeshTheme.muted)
                }
                Spacer()
                Text(isGuest ? "Guest" : "Account")
                    .font(.caption2)
                    .fontWeight(.semibold)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(Color.orange.opacity(isGuest ? 0.16 : 0.0))
                    .clipShape(Capsule())
            }
            Divider()
            ProfileInfoRow(label: "Daily calories", value: profile?.dailyCalorieGoal.map { "\($0) cal" } ?? "Add goal")
            ProfileInfoRow(label: "Protein", value: profile?.proteinGoal.map { "\($0)g" } ?? "Add protein")
            ProfileInfoRow(label: "Height", value: profile?.heightCm.map { "\($0) cm" } ?? "Add height")
            ProfileInfoRow(label: "Weight", value: profile?.weightLbs.map { "\(Int($0)) lbs" } ?? "Add weight")
            ProfileInfoRow(label: "Preferences", value: profile?.nutritionPreferences?.nilIfBlank ?? "Add preferences")
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MacroMeshTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

struct ProfileInfoRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.subheadline)
                .foregroundColor(MacroMeshTheme.muted)
            Spacer()
            Text(value)
                .font(.subheadline)
                .fontWeight(.medium)
                .multilineTextAlignment(.trailing)
        }
    }
}
