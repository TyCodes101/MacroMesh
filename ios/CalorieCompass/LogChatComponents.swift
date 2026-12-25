import SwiftUI

extension View {
    func logToolSheetChrome(_ title: String) -> some View {
        navigationTitle(title)
            .toolbarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .tint(MacroMeshTokens.accent)
            .background { MacroMeshTokens.groupedBackground.ignoresSafeArea() }
    }

    /// On an iPad the app runs in a window, and its close button covers the top of a screen without a title bar.
    func clearsWindowButtons() -> some View {
        padding(.top, UIDevice.current.model.hasPrefix("iPad") ? 16 : 0)
    }

    /// Keeps text buttons in the title bar, such as Cancel, Save and the meal type, on screen. On the folding iPhone the bar otherwise slides away on scroll.
    @ViewBuilder
    func keepsBarButtons() -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27, *) {
            toolbarMinimizationBehavior(.never, for: .navigationBar)
        } else {
            self
        }
        #else
        self
        #endif
    }
}

extension TextField where Label == Text {
    init(logTitle title: LocalizedStringKey, text: Binding<String>) {
        self.init(title, text: text, prompt: Text(title).foregroundColor(MacroMeshTokens.textSecondary))
    }
}

struct LogToolTextFieldStyle: TextFieldStyle {
    func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .font(.mm(.body))
            .padding(.horizontal, MacroMeshTokens.Space.sm)
            .frame(minHeight: 44)
            .background(MacroMeshTokens.surface, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium))
    }
}

struct LogToolButtonStyle: ButtonStyle {
    let prominent: Bool
    @Environment(\.isEnabled) private var isEnabled

    static let primary = Self(prominent: true)
    static let secondary = Self(prominent: false)

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.mm(.subheadline, .semibold))
            .foregroundStyle(prominent ? MacroMeshTokens.onAccent : MacroMeshTokens.accent)
            .multilineTextAlignment(.center)
            .padding(.horizontal, MacroMeshTokens.Space.xs)
            .padding(.vertical, MacroMeshTokens.Space.xs)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(
                (prominent ? MacroMeshTokens.accent : MacroMeshTokens.surface)
                    .opacity(configuration.isPressed ? 0.7 : 1),
                in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium)
            )
            .opacity(isEnabled ? 1 : 0.5)
    }
}

/// A meal the person started and left for another one. It isn't logged, so Log keeps showing it until it is.
struct UnsavedMeal: Identifiable, Codable, Equatable {
    let id: UUID
    let items: [MealItem]
    let mealType: String
    let mealTypePickedByUser: Bool
    let state: MealAssistantState
    let source: MealUsageSource
    let initialItems: [MealRequestItem]
    /// Set once Save was tapped. The meal may have reached the server even though no answer came back.
    let saveAttempt: MealSaveAttempt?
    /// When its foods first came up for review. That is the day it is saved to.
    let startedAt: Date

    var summary: String {
        let calories = items.reduce(0) { $0 + $1.calories }
        return "\(items.map(\.name).joined(separator: ", ")), \(calories.displayWhole) cal"
    }
}

/// Sending the same key again can't log a meal twice.
struct MealSaveAttempt: Codable, Equatable {
    let signature: String
    let key: String
}

/// A meal belongs to the day it was entered, also when it is saved the next morning.
enum MealSaveDay {
    /// The day to send with a save, or nil when it is still that day.
    static func date(startedAt: Date, now: Date = Date(), calendar: Calendar = DateParser.userGregorianCalendar) -> String? {
        guard startedAt < now, !calendar.isDate(startedAt, inSameDayAs: now) else { return nil }
        return DateParser.calendarDayString(from: startedAt, calendar: calendar)
    }
}

/// Keeps meals in review on this phone, so closing the app before saving doesn't lose them.
final class UnsavedMealStore {
    static let shared = UnsavedMealStore(file: defaultFile)

    private struct Contents: Codable {
        let owner: String?
        let meals: [UnsavedMeal]
    }

    private let file: URL?
    /// The guest whose meals now belong to an account.
    private var handedOverGuest: String?

    init(file: URL?) { self.file = file }

    private static var defaultFile: URL? {
        let arguments = ProcessInfo.processInfo.arguments
        let isTest = arguments.contains("--macromesh-ui-testing") || arguments.contains("--macromesh-onboarding-testing")
        guard !isTest || arguments.contains("--test-unsaved-meals") else { return nil }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first?.appendingPathComponent("MacroMesh/unsaved-meals.json")
    }

    private var contents: Contents? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Contents.self, from: data)
    }

    /// `owner` is nil until the session has loaded, such as when the app starts without a connection.
    func load(owner: String?) -> [UnsavedMeal] {
        guard let contents else { return [] }
        if let owner, let stored = contents.owner, stored != owner {
            clear()
            return []
        }
        return contents.meals
    }

    func save(_ meals: [UnsavedMeal], owner: String?) {
        guard let file else { return }
        // The guest's Log screen can still finish a save after signing in. It must not take the meals back.
        if let owner, owner == handedOverGuest { return }
        guard !meals.isEmpty else { return clear() }
        let next = Contents(owner: owner ?? contents?.owner, meals: meals)
        guard let data = try? JSONEncoder().encode(next) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Signing in moves a guest's saved meals to the account, so the ones still in review go along.
    /// Meals stored for anyone else stay theirs, and `load` drops them.
    func handOver(fromGuest guest: String, to account: String) {
        guard guest != account, let contents, contents.owner == guest else { return }
        save(contents.meals, owner: account)
        handedOverGuest = guest
    }

    func clear() {
        if let file { try? FileManager.default.removeItem(at: file) }
    }
}

struct UnsavedMealCard: View {
    let meal: UnsavedMeal
    let onOpen: () -> Void

    var body: some View {
        NoticeBox {
            VStack(alignment: .leading, spacing: 4) {
                Text(meal.saveAttempt == nil ? "Your \(meal.mealType) isn't saved yet" : "Your \(meal.mealType) may not have saved")
                    .font(.mm(.subheadline, .semibold))
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                Text(meal.summary)
                    .font(.mm(.caption))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Open \(meal.mealType)", action: onOpen)
                    .font(.mm(.subheadline, .semibold))
                    .tint(MacroMeshTokens.accent)
                    .buttonStyle(TextButtonStyle())
                    .accessibilityLabel("Go back to your unsaved \(meal.mealType)")
            }
        }
    }
}

struct LearnedMealSuggestionCard: View {
    let suggestion: LearnedMealSuggestion
    let onAdd: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        NoticeBox {
            HStack(alignment: .top, spacing: 12) {
                FoodIcon(name: suggestion.item.food_name, size: 40)

                VStack(alignment: .leading, spacing: 4) {
                    Text(suggestion.title)
                        .font(.mm(.subheadline, .semibold))
                        .foregroundColor(MacroMeshTheme.text)
                    Text(suggestion.detail)
                        .font(.mm(.caption))
                        .foregroundColor(MacroMeshTheme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Add food", action: onAdd)
                        .font(.mm(.subheadline, .semibold))
                        .foregroundStyle(MacroMeshTokens.accent)
                        .buttonStyle(TextButtonStyle())
                    .accessibilityHint("Adds this previously confirmed food to the pending meal. Nothing is saved yet.")
                }

                Spacer(minLength: 0)

                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(.mm(.caption, .bold))
                        .foregroundColor(MacroMeshTheme.muted)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Dismiss suggestion")
            }
        }
    }
}

struct LogActionGlyph: View {
    let icon: String

    var body: some View {
        Image(systemName: icon)
            .font(.mm(size: 18, .semibold, relativeTo: .body))
            .foregroundStyle(MacroMeshTokens.accent)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}

struct QuickRepeatMealButton: View {
    let meal: ReusableMealSummary
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            FoodRow(name: meal.title, detail: detail, calories: meal.totalCalories.displayWhole)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Review \(meal.title)")
        .accessibilityValue("\(detail), \(meal.totalCalories.displayWhole) calories")
    }

    private var detail: String {
        let type = meal.mealType.capitalized
        guard let protein = meal.totalProtein else { return type }
        return "\(type), \(protein.displayWhole) g protein"
    }
}

enum LogReplyCopy {
    // Only compress routine recaps. Keep questions, advice and caveats intact.
    static func preview(_ text: String, intent: String?) -> String? {
        guard !text.contains("?") else { return nil }
        // The review card already shows all foods and macros. Only shorten a complete recap.
        let review = #"^(?:Ready to review|Reviewing) [^!?\n]+ for (?:breakfast|lunch|dinner|snack): ([0-9]+) calories, P[0-9]+g C[0-9]+g F[0-9]+g\. (Estimated|[0-9]+ of [0-9]+ estimated|Your saved version|Package label|Generic reference|Restaurant verified|Mixed sources)\. Save when ready\.$"#
        if intent == "new_food_item", text.range(of: review, options: .regularExpression) != nil {
            return text.replacingOccurrences(of: review, with: "About $1 calories. $2.", options: .regularExpression)
        }
        switch intent {
        case "new_food_item":
            let source = "(?:Estimated|Generic reference|USDA match|Brand verified|Restaurant verified|Your saved version)"
            let recap = #"^[^.!?\n]+, (?:about|roughly|around) ([0-9]+) calories(?: total)?\. (?:Mixed sources: )?\#(source)(?: and \#(source))*\.$"#
            guard text.range(of: recap, options: .regularExpression) != nil else { return nil }
            return text.replacingOccurrences(of: recap, with: "That’s about $1 calories.", options: .regularExpression)
        case "quantity_change", "correction", "add_to_current_meal":
            let shorter = text.replacingOccurrences(
                of: #"^(?:Got you, I |Nice, |Okay, |Got you\. |That makes sense\. |Okay, updating it\. )"#,
                with: "", options: .regularExpression
            )
            guard shorter != text, let first = shorter.first else { return nil }
            return first.uppercased() + String(shorter.dropFirst())
        default:
            return nil
        }
    }
}

struct ChatBubble: View {
    let role: String
    let text: String

    var isUser: Bool { role == "user" }

    var body: some View {
        HStack(spacing: 0) {
            if isUser { Spacer(minLength: 24) }
            Text(text)
                .font(.mm(.body))
                .foregroundStyle(isUser ? MacroMeshTokens.textPrimary : MacroMeshTokens.textSecondary)
                .multilineTextAlignment(.leading)
                .padding(.horizontal, isUser ? 14 : 0)
                .padding(.vertical, isUser ? 10 : 0)
                .background(
                    isUser ? MacroMeshTokens.field : Color.clear,
                    in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous)
                )
                .accessibilityLabel((isUser ? "You: " : "MacroMesh: ") + text)
            if !isUser { Spacer(minLength: 24) }
        }
    }
}

struct AssistantTypingCard: View {
    var body: some View {
        Text("Looking that up…")
            .font(.mm(.subheadline))
            .foregroundStyle(MacroMeshTokens.textSecondary)
        .padding(.vertical, 8)
        .transition(.opacity.combined(with: .move(edge: .bottom)))
    }
}

/// Asked before the first AI request. Scrolls, so both answers can be reached at the largest text sizes.
struct AIConsentSheet: View {
    let onAnswer: (_ allowed: Bool) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Allow AI logging?")
                    .font(.mm(.title2, .bold))
                    .accessibilityAddTraits(.isHeader)
                Text(AIMealLoggingConsent.disclosure)
                Link("Privacy Policy", destination: AppConfig.privacyPolicyURL)
                    .foregroundStyle(MacroMeshTokens.accent)
                    .buttonStyle(TextButtonStyle())
                Button("Allow AI logging") { onAnswer(true) }
                    .buttonStyle(PrimaryCTAButtonStyle())
                Button("Not now") { onAnswer(false) }
                    .buttonStyle(SecondaryCTAButtonStyle())
            }
            .font(.mm(.body))
            .foregroundStyle(MacroMeshTokens.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(MacroMeshTokens.margin)
            .padding(.top, 12)
        }
        .background(MacroMeshTokens.background.ignoresSafeArea())
    }
}

struct NutritionDisclaimerView: View {
    var body: some View {
        Text("Nutrition estimates are approximate and not medical advice. Review before saving.")
            .font(.mm(.caption2))
            .foregroundColor(MacroMeshTheme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel("Nutrition estimates are approximate and not medical advice. Review before saving.")
    }
}

/// "Report a wrong food": reason chips, an optional note and Send. The report carries the food's
/// normalized name and where its numbers came from, never the message the person typed.
struct FoodReportSheet: View {
    let mealID: String
    let items: [MealRequestItem]
    let onDone: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var selectedIndex = 0
    @State private var reason: FoodReportReason?
    @State private var note = ""
    @State private var isSending = false
    @State private var sendFailed = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
                    if items.count > 1 {
                        Picker("Food", selection: $selectedIndex) {
                            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                                Text(item.food_name).tag(index)
                            }
                        }
                        .pickerStyle(.menu)
                    } else if let item = items.first {
                        Text(item.food_name).font(.mm(.headline))
                    }
                    Text("What's wrong?")
                        .font(.mm(.subheadline, .semibold))
                    // One column at the largest text sizes, or "Something else" breaks in the middle of a word.
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: dynamicTypeSize.isAccessibilitySize ? 280 : 140), spacing: MacroMeshTokens.Space.xs)], spacing: MacroMeshTokens.Space.xs) {
                        ForEach(FoodReportReason.allCases) { option in
                            Button(option.title) { reason = option }
                                .buttonStyle(LogToolButtonStyle(prominent: reason == option))
                                .accessibilityAddTraits(reason == option ? .isSelected : [])
                        }
                    }
                    TextField(logTitle: "Add a note (optional)", text: $note)
                        .textFieldStyle(LogToolTextFieldStyle())
                        .onChange(of: note) { _, value in
                            if value.count > 200 { note = String(value.prefix(200)) }
                        }
                    if sendFailed {
                        Text("Couldn't send the report. Try again, or email it.")
                            .spoken("Couldn't send the report. Try again, or email it.")
                            .font(.mm(.caption))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                        Link("Email the report", destination: AppConfig.estimateReportURL(mealID: mealID))
                            .font(.mm(.caption))
                    }
                    Button(isSending ? "Sending…" : "Send report", action: send)
                        .buttonStyle(LogToolButtonStyle.primary)
                        .disabled(reason == nil || isSending || items.isEmpty)
                }
                .padding(MacroMeshTokens.margin)
            }
            .logToolSheetChrome("Report a wrong food")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onDone)
                }
            }
        }
    }

    private func send() {
        guard let reason, items.indices.contains(selectedIndex) else { return }
        let item = items[selectedIndex]
        isSending = true
        sendFailed = false
        Task {
            let sent = await BackendService.sendFoodReport(mealID: mealID, item: item, reason: reason, note: note)
            await MainActor.run {
                isSending = false
                if sent { onDone() } else { sendFailed = true }
            }
        }
    }
}

enum FoodReportReason: String, CaseIterable, Identifiable {
    case wrongFood = "wrong_food", wrongCalories = "wrong_calories", wrongPortion = "wrong_portion", missingFood = "missing_food", other

    var id: String { rawValue }

    var title: String {
        switch self {
        case .wrongFood: "Wrong food"
        case .wrongCalories: "Wrong calories"
        case .wrongPortion: "Wrong amount"
        case .missingFood: "Missing a food"
        case .other: "Something else"
        }
    }
}

enum FoodReportFields {
    /// Lowercase letters, digits and single spaces, at most 80 characters: the server's foodKey shape.
    static func foodKey(_ name: String) -> String {
        let mapped = name.lowercased().map { ($0.isASCII && ($0.isLetter || $0.isNumber)) ? $0 : " " }
        return String(mapped).split(separator: " ").joined(separator: " ").prefix(80).trimmingCharacters(in: .whitespaces)
    }

    static func label(_ item: MealRequestItem) -> String {
        if item.source_type == "AI_ESTIMATE" || item.used_ai_fallback == true || item.match_type == "ai_estimate" { return "estimate" }
        if item.review_status == "required" || item.confidence_label == "Needs Review" { return "review" }
        return item.source_type == nil ? "review" : "verified"
    }

    static func rung(_ item: MealRequestItem) -> String {
        let name = (item.source_name ?? "").lowercased()
        if name.contains("correction") || name.contains("learned") { return "user_correction" }
        // Package label numbers are the same data a barcode record carries.
        if name.contains("barcode") || name.contains("nutrition label") { return "barcode" }
        if label(item) == "estimate" { return "ai_estimate" }
        if item.source_type == "OFFICIAL_RESTAURANT" { return "restaurant_official" }
        if name.contains("usda") { return "usda_generic" }
        if name.contains("open food facts") || name.contains("fatsecret") { return "provider_generic" }
        return item.source_type == "GENERIC_REFERENCE" ? "catalog_verified" : "unknown"
    }

    static func path(_ item: MealRequestItem) -> String {
        let name = (item.source_name ?? "").lowercased()
        if name.contains("barcode") || name.contains("nutrition label") { return "barcode" }
        return item.match_type == "search" ? "search" : "chat"
    }
}

struct MealChoiceButtons: View {
    let options: [String]
    let choose: (String) -> Void
    let other: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                Button { choose(option) } label: {
                    Text(option)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium, style: .continuous))
                }
                .accessibilityLabel("Choose " + option)
            }
            Button(action: other) {
                Text("Something else").frame(minHeight: 44)
            }
        }
        .font(.mm(.body))
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
