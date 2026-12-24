import SwiftUI

extension Notification.Name {
    static let macroMeshMealsDidChange = Notification.Name("macroMeshMealsDidChange")
    static let macroMeshMealMutationFailed = Notification.Name("macroMeshMealMutationFailed")
}

enum MealTypeOption: String, CaseIterable, Identifiable {
    case breakfast
    case lunch
    case dinner
    case snack

    var id: String { rawValue }
    var label: String { rawValue.capitalized }
}

struct MealDraftValidation: Equatable {
    let messages: [String]
    var isValid: Bool { messages.isEmpty }
}

struct SavedMealEditorSheet: View {
    @EnvironmentObject private var sessionStore: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var meal: MealResponse
    @State private var isMutating = false
    @State private var loadFailure: String?

    init(meal: MealResponse) {
        _meal = State(initialValue: meal)
    }

    private var hasFoods: Bool { !(meal.items ?? []).isEmpty }

    var body: some View {
        NavigationView {
            if hasFoods {
                MealDetailView(meal: meal, isMutating: isMutating, onSave: save, onDelete: delete)
                    .id(meal.updatedSignature)
            } else {
                VStack(spacing: MacroMeshTokens.Space.md) {
                    if let loadFailure {
                        Text(loadFailure)
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                            .multilineTextAlignment(.center)
                        Button("Try again", action: loadFoods)
                            .buttonStyle(SecondaryCTAButtonStyle())
                    } else {
                        ProgressView("Loading foods")
                    }
                }
                .padding(MacroMeshTokens.Space.lg)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .navigationTitle(meal.displayTitle)
                .navigationBarTitleDisplayMode(.inline)
                .keepsBarButtons()
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                }
                .onAppear(perform: loadFoods)
            }
        }
    }

    /// Today's summary carries each meal's totals but not its foods.
    private func loadFoods() {
        guard let id = meal.id else {
            loadFailure = "This meal hasn’t finished saving yet. Try again in a moment."
            return
        }
        loadFailure = nil
        BackendService.fetchSavedMeal(id: id) { result in
            DispatchQueue.main.async {
                switch result {
                case .success(let found):
                    if let found, !(found.items ?? []).isEmpty {
                        meal = found
                    } else {
                        loadFailure = "This meal’s foods aren’t available. Pull down on Today to refresh."
                    }
                case .failure(let error):
                    sessionStore.apply(error)
                    loadFailure = RetryCopy.nonDestructiveFailure(action: "load this meal", error: error)
                }
            }
        }
    }

    private func save(_ original: MealResponse, _ request: PostMealRequest, completion: @escaping (String?) -> Void) {
        guard let mealID = original.id, !isMutating else {
            completion("Another change is still saving. Try again in a moment.")
            return
        }
        isMutating = true
        BackendService.updateMeal(id: mealID, request: request) { result in
            DispatchQueue.main.async {
                isMutating = false
                switch result {
                case .success(let response):
                    completion(nil)
                    if let updated = response.meal { meal = updated }
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                case .failure(let error):
                    sessionStore.apply(error)
                    completion(RetryCopy.nonDestructiveFailure(action: "save those changes", error: error))
                }
            }
        }
    }

    private func delete(_ target: MealResponse) {
        guard let mealID = target.id, !isMutating else { return }
        isMutating = true
        BackendService.deleteMeal(id: mealID) { result in
            DispatchQueue.main.async {
                isMutating = false
                switch result {
                case .success:
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                case .failure(let error):
                    sessionStore.apply(error)
                    // MealDetailView already dismissed itself; tell Today so the user knows the meal is still there.
                    NotificationCenter.default.post(
                        name: .macroMeshMealMutationFailed,
                        object: RetryCopy.nonDestructiveFailure(action: "delete that meal", error: error)
                    )
                }
            }
        }
    }
}

extension MealResponse {
    /// Changes whenever the saved values change, so an open detail view resets to the new version after a save.
    var updatedSignature: String {
        let foods = (items ?? []).map { item in
            "\(item.food_name):\(item.quantity):\(item.unit):\(item.calories):\(item.protein):\(item.carbs):\(item.fat)"
        }
        let summary = [id ?? "", mealType ?? "", rawText ?? "", date ?? "", String(safeTotalCalories)]
        return (summary + foods).joined(separator: "|")
    }
}

struct MealDetailView: View {
    let meal: MealResponse
    let isMutating: Bool
    /// Reports nil once saved, or why it failed. Editing stays open until the save is confirmed.
    let onSave: (MealResponse, PostMealRequest, @escaping (String?) -> Void) -> Void
    let onDelete: (MealResponse) -> Void

    private enum FoodPick: Identifiable {
        case add
        case replace(index: Int, name: String)

        var id: String {
            switch self {
            case .add: return "add"
            case .replace(let index, _): return "replace-\(index)"
            }
        }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var editing = false
    @State private var draft: MealDraft
    @State private var foodPick: FoodPick?
    @State private var showDeleteConfirmation = false
    @State private var showDiscardConfirmation = false
    @State private var validationMessages: [String] = []

    init(
        meal: MealResponse,
        isMutating: Bool,
        onSave: @escaping (MealResponse, PostMealRequest, @escaping (String?) -> Void) -> Void,
        onDelete: @escaping (MealResponse) -> Void
    ) {
        self.meal = meal
        self.isMutating = isMutating
        self.onSave = onSave
        self.onDelete = onDelete
        _draft = State(initialValue: MealDraft(meal: meal))
    }

    private var hasChanges: Bool { editing && draft != MealDraft(meal: meal) }

    var body: some View {
        Form {
            if !validationMessages.isEmpty {
                FormSection("Needs attention") {
                    ForEach(validationMessages, id: \.self) { message in
                        Label(message, systemImage: "exclamationmark.triangle")
                            .font(.mm(.footnote))
                            .foregroundStyle(MacroMeshTokens.warning)
                    }
                }
            }

            if editing {
                FormSection("Summary") {
                    LabeledContent("Title") {
                        TextField("Title", text: $draft.title)
                            .textInputAutocapitalization(.sentences)
                            .multilineTextAlignment(.trailing)
                    }
                    Picker("Meal type", selection: $draft.mealType) {
                        ForEach(MealTypeOption.allCases) { option in
                            Text(option.label).tag(option.rawValue)
                        }
                    }
                    // Only the day is saved, so only the day is offered.
                    DatePicker("Date", selection: $draft.date, displayedComponents: .date)
                    LabeledContent("Calories", value: draft.totalCalories.displayWhole.formatted())
                    LabeledContent("Protein", value: "\(draft.totalProtein.displayWhole) g")
                    LabeledContent("Carbs", value: "\(draft.totalCarbs.displayWhole) g")
                    LabeledContent("Fat", value: "\(draft.totalFat.displayWhole) g")
                }
            } else {
                Section { mealHeading.listRowSeparator(.hidden) }
            }

            FormSection("Foods") {
                if draft.items.isEmpty {
                    Text(editing ? "Add a food to keep this meal." : "No food details are available for this meal.")
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                } else {
                    // Index identity: an item's own `id` is built from its name, unit and quantity, so it would
                    // change on every keystroke (dropping focus) and collide for two identical items.
                    ForEach(draft.items.indices, id: \.self) { index in
                        if draft.items.indices.contains(index) {
                            if editing { foodEditor(index) } else { foodSummary(draft.items[index]) }
                        }
                    }
                    .onDelete { offsets in
                        guard editing else { return }
                        draft.items.remove(atOffsets: offsets)
                    }
                    .deleteDisabled(!editing)
                }
                if editing {
                    Button("Add a food", systemImage: "plus") { foodPick = .add }
                        .buttonStyle(TextButtonStyle())
                }
            }
            .disabled(isMutating)

            if !editing {
                Section {
                    Button("Log again") {
                        dismiss()
                        LogHandoff.shared.send(.repeatMeal(meal))
                    }
                    .foregroundStyle(MacroMeshTokens.accent)
                    .disabled(isMutating)
                    .accessibilityHint("Opens the same foods and portions in Log to review before saving.")
                    Button("Delete meal", role: .destructive) { showDeleteConfirmation = true }
                        .disabled(isMutating || meal.id == nil)
                }
            }
        }
        .listStyle(.grouped)
        .plainFormBackground()
        .font(.mm(.body))
        .navigationTitle(editing ? "Edit meal" : "Meal")
        .navigationBarTitleDisplayMode(.inline)
        .keepsBarButtons()
        .interactiveDismissDisabled(hasChanges || isMutating)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                if editing {
                    Button("Cancel") {
                        if hasChanges { showDiscardConfirmation = true } else { cancelEditing() }
                    }
                    .disabled(isMutating)
                } else {
                    Button("Done") { dismiss() }
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                if isMutating {
                    ProgressView()
                } else if editing {
                    Button("Save", action: validateAndSave)
                } else {
                    Button("Edit") {
                        draft = MealDraft(meal: meal)
                        validationMessages = []
                        editing = true
                    }
                }
            }
        }
        .sheet(item: $foodPick) { pick in
            switch pick {
            case .add:
                FoodSearchSheet(onSelect: { draft.add($0.reviewItems) })
            case .replace(let index, let name):
                FoodSearchSheet(onSelect: { draft.replace(at: index, with: $0.reviewItems) }, initialQuery: name)
            }
        }
        .alert("Delete this meal?", isPresented: $showDeleteConfirmation) {
            Button("Delete", role: .destructive) {
                onDelete(meal)
                dismiss()
            }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("\(meal.safeTotalCalories.displayWhole) calories will be removed from \(meal.displayDate).")
        }
        .alert("Discard your changes?", isPresented: $showDiscardConfirmation) {
            Button("Discard changes", role: .destructive) { cancelEditing() }
            Button("Keep editing", role: .cancel) { }
        } message: {
            Text("The meal stays as it was last saved.")
        }
    }

    private var mealHeading: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(meal.displayTitle)
                .font(.mm(size: 26, .bold, relativeTo: .title))
                .accessibilityAddTraits(.isHeader)
            Text("\(meal.displayMealType), \(meal.displayDate)")
                .font(.mm(.subheadline))
                .foregroundStyle(MacroMeshTokens.textSecondary)
            Text("\(meal.safeTotalCalories.displayWhole.formatted()) calories")
                .font(.mm(.title3, .bold).monospacedDigit())
                .padding(.top, 10)
            Text("\(meal.safeTotalProtein.displayWhole) g protein, \(meal.safeTotalCarbs.displayWhole) g carbs, \(meal.safeTotalFat.displayWhole) g fat")
                .font(.mm(.subheadline).monospacedDigit())
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
        .foregroundStyle(MacroMeshTokens.textPrimary)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func foodSummary(_ item: MealRequestItem) -> some View {
        let trust = MealItem(from: item).trust
        let amount = item.quantity.formatted(.number.precision(.fractionLength(0...2)))
        return FoodRow(
            name: item.food_name.capitalized,
            detail: "\(amount) \(item.unit), \(trust.badge)",
            calories: item.calories.displayWhole,
            isEstimate: trust.tone == .review
        )
        .accessibilityElement(children: .combine)
    }

    private func foodEditor(_ index: Int) -> some View {
        let item = draft.items[index]
        return VStack(alignment: .leading, spacing: 8) {
            TextField("Food", text: textBinding(index, \.food_name))
                .font(.mm(.headline))
                .textInputAutocapitalization(.words)
            LabeledContent("Amount") {
                HStack {
                    DecimalField(label: "Amount of \(item.food_name)", value: quantityBinding(index), allowsZero: false)
                        .multilineTextAlignment(.trailing)
                    TextField("Unit", text: textBinding(index, \.unit))
                        .textInputAutocapitalization(.never)
                        .frame(maxWidth: 110)
                        .accessibilityLabel("Unit for \(item.food_name)")
                }
            }
            .accessibilityHint("Changing the amount updates calories and macros.")
            nutrientField("Calories", index, \.calories)
            nutrientField("Protein (g)", index, \.protein)
            nutrientField("Carbs (g)", index, \.carbs)
            nutrientField("Fat (g)", index, \.fat)
            if item.source_name == MealDraft.userEditSourceName {
                Text("You edited this, so it shows as an estimate.")
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
            HStack {
                Button("Pick a different food") { foodPick = .replace(index: index, name: item.food_name) }
                    .foregroundStyle(MacroMeshTokens.accent)
                Spacer()
                Button("Remove", role: .destructive) { draft.items.remove(at: index) }
                    .accessibilityLabel("Remove \(item.food_name)")
            }
            .font(.mm(.subheadline))
            .buttonStyle(TextButtonStyle())
        }
        .textFieldStyle(.plain)
    }

    private func nutrientField(_ label: String, _ index: Int, _ keyPath: WritableKeyPath<MealRequestItem, Double>) -> some View {
        LabeledContent(label) {
            DecimalField(label: label, value: nutrientBinding(index, keyPath))
                .multilineTextAlignment(.trailing)
        }
    }

    private func textBinding(_ index: Int, _ keyPath: WritableKeyPath<MealRequestItem, String>) -> Binding<String> {
        Binding(
            get: { draft.items.indices.contains(index) ? draft.items[index][keyPath: keyPath] : "" },
            set: { draft.setText($0, keyPath, at: index) }
        )
    }

    private func quantityBinding(_ index: Int) -> Binding<Double> {
        Binding(
            get: { draft.items.indices.contains(index) ? draft.items[index].quantity : 0 },
            set: { draft.setQuantity($0, at: index) }
        )
    }

    private func nutrientBinding(_ index: Int, _ keyPath: WritableKeyPath<MealRequestItem, Double>) -> Binding<Double> {
        Binding(
            get: { draft.items.indices.contains(index) ? draft.items[index][keyPath: keyPath] : 0 },
            set: { draft.setNutrient($0, keyPath, at: index) }
        )
    }

    private func validateAndSave() {
        guard meal.id != nil else {
            validationMessages = ["This meal hasn't finished saving yet. Try again in a moment."]
            Spoken.say(validationMessages[0])
            return
        }

        let validation = draft.validate()
        validationMessages = validation.messages
        guard validation.isValid else {
            Spoken.say(validation.messages.joined(separator: " "))
            return
        }
        onSave(meal, draft.request) { failure in
            if let failure {
                validationMessages = [failure]
                Spoken.say(failure)
            } else {
                editing = false
            }
        }
    }

    private func cancelEditing() {
        draft = MealDraft(meal: meal)
        validationMessages = []
        editing = false
    }
}

/// Reads what a person types into a number field, including "12,5" on a phone set to a comma region.
enum DecimalInput {
    static func parse(_ input: String, locale: Locale = .current) -> Double? {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        let grouped = text.range(of: #"^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$"#, options: .regularExpression) != nil
        if grouped && locale.decimalSeparator != "," {
            text = text.replacingOccurrences(of: ",", with: "")
        } else {
            text = text.replacingOccurrences(of: ",", with: ".")
        }
        guard text.range(of: #"^(?:\d+\.?\d*|\.\d+)$"#, options: .regularExpression) != nil,
              let value = Double(text), value.isFinite else { return nil }
        return value
    }

    static func text(_ value: Double, places: Int = 2, locale: Locale = .current) -> String {
        value.formatted(.number.grouping(.never).precision(.fractionLength(0...places)).locale(locale))
    }
}

/// A number field that updates its value on every keystroke, so tapping Save right after typing keeps the change.
struct DecimalField: View {
    let label: String
    @Binding var value: Double
    var allowsZero = true
    var onFocusChange: ((Bool) -> Void)? = nil
    /// A field that stands alone needs a full-height tap area. In a form the row provides it.
    var minHeight: CGFloat? = nil
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        TextField(label, text: $text)
            .keyboardType(.decimalPad)
            .focused($focused)
            .accessibilityLabel(label)
            .frame(minHeight: minHeight)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            .onAppear { text = DecimalInput.text(value) }
            .onChange(of: text) { _, typed in
                guard focused, let number = DecimalInput.parse(typed), allowsZero || number > 0,
                      typed != DecimalInput.text(value) else { return }
                value = number
            }
            .onChange(of: value) { _, next in
                // Keep "1." and "0.50" as typed; follow changes made elsewhere, such as the + button.
                if !focused || DecimalInput.parse(text) != next { text = DecimalInput.text(next) }
            }
            .onChange(of: focused) { _, isFocused in
                onFocusChange?(isFocused)
                if isFocused {
                    // Typing replaces the number. The caret can land before it, which turned "2" over "1" into "21".
                    DispatchQueue.main.async {
                        UIApplication.shared.sendAction(#selector(UIResponder.selectAll(_:)), to: nil, from: nil, for: nil)
                    }
                }
                // An empty or unreadable entry goes back to the number that is really saved.
                if !isFocused { text = DecimalInput.text(value) }
            }
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    if focused {
                        Spacer()
                        Button("Done") { focused = false }
                    }
                }
            }
    }
}

struct MealDraft: Equatable {
    var title: String
    var mealType: String
    var date: Date
    var confidenceScore: Double
    var items: [MealRequestItem]

    init(meal: MealResponse) {
        title = meal.rawText ?? ""
        mealType = MealTypeOption(rawValue: meal.normalizedMealType)?.rawValue ?? MealTypeOption.snack.rawValue
        date = meal.localMealDate ?? Date()
        confidenceScore = min(max(meal.confidenceScore ?? 0.95, 0), 1)
        items = meal.items ?? []
    }

    var request: PostMealRequest {
        PostMealRequest(meal_type: mealType, confidence_score: confidenceScore, raw_text: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : title.trimmingCharacters(in: .whitespacesAndNewlines), notes: nil, date: DateParser.calendarDayString(from: date), items: items)
    }

    mutating func add(_ foods: [MealRequestItem]) {
        items.append(contentsOf: foods)
    }

    /// Swaps one food for the one picked in search. The other foods keep their values and sources.
    mutating func replace(at index: Int, with foods: [MealRequestItem]) {
        guard items.indices.contains(index), !foods.isEmpty else { return }
        items.replaceSubrange(index...index, with: foods)
    }

    /// Source name for an item whose nutrition the user typed in themselves.
    static let userEditSourceName = "Edited by you"

    /// Changing a portion rescales every nutrient by the same ratio, so "1 cup" to "2 cups" doubles the calories.
    /// The item keeps its source and trust label, because the per-unit values still come from that source.
    mutating func setQuantity(_ quantity: Double, at index: Int) {
        guard items.indices.contains(index) else { return }
        let old = items[index].quantity
        items[index].quantity = quantity
        guard quantity.isFinite, quantity > 0, old.isFinite, old > 0, quantity != old else { return }

        let ratio = quantity / old
        var item = items[index]
        item.calories *= ratio
        item.protein *= ratio
        item.carbs *= ratio
        item.fat *= ratio
        item.fiber *= ratio
        item.sugar *= ratio
        item.sodium *= ratio
        item.normalizedGrams = item.normalizedGrams.map { $0 * ratio }
        item.normalizedOunces = item.normalizedOunces.map { $0 * ratio }
        if item.userQuantity != nil { item.userQuantity = quantity }
        if var basis = item.nutrition_basis {
            basis.scale_factor *= ratio
            item.nutrition_basis = basis
        }
        items[index] = item
    }

    /// Typing a nutrient value replaces what the source said, so the item is relabeled as the user's own estimate.
    mutating func setNutrient(_ value: Double, _ keyPath: WritableKeyPath<MealRequestItem, Double>, at index: Int) {
        guard items.indices.contains(index), items[index][keyPath: keyPath] != value else { return }
        items[index][keyPath: keyPath] = value
        markEditedByUser(at: index)
    }

    /// Renaming a food or changing its unit means the stored nutrition may no longer describe it.
    mutating func setText(_ value: String, _ keyPath: WritableKeyPath<MealRequestItem, String>, at index: Int) {
        guard items.indices.contains(index), items[index][keyPath: keyPath] != value else { return }
        items[index][keyPath: keyPath] = value
        markEditedByUser(at: index)
    }

    private mutating func markEditedByUser(at index: Int) {
        var item = items[index]
        guard item.source_name != Self.userEditSourceName else { return }
        item.source_type = "AI_ESTIMATE"
        item.source_name = Self.userEditSourceName
        item.confidence_label = "Estimated"
        item.is_trusted = false
        item.catalog_food_id = nil
        item.nutrition_basis = nil
        item.review_status = nil
        items[index] = item
    }

    var totalCalories: Double { items.reduce(0) { $0 + max($1.calories, 0) } }
    var totalProtein: Double { items.reduce(0) { $0 + max($1.protein, 0) } }
    var totalCarbs: Double { items.reduce(0) { $0 + max($1.carbs, 0) } }
    var totalFat: Double { items.reduce(0) { $0 + max($1.fat, 0) } }

    func validate() -> MealDraftValidation {
        var messages: [String] = []
        if MealTypeOption(rawValue: mealType) == nil {
            messages.append("Choose breakfast, lunch, dinner, or snack.")
        }
        if items.isEmpty {
            messages.append("A saved meal must keep at least one food item. Delete the meal instead if needed.")
        }
        if confidenceScore < 0 || confidenceScore > 1 {
            messages.append("Confidence must stay between 0 and 1.")
        }
        for (index, item) in items.enumerated() {
            let label = item.food_name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Item \(index + 1)" : item.food_name
            if item.food_name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                messages.append("Item \(index + 1) needs a food name.")
            }
            if item.unit.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                messages.append("\(label) needs a unit.")
            }
            if item.quantity <= 0 || !item.quantity.isFinite {
                messages.append("\(label) needs a quantity above 0.")
            }
            let nutrients = [("calories", item.calories), ("protein", item.protein), ("carbs", item.carbs), ("fat", item.fat), ("fiber", item.fiber), ("sugar", item.sugar), ("sodium", item.sodium)]
            for nutrient in nutrients where nutrient.1 < 0 || !nutrient.1.isFinite {
                messages.append("\(label) has an invalid \(nutrient.0) value.")
            }
        }
        return MealDraftValidation(messages: messages)
    }
}

struct DateParser {
    static func parseMealDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: raw) { return date }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        return standard.date(from: raw)
    }

    /// The server stores a meal's `date` as the user's calendar day at midnight UTC, and `createdAt` as the instant
    /// it was saved. Reading `date` as an instant puts US meals on the previous day at 7 or 8 PM, so rebuild the
    /// moment in the user's own calendar: the day from `date`, the time of day from `createdAt`.
    /// The server speaks Gregorian dates, so day math uses a Gregorian calendar in the user's time zone even when
    /// the device calendar is Buddhist, Japanese, and so on.
    static var userGregorianCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        return calendar
    }

    /// The user's calendar day as `yyyy-MM-dd`, which the server stores as that day. An ISO instant would be read
    /// as the UTC day and move evening meals in the Americas to the next day.
    static func calendarDayString(from date: Date, calendar: Calendar = userGregorianCalendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
    }

    /// A weigh-in is stored as a calendar day at midnight UTC. Read as an instant, it shows as the day before in the US.
    static func weighInDate(_ raw: String?, calendar: Calendar = userGregorianCalendar) -> Date? {
        guard let stored = parseMealDate(raw) else { return nil }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        guard utc.startOfDay(for: stored) == stored else { return stored }
        return calendar.date(from: utc.dateComponents([.year, .month, .day], from: stored))
    }

    static func mealLocalDate(date rawDate: String?, createdAt rawCreatedAt: String?, calendar: Calendar = userGregorianCalendar) -> Date? {
        let createdAt = parseMealDate(rawCreatedAt)
        guard let day = parseMealDate(rawDate) else { return createdAt }

        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let dayParts = utc.dateComponents([.year, .month, .day, .hour, .minute, .second], from: day)
        guard dayParts.hour == 0, dayParts.minute == 0, dayParts.second == 0 else {
            // Not a calendar-day value (older data or fixtures): it is already the real moment.
            return day
        }

        var local = DateComponents()
        local.year = dayParts.year
        local.month = dayParts.month
        local.day = dayParts.day
        if let createdAt {
            let time = calendar.dateComponents([.hour, .minute, .second], from: createdAt)
            local.hour = time.hour
            local.minute = time.minute
            local.second = time.second
        } else {
            local.hour = 12
        }
        return calendar.date(from: local)
    }
}

extension MealResponse {
    var localMealDate: Date? { DateParser.mealLocalDate(date: date, createdAt: createdAt) }
    var stableID: String { id ?? rawText ?? date ?? createdAt ?? "unsaved-meal" }
    var safeTotalCalories: Double { max(totalCalories ?? totalFromItems(\.calories), 0) }
    var safeTotalProtein: Double { max(totalProtein ?? totalFromItems(\.protein), 0) }
    var safeTotalCarbs: Double { max(totalCarbs ?? totalFromItems(\.carbs), 0) }
    var safeTotalFat: Double { max(totalFat ?? totalFromItems(\.fat), 0) }

    private func totalFromItems(_ keyPath: KeyPath<MealRequestItem, Double>) -> Double {
        (items ?? []).reduce(0) { $0 + max($1[keyPath: keyPath], 0) }
    }

    var displayTitle: String {
        if let rawText, !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return rawText }
        if let first = items?.first?.food_name, !first.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return first.capitalized }
        return "Saved meal"
    }
    var normalizedMealType: String { (mealType ?? "snack").lowercased() }
    var displayMealType: String { MealTypeOption(rawValue: normalizedMealType)?.label ?? "Snack" }
    var displayDate: String {
        guard let parsed = localMealDate else { return "Date unavailable" }
        return DateFormatter.mealDisplay.string(from: parsed)
    }
}

extension DateFormatter {
    static var mealDisplay: DateFormatter {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter
    }
}
