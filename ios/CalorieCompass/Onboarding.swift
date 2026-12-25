import SwiftUI

enum OnboardingState {
    static let version = 1
    static let completionKey = "macroMesh.onboarding.completedVersion"
    static let exampleKey = "macroMesh.onboarding.showExamples"
    static let sexKey = "macroMesh.onboarding.formulaSex"
    static let pendingKey = "macroMesh.onboarding.pendingTargets"

    static func shouldShow(completedVersion: Int, profile: ProfileData, arguments: [String]) -> Bool {
        completedVersion < version && needsTargets(profile: profile, arguments: arguments)
    }

    static func needsTargets(profile: ProfileData, arguments: [String]) -> Bool {
        !arguments.contains("--macromesh-ui-testing") && !arguments.contains("--macromesh-skip-onboarding")
            && !(profile.hasPersonalTargets ?? (profile.dailyCalorieGoal != nil))
    }

    static func reset(_ defaults: UserDefaults = .standard) {
        for key in [completionKey, exampleKey, sexKey, pendingKey] { defaults.removeObject(forKey: key) }
    }
}

struct PendingGoalSetup: Codable, Equatable {
    let owner: String
    let candidate: ProfileData
    let targets: GoalTargets
}

enum SetupUnits {
    static let kilogramsPerPound = 0.45359237
    static let centimetersPerInch = 2.54

    static func pounds(_ kilograms: Double) -> Double { kilograms / kilogramsPerPound }
    static func kilograms(_ pounds: Double) -> Double { pounds * kilogramsPerPound }
    static func centimeters(feet: Int, inches: Double) -> Double { (Double(feet) * 12 + inches) * centimetersPerInch }
    /// Heights are saved in whole centimeters, so 5 ft 7 in comes back as 66.93 inches. The nearest half inch is what the
    /// person typed. Rounding before splitting also keeps 6 ft from reading 5 ft 12 in.
    static func feetAndInches(_ centimeters: Double) -> (Int, Double) {
        let inches = (centimeters / centimetersPerInch * 2).rounded() / 2
        let feet = Int(inches / 12)
        return (feet, inches - Double(feet * 12))
    }
}

struct GoalSetupDraft {
    struct GoalChoice: Identifiable {
        let title: String
        let id: String
    }

    static let goals = [GoalChoice(title: "Lose", id: "LOSE_WEIGHT"), GoalChoice(title: "Maintain", id: "MAINTAIN"),
                        GoalChoice(title: "Build muscle", id: "GAIN_MUSCLE")]
    static let guidance = "Targets are estimates, not medical advice. Talk to a professional if you’re pregnant, have a medical condition, or have a history of disordered eating."
    let locale: Locale
    var metric: Bool { locale.measurementSystem == .metric }
    var name: String
    var age: String
    var sex: String
    var height: String
    var inches: String
    var weight: String
    var goalWeight = ""
    var goal: String
    var activity: String
    var pace = 1.0
    var highProtein = true

    init(profile: ProfileData?, locale: Locale = .current, sex: String = (OnboardingSimulation.defaults ?? .standard).string(forKey: OnboardingState.sexKey) ?? "NEUTRAL") {
        self.locale = locale
        self.sex = sex
        name = profile?.name ?? ""
        age = profile?.age.map(String.init) ?? ""
        let imperial = profile?.heightCm.map { SetupUnits.feetAndInches(Double($0)) }
        if locale.measurementSystem == .metric {
            height = profile?.heightCm.map(String.init) ?? ""
        } else {
            height = imperial.map { String($0.0) } ?? ""
        }
        inches = imperial.map { $0.1.formatted(.number.precision(.fractionLength(0...2)).locale(locale)) } ?? ""
        weight = profile?.weightLbs.map {
            (locale.measurementSystem == .metric ? SetupUnits.kilograms($0) : $0)
                .formatted(.number.precision(.fractionLength(0...2)).locale(locale))
        } ?? ""
        goal = profile?.goal ?? "MAINTAIN"
        activity = profile?.activityLevel ?? "MODERATE"
    }

    var ageNumber: Int? { Int(age.trimmingCharacters(in: .whitespacesAndNewlines)) }
    var isUnderage: Bool { ageNumber.map { $0 >= 0 && $0 < 13 } ?? false }
    var isTeen: Bool { ageNumber.map { (13...17).contains($0) } ?? false }
    var goals: [GoalChoice] { isTeen ? Self.goals.filter { $0.id == "MAINTAIN" } : Self.goals }
    var effectiveGoal: String { isTeen ? "MAINTAIN" : goal }
    var weightUnit: String { metric ? "kg" : "lb" }

    private func number(_ text: String) -> Double? {
        let value = try? FloatingPointFormatStyle<Double>.number.locale(locale).parseStrategy
            .parse(text.trimmingCharacters(in: .whitespacesAndNewlines))
        return value.flatMap { $0.isFinite ? $0 : nil }
    }

    private func pounds(_ text: String) -> Double? {
        guard let value = number(text) else { return nil }
        let result = metric ? SetupUnits.pounds(value) : value
        return result > 0 && result <= 1_000 ? result : nil
    }

    var validAbout: Bool { details != nil }
    private var details: (age: Int, height: Int, weight: Double)? {
        guard let ageNumber, (13...100).contains(ageNumber), let current = pounds(weight) else { return nil }
        let cm: Double
        if metric {
            guard let value = number(height) else { return nil }
            cm = value
        } else {
            guard let feet = Int(height), (1...8).contains(feet),
                  let remainder = inches.isEmpty ? 0 : number(inches), (0..<12).contains(remainder) else { return nil }
            cm = SetupUnits.centimeters(feet: feet, inches: remainder)
        }
        guard (45...260).contains(cm) else { return nil }
        return (ageNumber, Int(cm.rounded()), current)
    }

    var result: GoalSetupResult? {
        guard let details else { return nil }
        let targetWeight = effectiveGoal == "MAINTAIN" ? nil : pounds(goalWeight)
        if effectiveGoal != "MAINTAIN", !goalWeight.isEmpty, targetWeight == nil { return nil }
        let targets = GoalSetupCalculator.calculate(weightLbs: details.weight, goalWeightLbs: targetWeight,
            goal: effectiveGoal, activityLevel: activity, ratePerWeekLbs: pace, proteinPreference: highProtein ? .high : .moderate,
            age: details.age, heightCm: Double(details.height), sex: sex)
        return GoalSetupResult(name: name, age: details.age, heightCm: details.height, sex: sex,
            weightLbs: details.weight, goalWeightLbs: targetWeight, goal: effectiveGoal, activityLevel: activity, targets: targets)
    }
}

enum GoalSetupField: Hashable { case name, age, height, inches, weight, goalWeight }

struct GoalAboutFields: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Binding var draft: GoalSetupDraft
    var keyboardField: FocusState<GoalSetupField?>.Binding

    var body: some View {
        Section {
            input("Age", text: $draft.age, field: .age, type: .numberPad)
            if draft.isUnderage {
                Text("MacroMesh is for ages 13 and up. You can close setup at any time.")
            } else {
                choice("Sex for calorie estimate", value: sexLabel) { sexPicker }
                input(draft.metric ? "Height (cm)" : "Height (feet)", text: $draft.height, field: .height, type: draft.metric ? .decimalPad : .numberPad)
                if !draft.metric { input("Height (inches)", text: $draft.inches, field: .inches, type: .decimalPad) }
                input("Current weight (\(draft.weightUnit))", text: $draft.weight, field: .weight, type: .decimalPad)
                choice("Activity", value: activityLabel) { activityPicker }
            }
        } footer: {
            Text("Used to estimate your daily calories. Your answer for sex stays on this device.")
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
    }

    /// At the largest text sizes a picker squeezes its value into a few letters per line, so the value goes below the label.
    @ViewBuilder
    private func choice<Options: View>(_ label: String, value: String, @ViewBuilder picker: () -> Options) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            Menu {
                picker()
            } label: {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    Text(label)
                        .foregroundStyle(MacroMeshTokens.textPrimary)
                    Text(value)
                        .foregroundStyle(MacroMeshTokens.accent)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(label)
            .accessibilityValue(value)
        } else {
            picker()
        }
    }

    private static let activities = [
        ("LOW", "Low, mostly seated"),
        ("MODERATE", "Moderate, some exercise"),
        ("HIGH", "High, hard exercise most days"),
        ("VERY_HIGH", "Very high, athletic training")
    ]

    private var activityPicker: some View {
        Picker("Activity", selection: $draft.activity) {
            ForEach(Self.activities, id: \.0) { id, title in Text(title).tag(id) }
        }
    }

    private var activityLabel: String {
        Self.activities.first { $0.0 == draft.activity }?.1 ?? ""
    }

    private var sexPicker: some View {
        Picker("Sex for calorie estimate", selection: $draft.sex) {
            Text("Prefer not to say").tag("NEUTRAL")
            Text("Female").tag("FEMALE")
            Text("Male").tag("MALE")
        }
    }

    private var sexLabel: String {
        switch draft.sex {
        case "FEMALE": "Female"
        case "MALE": "Male"
        default: "Prefer not to say"
        }
    }

    private func input(_ label: String, text: Binding<String>, field: GoalSetupField, type: UIKeyboardType) -> some View {
        // The label is right above. At the largest text sizes a full prompt doesn't fit on its line.
        let prompt = dynamicTypeSize.isAccessibilitySize ? "Required" : "Enter \(label.lowercased())"
        return VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.mm(.footnote)).foregroundStyle(MacroMeshTokens.textSecondary).accessibilityHidden(true)
            TextField(
                label,
                text: text,
                prompt: Text(prompt).foregroundColor(MacroMeshTokens.textSecondary)
            )
                .accessibilityIdentifier("setup-\(field)")
                .keyboardType(type)
                .focused(keyboardField, equals: field)
        }
    }
}

struct GoalTargetFields: View {
    @Binding var draft: GoalSetupDraft
    var keyboardField: FocusState<GoalSetupField?>.Binding

    var body: some View {
        if !draft.isUnderage {
            Section {
                Picker("Goal", selection: $draft.goal) {
                    ForEach(draft.goals) { choice in Text(choice.title).tag(choice.id) }
                }
                .onChange(of: draft.isTeen, initial: true) { _, isTeen in if isTeen { draft.goal = "MAINTAIN" } }
                if draft.effectiveGoal != "MAINTAIN" {
                    if !draft.isTeen {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Goal weight (\(draft.weightUnit))")
                                .font(.mm(.footnote)).foregroundStyle(MacroMeshTokens.textSecondary).accessibilityHidden(true)
                            TextField("Goal weight (\(draft.weightUnit), optional)", text: $draft.goalWeight,
                                      prompt: Text("Optional").foregroundColor(MacroMeshTokens.textSecondary))
                                .keyboardType(.decimalPad)
                                .focused(keyboardField, equals: .goalWeight)
                        }
                    }
                    Picker("Weekly pace", selection: $draft.pace) {
                        ForEach([0.5, 1.0, 1.5], id: \.self) { pounds in
                            let value = draft.metric ? SetupUnits.kilograms(pounds) : pounds
                            Text("\(value.formatted(.number.precision(.fractionLength(0...2)))) \(draft.weightUnit) per week").tag(pounds)
                        }
                    }
                }
            } footer: {
                if draft.isTeen { Text("For ages 13–17, MacroMesh offers maintenance targets. A health professional can help you choose targets for your needs.") }
            }
            if let targets = draft.result?.targets {
                FormSection("Daily targets") {
                    LabeledContent("Calories", value: "\(targets.dailyCalorieGoal)")
                        .accessibilityIdentifier("setup-calorie-target")
                    LabeledContent("Protein", value: "\(targets.proteinGoal) g")
                    LabeledContent("Carbs", value: "\(targets.carbsGoal) g")
                    LabeledContent("Fat", value: "\(targets.fatGoal) g")
                    let minimum = GoalSetupCalculator.minimumCalories(age: draft.ageNumber)
                    if targets.dailyCalorieGoal == minimum {
                        Text("MacroMesh uses a minimum calorie target of \(minimum) per day\(draft.isTeen ? " for ages 13–17" : "").")
                            .foregroundStyle(.secondary)
                    }
                    NavigationLink(NumberSourcesView.title) { NumberSourcesView() }
                }
            }
            Section { Text(GoalSetupDraft.guidance).font(.mm(.footnote)).foregroundStyle(.secondary) }
        }
    }
}

/// The formulas and references behind the targets, with links. App Review asks for these (guideline 1.4.1), and the
/// website says the same at /sources, so keep the two in step.
struct NumberSourcesView: View {
    static let title = "Where the numbers come from"

    private struct Reference: Identifiable {
        let id: String
        let text: String
        let source: String
        let url: URL
    }

    private static let references = [
        Reference(id: "Calories you burn",
                  text: "With your age, height and weight, MacroMesh estimates resting energy with the Mifflin-St Jeor equation, then multiplies it by 1.375 to 1.9 for your activity level. Without them, or under 18, it uses 13 to 19 calories per pound.",
                  source: "Mifflin and others, 1990",
                  url: URL(string: "https://pubmed.ncbi.nlm.nih.gov/2305711/")!),
        Reference(id: "Losing weight",
                  text: "Slow, steady loss of about 1 to 2 pounds a week is easier to keep off. MacroMesh never suggests fewer than 1,200 calories a day (1,600 for ages 13 to 17), and suggests no weight loss for teens or at a body mass index of 18.5 or less.",
                  source: "Centers for Disease Control and Prevention",
                  url: URL(string: "https://www.cdc.gov/healthy-weight-growth/losing-weight/index.html")!),
        Reference(id: "Weekly updates",
                  text: "If you turn them on, MacroMesh compares the calories you logged with your weight trend, counting 3,500 calories for each pound. That figure is an approximation, and people differ.",
                  source: "Hall, 2008",
                  url: URL(string: "https://pubmed.ncbi.nlm.nih.gov/17848938/")!),
        Reference(id: "Protein",
                  text: "Suggested targets are 0.75 to 0.9 grams per pound of body weight, for people who are active.",
                  source: "International Society of Sports Nutrition, 2017",
                  url: URL(string: "https://pubmed.ncbi.nlm.nih.gov/28642676/")!),
        Reference(id: "Fat and carbs",
                  text: "Fat is 25% of your calories, within the 20 to 35% range for adults. Carbs are what is left.",
                  source: "National Academies",
                  url: URL(string: "https://www.nationalacademies.org/read/27957")!)
    ]

    var body: some View {
        Form {
            Section {
                Text("Targets are estimates for general information, not medical advice. Talk to a doctor or dietitian before you make medical decisions.")
            }
            ForEach(Self.references) { reference in
                FormSection(reference.id) {
                    Text(reference.text)
                    Link(reference.source, destination: reference.url)
                }
            }
            FormSection("Food databases") {
                Text("Calories for foods come from these databases, restaurants’ published nutrition, or an estimate. Each food shows which one it is.")
                ForEach(FoodDataCredit.all) { credit in
                    Link(credit.text, destination: credit.url)
                }
                Text("Open Food Facts data comes from its contributors, under the Open Database License.")
                Link("Open Database License", destination: URL(string: "https://opendatacommons.org/licenses/odbl/1-0/")!)
            }
        }
        .plainFormBackground()
        .font(.mm(.body))
        .navigationTitle(Self.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

enum OnboardingStep: String {
    case welcome, about, goal, reminders
    var title: String {
        switch self {
        case .welcome: "Welcome to MacroMesh"
        case .about: "About you"
        case .goal: "Your goal"
        case .reminders: "Reminders"
        }
    }
}

struct FirstRunSetup: View {
    let save: (GoalSetupResult, @escaping (Result<ProfileData, Error>) -> Void) -> Void
    let onComplete: (GoalSetupResult, Bool) -> Void
    let onSkip: (OnboardingStep) -> Void
    @State private var step = OnboardingStep.welcome
    @State private var draft: GoalSetupDraft
    @State private var saving = false
    @State private var saveError: String?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @FocusState private var keyboardField: GoalSetupField?
    /// The layout follows the keyboard, not `keyboardField`. On iOS 17.0 a layout change on focus resets the
    /// focus value while the keyboard stays up, which left the buttons over the next field and "Done" dead.
    /// It changes once the keyboard has stopped moving. A change during its animation sometimes never let that animation end.
    @State private var keyboardShown = false
    /// Same flag the launch age check writes. An under-13 age typed in setup withdraws it.
    @AppStorage(MacroMeshApp.ageEligibilityKey) private var ageEligible = false

    init(profile: ProfileData, save: @escaping (GoalSetupResult, @escaping (Result<ProfileData, Error>) -> Void) -> Void,
         onComplete: @escaping (GoalSetupResult, Bool) -> Void, onSkip: @escaping (OnboardingStep) -> Void) {
        self.save = save
        self.onComplete = onComplete
        self.onSkip = onSkip
        _draft = State(initialValue: GoalSetupDraft(profile: profile))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Form {
                    if dynamicTypeSize.isAccessibilitySize {
                        Section {
                            setupProgress
                                .listRowInsets(EdgeInsets())
                                .listRowBackground(Color.clear)
                        }
                    }
                    switch step {
                    case .welcome:
                        Section {
                            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
                                MacroMeshBrandMark(size: 64)
                                    .accessibilityHidden(true)
                                Text("Food databases and optional AI can get estimates wrong. Edit foods and portions before saving.")
                                    .font(MacroMeshTokens.TypeStyle.body)
                                    .fixedSize(horizontal: false, vertical: true)
                                Text("MacroMesh estimates nutrition. It isn't medical advice. Talk to a doctor or dietitian about medical needs.")
                                    .font(MacroMeshTokens.TypeStyle.footnote)
                                    .foregroundStyle(MacroMeshTokens.textSecondary)
                            }
                            .padding(.vertical, MacroMeshTokens.Space.sm)
                        }
                        Section {
                            Link("Privacy Policy", destination: AppConfig.privacyPolicyURL)
                            Link("Terms of Service", destination: AppConfig.termsURL)
                        } footer: {
                            Text("Using MacroMesh means you agree to the terms.")
                        }
                    case .about: GoalAboutFields(draft: $draft, keyboardField: $keyboardField)
                    case .goal: GoalTargetFields(draft: $draft, keyboardField: $keyboardField)
                    case .reminders:
                        ReminderControls(slots: ReminderSlot.meals)
                        if let saveError { Section { Text(saveError).spoken(saveError).foregroundStyle(.secondary) } }
                    }
                }
                .plainFormBackground()
                .font(.mm(.body))
                .id(step)
                .safeAreaInset(edge: .top, spacing: 0) {
                    if !dynamicTypeSize.isAccessibilitySize, !keyboardShown { setupProgress }
                }
                .scrollDismissesKeyboard(.interactively)
                .clipped()
                if !keyboardShown { setupFooter }
            }
            .navigationTitle(step.title)
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar {
                if step != .welcome {
                    ToolbarItem(placement: .topBarLeading) { Button("Back", action: goBack).disabled(saving) }
                }
                if keyboardShown {
                    ToolbarItem(placement: .topBarTrailing) {
                        if !draft.isUnderage { Button("Set up later") { onSkip(step) } }
                    }
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done", action: closeKeyboard)
                        .accessibilityIdentifier("setup-dismiss-keyboard")
                }
            }
        }
        .tint(MacroMeshTheme.primaryDark)
        .interactiveDismissDisabled()
        .onAppear { Telemetry.shared.record(.setupStarted) }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in keyboardShown = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
            keyboardShown = false
            withdrawEligibilityIfUnderage()
        }
        // Check the finished entry, not each keystroke: typing 15 passes through 1.
        .onChange(of: keyboardField) { previous, _ in
            if previous == .age { withdrawEligibilityIfUnderage() }
        }
    }

    private var setupFooter: some View {
        VStack(spacing: 4) {
            if saving { ProgressView("Saving your targets…") }
            if !draft.isUnderage {
                Button(primaryTitle, action: advance)
                    .buttonStyle(PrimaryCTAButtonStyle())
                .disabled(primaryUnavailable)
            }
            if step == .reminders {
                Button(saveError == nil ? "Not now" : "Continue with targets on this iPhone") {
                    if saveError == nil { finish() }
                    else if let result = draft.result { onComplete(result, false) }
                }
                .buttonStyle(TextButtonStyle())
                .disabled(saving)
            }
            if !draft.isUnderage {
                Button("Set up later") { onSkip(step) }
                    .buttonStyle(TextButtonStyle())
                    .disabled(saving)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .background(MacroMeshTokens.background.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Hairline() }
    }

    private var setupProgress: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
            Text("Step \(stepNumber) of 4")
                .font(MacroMeshTokens.TypeStyle.footnote.monospacedDigit())
                .foregroundStyle(MacroMeshTokens.textSecondary)
            SwiftUI.ProgressView(value: Double(stepNumber), total: 4)
                .tint(MacroMeshTokens.accent)
        }
        .padding(.horizontal, MacroMeshTokens.Space.lg)
        .padding(.vertical, MacroMeshTokens.Space.xs)
        .background(MacroMeshTokens.groupedBackground)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Setup progress")
        .accessibilityValue("Step \(stepNumber) of 4")
    }

    private var stepNumber: Int {
        switch step {
        case .welcome: 1
        case .about: 2
        case .goal: 3
        case .reminders: 4
        }
    }

    private var primaryTitle: String {
        switch step {
        case .welcome: "Get started"
        case .about, .goal: "Continue"
        case .reminders: saveError == nil ? "Start logging" : "Retry save"
        }
    }

    private var primaryUnavailable: Bool {
        saving || (step == .about && !draft.validAbout) || (step == .goal && draft.result == nil)
    }

    private func closeKeyboard() {
        keyboardField = nil
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    private func advance() {
        closeKeyboard()
        if step != .reminders { Telemetry.shared.record(.setupStep, ["step": .text(step.rawValue)]) }
        switch step {
        case .welcome: step = .about
        case .about: step = .goal
        case .goal: step = .reminders
        case .reminders: finish()
        }
    }

    /// An under-13 age sends the person back to the age check instead of letting
    /// them clear the field and tap "Set up later".
    private func withdrawEligibilityIfUnderage() {
        guard draft.isUnderage else { return }
        ageEligible = false
    }

    private func goBack() {
        withdrawEligibilityIfUnderage()
        closeKeyboard()
        saveError = nil
        switch step {
        case .welcome: break
        case .about: step = .welcome
        case .goal: step = .about
        case .reminders: step = .goal
        }
    }

    private func finish() {
        guard let result = draft.result else { return }
        saving = true
        saveError = nil
        save(result) { response in
            saving = false
            switch response {
            case .success:
                AdaptiveTargetsSync.saveGoal(result, pace: draft.pace)
                onComplete(result, true)
            case .failure(let error):
                saveError = RetryCopy.nonDestructiveFailure(action: "save your goals", error: error)
            }
        }
    }
}
