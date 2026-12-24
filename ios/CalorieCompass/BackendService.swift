// BackendService.swift
// MacroMesh
//
// Handles API calls for meal assistant, meals, dashboard, profile, and native meal management.
//
import Foundation

struct MealAssistantTranscriptMessage: Codable, Equatable {
    let role: String
    let text: String
}

struct MealAssistantPendingTotals: Codable, Equatable {
    var calories: Double
    var protein: Double
    var carbs: Double
    var fat: Double
    var fiber: Double
    var sugar: Double
    var sodium: Double
}

struct MealAssistantPendingMeal: Codable, Equatable {
    var id: String
    var version: Int
    var status: String
    var mealType: String
    var displayTitle: String
    var rawText: String?
    var items: [MealRequestItem]
    var totals: MealAssistantPendingTotals
    var confidenceScore: Double
    var createdAt: String?
    var updatedAt: String?
    var expiresAt: String?
    var savedMealId: String?
    var idempotencyKey: String?
}

struct MealAssistantClarificationDetails: Codable, Equatable {
    var itemId: String?
    var itemIdentity: MealAssistantClarificationIdentity?
    var knownFields: [String: String]
    var missingFields: [String]
    var question: String
    var turnCount: Int
    var lastQuestionFingerprint: String?
}

struct MealAssistantClarificationIdentity: Codable, Equatable {
    var brand: String?
    var canonicalName: String?
}

struct MealCountFocus: Codable, Equatable {
    let mealId: String
    let version: Int
    let index: Int
    let name: String
}

struct MealAssistantState: Codable, Equatable {
    var draftId: String? = nil
    var draftVersion: Int? = nil
    var supportsDrafts: Bool? = nil
    var draftItemsEdited: Bool? = nil
    var countFocus: MealCountFocus? = nil
    var currentMealItems: [MealRequestItem] = []
    var pendingMeal: MealAssistantPendingMeal? = nil
    var pendingClarification: String? = nil
    var pendingClarificationDetails: MealAssistantClarificationDetails? = nil
    var lastAssistantQuestion: String? = nil
    var userCorrections: [String] = []
    var saved: Bool = false
    var mealType: String = "snack"
    var userName: String? = nil
    var currentMealText: String? = nil
    var confidenceScore: Double = 0.82
    var sourceReusableMealId: String? = nil
    var editingMealId: String? = nil
    var lastAssistantReply: String? = nil
    var activeTopic: String? = nil
    var activeMode: String? = nil
    var activeQuestion: String? = nil
    var previousIntent: String? = nil
    var previousUserMessage: String? = nil
}

struct MealAssistantContext: Codable, Equatable {
    var favoriteMeals: [MealAssistantMemoryMeal] = []
    var recentMeals: [MealAssistantMemoryMeal] = []
    var nutritionPreferences: String? = nil
    var proteinGoal: Double? = nil
    var dailyCalorieGoal: Double? = nil
    var todayProtein: Double? = nil
    var todayCarbs: Double? = nil
    var todayFat: Double? = nil
    var todayCalories: Double? = nil
    var remainingProtein: Double? = nil
    var remainingCarbs: Double? = nil
    var remainingFat: Double? = nil
    var remainingCalories: Double? = nil
    var todayMealCount: Double? = nil
}

struct MealAssistantMemoryMeal: Codable, Equatable {
    var id: String
    var title: String
    var rawText: String?
    var mealType: String
    var totalCalories: Double
    var confidenceScore: Double
    var items: [MealRequestItem]
}

struct MealAssistantRequest: Codable {
    let message: String
    let state: MealAssistantState
    let context: MealAssistantContext?
    let conversationHistory: [MealAssistantTranscriptMessage]
}

struct MealAssistantTotals: Codable, Equatable {
    let calories: Double
    let protein: Double
    let carbs: Double
    let fat: Double
    let fiber: Double
    let sugar: Double
    let sodium: Double
}

struct MealAssistantMeal: Codable, Equatable {
    let items: [MealRequestItem]
    let totals: MealAssistantTotals
    let confidence_score: Double
}

struct MealNutritionValues: Codable, Equatable {
    var calories: Double
    var protein: Double
    var carbs: Double
    var fat: Double
    var fiber: Double
    var sugar: Double
    var sodium: Double
}

struct MealNutritionBasis: Codable, Equatable {
    var type: String
    var provider_quantity: Double
    var provider_unit: String
    var provider_weight_grams: Double?
    var scale_factor: Double
    var base_nutrition: MealNutritionValues
}

struct MealFoodChoice: Codable, Equatable {
    let askedFor: String
    let options: [String]

    static func take(_ option: String, from choice: inout MealFoodChoice?) -> String? {
        guard choice?.options.contains(option) == true else { return nil }
        choice = nil
        return option
    }
}

struct MealAssistantResponse: Codable {
    let food_choice: MealFoodChoice?
    let assistant_reply: String
    let meal: MealAssistantMeal
    let next_state: MealAssistantState
    let intent: String?
    let should_save_meal: Bool?
    let clarification_question: String?

    enum CodingKeys: String, CodingKey {
        case food_choice
        case assistant_reply
        case meal
        case next_state
        case intent
        case should_save_meal
        case clarification_question
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let choice = try? container.decode(MealFoodChoice.self, forKey: .food_choice),
           !choice.askedFor.isEmpty, (1...3).contains(choice.options.count),
           choice.options.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.count <= 100 }) {
            food_choice = choice
        } else {
            food_choice = nil
        }
        assistant_reply = try container.decode(String.self, forKey: .assistant_reply)
        meal = try container.decode(MealAssistantMeal.self, forKey: .meal)
        next_state = try container.decode(MealAssistantState.self, forKey: .next_state)
        intent = try container.decodeIfPresent(String.self, forKey: .intent)
        should_save_meal = try container.decodeIfPresent(Bool.self, forKey: .should_save_meal)
        clarification_question = try container.decodeIfPresent(String.self, forKey: .clarification_question)
    }
}

struct MealRequestItem: Codable, Equatable, Identifiable {
    var id: String { food_name + unit + String(quantity) }
    var food_name: String
    var quantity: Double
    var unit: String
    var calories: Double
    var protein: Double
    var carbs: Double
    var fat: Double
    var fiber: Double
    var sugar: Double
    var sodium: Double
    var notes: String?
    var source_type: String?
    var source_name: String?
    var confidence_label: String?
    var is_trusted: Bool?
    var catalog_food_id: String?
    var match_type: String?
    var matched_query: String?
    var original_user_text: String?
    var provider_used: String?
    var used_ai_fallback: Bool?
    var userQuantity: Double?
    var userUnit: String?
    var userTextSpan: String?
    var normalizedGrams: Double?
    var normalizedOunces: Double?
    var sourceId: String?
    var providerCandidateId: String?
    var confidence: Double?
    var brand: String?
    var modifiers: [String]?
    var alternates: [String]?
    var requested_modifiers: [String]?
    var modifier_resolution: String?
    var review_status: String?
    var nutrition_basis: MealNutritionBasis?

    init(
        food_name: String,
        quantity: Double,
        unit: String,
        calories: Double,
        protein: Double,
        carbs: Double,
        fat: Double,
        fiber: Double,
        sugar: Double,
        sodium: Double,
        notes: String?,
        source_type: String?,
        source_name: String?,
        confidence_label: String?,
        is_trusted: Bool? = nil,
        catalog_food_id: String? = nil,
        match_type: String? = nil,
        matched_query: String? = nil,
        original_user_text: String? = nil,
        provider_used: String? = nil,
        used_ai_fallback: Bool? = nil,
        userQuantity: Double? = nil,
        userUnit: String? = nil,
        userTextSpan: String? = nil,
        normalizedGrams: Double? = nil,
        normalizedOunces: Double? = nil,
        sourceId: String? = nil,
        providerCandidateId: String? = nil,
        confidence: Double? = nil,
        requested_modifiers: [String]? = nil,
        modifier_resolution: String? = nil,
        review_status: String? = nil,
        nutrition_basis: MealNutritionBasis? = nil
    ) {
        self.food_name = food_name
        self.quantity = quantity
        self.unit = unit
        self.calories = calories
        self.protein = protein
        self.carbs = carbs
        self.fat = fat
        self.fiber = fiber
        self.sugar = sugar
        self.sodium = sodium
        self.notes = notes
        self.source_type = source_type
        self.source_name = source_name
        self.confidence_label = confidence_label
        self.is_trusted = is_trusted
        self.catalog_food_id = catalog_food_id
        self.match_type = match_type
        self.matched_query = matched_query
        self.original_user_text = original_user_text
        self.provider_used = provider_used
        self.used_ai_fallback = used_ai_fallback
        self.userQuantity = userQuantity
        self.userUnit = userUnit
        self.userTextSpan = userTextSpan
        self.normalizedGrams = normalizedGrams
        self.normalizedOunces = normalizedOunces
        self.sourceId = sourceId
        self.providerCandidateId = providerCandidateId
        self.confidence = confidence
        self.requested_modifiers = requested_modifiers
        self.modifier_resolution = modifier_resolution
        self.review_status = review_status
        self.nutrition_basis = nutrition_basis
    }

    enum CodingKeys: String, CodingKey {
        case food_name
        case quantity
        case unit
        case calories
        case protein
        case carbs
        case fat
        case fiber
        case sugar
        case sodium
        case notes
        case source_type
        case source_name
        case confidence_label
        case is_trusted
        case catalog_food_id
        case match_type
        case matched_query
        case original_user_text
        case provider_used
        case used_ai_fallback
        case userQuantity
        case userUnit
        case userTextSpan
        case normalizedGrams
        case normalizedOunces
        case sourceId
        case providerCandidateId
        case confidence
        case brand, modifiers, alternates
        case requested_modifiers
        case modifier_resolution
        case review_status
        case nutrition_basis
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        food_name = try container.decodeIfPresent(String.self, forKey: .food_name) ?? "Food item"
        quantity = try container.decodeIfPresent(Double.self, forKey: .quantity) ?? 1
        unit = try container.decodeIfPresent(String.self, forKey: .unit) ?? "serving"
        calories = try container.decodeIfPresent(Double.self, forKey: .calories) ?? 0
        protein = try container.decodeIfPresent(Double.self, forKey: .protein) ?? 0
        carbs = try container.decodeIfPresent(Double.self, forKey: .carbs) ?? 0
        fat = try container.decodeIfPresent(Double.self, forKey: .fat) ?? 0
        fiber = try container.decodeIfPresent(Double.self, forKey: .fiber) ?? 0
        sugar = try container.decodeIfPresent(Double.self, forKey: .sugar) ?? 0
        sodium = try container.decodeIfPresent(Double.self, forKey: .sodium) ?? 0
        notes = try container.decodeIfPresent(String.self, forKey: .notes)
        source_type = try container.decodeIfPresent(String.self, forKey: .source_type)
        source_name = try container.decodeIfPresent(String.self, forKey: .source_name)
        confidence_label = try container.decodeIfPresent(String.self, forKey: .confidence_label)
        is_trusted = try container.decodeIfPresent(Bool.self, forKey: .is_trusted)
        catalog_food_id = try container.decodeIfPresent(String.self, forKey: .catalog_food_id)
        match_type = try container.decodeIfPresent(String.self, forKey: .match_type)
        matched_query = try container.decodeIfPresent(String.self, forKey: .matched_query)
        original_user_text = try container.decodeIfPresent(String.self, forKey: .original_user_text)
        provider_used = try container.decodeIfPresent(String.self, forKey: .provider_used)
        used_ai_fallback = try container.decodeIfPresent(Bool.self, forKey: .used_ai_fallback)
        userQuantity = try container.decodeIfPresent(Double.self, forKey: .userQuantity)
        userUnit = try container.decodeIfPresent(String.self, forKey: .userUnit)
        userTextSpan = try container.decodeIfPresent(String.self, forKey: .userTextSpan)
        normalizedGrams = try container.decodeIfPresent(Double.self, forKey: .normalizedGrams)
        normalizedOunces = try container.decodeIfPresent(Double.self, forKey: .normalizedOunces)
        sourceId = try container.decodeIfPresent(String.self, forKey: .sourceId)
        providerCandidateId = try container.decodeIfPresent(String.self, forKey: .providerCandidateId)
        confidence = try container.decodeIfPresent(Double.self, forKey: .confidence)
        brand = try? container.decode(String.self, forKey: .brand)
        modifiers = try? container.decode([String].self, forKey: .modifiers)
        alternates = try? container.decode([String].self, forKey: .alternates)
        requested_modifiers = try container.decodeIfPresent([String].self, forKey: .requested_modifiers)
        modifier_resolution = try container.decodeIfPresent(String.self, forKey: .modifier_resolution)
        review_status = try container.decodeIfPresent(String.self, forKey: .review_status)
        nutrition_basis = try container.decodeIfPresent(MealNutritionBasis.self, forKey: .nutrition_basis)
    }
}

enum MealAssistantLocalCommand: Equatable {
    case discard
    /// Start another meal and keep the one in review for later.
    case startNewMeal
    case save
    case removeItem(String)
}

enum MealAssistantQuantityResolution: Equatable {
    case target(foodName: String)
    case clarify
}

struct MealAssistantClientLogic {
    static func shouldApplyResponse(requestID: UUID, activeRequestID: UUID?) -> Bool {
        requestID == activeRequestID
    }

    static func authoritativeItems(responseItems: [MealRequestItem], state: MealAssistantState) -> [MealRequestItem] {
        if let pending = state.pendingMeal,
           ["resolving", "readyForReview", "saving", "failed"].contains(pending.status) {
            return pending.items
        }
        if !state.currentMealItems.isEmpty {
            return state.currentMealItems
        }
        return responseItems
    }

    static func reconciledAssistantReply(
        _ reply: String,
        responseItems: [MealRequestItem],
        authoritativeItems: [MealRequestItem],
        saved: Bool
    ) -> String {
        guard !saved,
              !authoritativeItems.isEmpty,
              saveSignature(for: responseItems) != saveSignature(for: authoritativeItems) else {
            return reply
        }
        let names = authoritativeItems.map(\.food_name).joined(separator: " and ")
        return "I found \(names). Review \(authoritativeItems.count == 1 ? "it" : "them") below before saving."
    }

    /// The meal a new log most likely is, from the local time: breakfast 5-11, lunch 11-4, dinner 4-10,
    /// otherwise a snack. Same hours as the web logger.
    static func defaultMealType(at date: Date = Date(), calendar: Calendar = .current) -> String {
        let hour = calendar.component(.hour, from: date)
        switch hour {
        case 5..<11: return "breakfast"
        case 11..<16: return "lunch"
        case 16..<22: return "dinner"
        default: return "snack"
        }
    }

    static func applyingMealType(_ mealType: String, to state: MealAssistantState) -> MealAssistantState {
        let normalized = mealType.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let allowed = ["breakfast", "lunch", "dinner", "snack"]
        guard allowed.contains(normalized) else { return state }
        var next = state
        next.mealType = normalized
        if next.pendingMeal?.status == "readyForReview" || next.pendingMeal?.status == "resolving" || next.pendingMeal?.status == "saving" || next.pendingMeal?.status == "failed" {
            next.pendingMeal?.mealType = normalized
        }
        return next
    }

    static func buildRequestState(
        assistantState: MealAssistantState,
        currentMealItems: [MealRequestItem],
        incomingUserMessage: String,
        fallbackMealType: String = "snack"
    ) -> MealAssistantState {
        var state = assistantState

        if state.saved && shouldPreserveSavedMealForRequest(incomingUserMessage) {
            if state.currentMealItems.isEmpty, let pendingItems = state.pendingMeal?.items {
                state.currentMealItems = pendingItems
            }
        } else if state.saved {
            state.currentMealItems = []
            state.saved = false
            state.currentMealText = nil
            if state.pendingMeal?.status == "saved" {
                state.pendingMeal = nil
            }
        } else {
            state.currentMealItems = currentMealItems
            if let pending = state.pendingMeal, pending.status == "readyForReview" || pending.status == "resolving" || pending.status == "saving" || pending.status == "failed" {
                state.pendingMeal?.items = currentMealItems
            }
        }

        if state.currentMealText == nil || state.currentMealText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true {
            state.currentMealText = incomingUserMessage
        }

        if state.mealType.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            state.mealType = fallbackMealType
        }

        state.previousUserMessage = incomingUserMessage
        state.activeMode = state.activeMode ?? "logging_mode"
        state.activeTopic = state.activeTopic ?? "meal"
        return state
    }

    static func markPendingMealSaved(state: MealAssistantState, items: [MealRequestItem]) -> MealAssistantState {
        var next = state
        next.currentMealItems = items
        next.draftId = nil
        next.draftVersion = nil
        next.saved = true
        if next.currentMealText == nil {
            next.currentMealText = items.map(\.food_name).joined(separator: ", ")
        }
        if next.pendingMeal != nil {
            next.pendingMeal?.status = "saved"
            next.pendingMeal?.items = items
            next.pendingMeal?.mealType = next.mealType
        }
        return next
    }

    static func pendingSaveMetadata(from state: MealAssistantState) -> (id: String?, version: Int?, key: String?) {
        guard let pendingMeal = state.pendingMeal else {
            return (nil, nil, nil)
        }
        return (pendingMeal.id, pendingMeal.version, pendingMeal.idempotencyKey ?? "\(pendingMeal.id):v\(pendingMeal.version)")
    }

    private static func shouldPreserveSavedMealForRequest(_ message: String) -> Bool {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return false }
        if normalized.contains("macro") || normalized.contains("calorie") || normalized.contains("protein") || normalized.contains("carb") || normalized.contains("fat") {
            return true
        }
        if normalized.contains("same") || normalized.contains("again") || normalized.contains("repeat") {
            return true
        }
        return false
    }

    static func shouldStartNewMealDraft(message: String, activeItems: [MealRequestItem]) -> Bool {
        guard !activeItems.isEmpty else { return false }

        // Local commands/corrections should keep the active draft.
        if detectLocalCommand(message, hasActiveMeal: true) != nil { return false }
        if quantityResolution(for: message, items: activeItems) != nil { return false }

        // Food typed during a review belongs to that review ("and a banana", "a coffee too"). Starting over
        // would drop unsaved food, so only a message that names another meal does it.
        return startsAnotherMeal(message) && !signalsChange(message) && !signalsAddition(message)
    }

    /// A model can answer "chicken bowl" with only the bowl while toast is still in review. Nothing the person
    /// entered may disappear unless they asked to change it, so the new food joins the meal instead.
    static func itemsKeepingActiveMeal(
        intent: String?,
        message: String,
        currentItems: [MealRequestItem],
        responseItems: [MealRequestItem]
    ) -> [MealRequestItem] {
        guard intent == "new_food_item", !currentItems.isEmpty, !responseItems.isEmpty,
              !startsAnotherMeal(message), !signalsChange(message) else { return responseItems }
        let known = Set(currentItems.map { significantTokens(in: $0.food_name) })
        let keepsSomething = responseItems.contains { known.contains(significantTokens(in: $0.food_name)) }
        return keepsSomething ? responseItems : currentItems + responseItems
    }

    // Same phrases as the server's startsAnotherMeal.
    private static func startsAnotherMeal(_ message: String) -> Bool {
        matches(#"\b(?:new meal|next meal|another meal|for (?:breakfast|lunch|dinner|a snack)|at (?:breakfast|lunch|dinner)|later|yesterday|tonight|this (?:morning|afternoon|evening))\b"#, message)
    }

    private static func signalsAddition(_ message: String) -> Bool {
        matches(#"^\s*(?:and|also|plus|with|add)\b|\b(?:add|too|as well|one more)\b"#, message)
    }

    private static func signalsChange(_ message: String) -> Bool {
        matches(#"^\s*(?:no|nah|not)\b|\b(?:actually|change|make|remove|delete|take out|drop|instead|swap|replace|switch|meant|wrong|it|that|it's|was|were)\b"#, message)
    }

    private static func matches(_ pattern: String, _ message: String) -> Bool {
        message.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func detectLocalCommand(_ message: String, hasActiveMeal: Bool) -> MealAssistantLocalCommand? {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return nil }

        if hasActiveMeal && ["discard", "discard that", "cancel", "clear", "clear meal", "clear everything", "reset", "reset meal", "start over", "start over please", "delete this meal", "delete meal", "delete that", "delete that nvm", "remove that", "remove that nvm", "nvm", "nevermind", "never mind"].contains(normalized) {
            return .discard
        }

        if hasActiveMeal && ["new meal", "another meal", "next meal"].contains(normalized) {
            return .startNewMeal
        }

        if hasActiveMeal && ["save", "save it", "save meal", "save the meal", "okay now save the meal", "ok now save the meal", "log it", "log this", "log meal", "log the meal"].contains(normalized) {
            return .save
        }

        if hasActiveMeal {
            let patterns = ["remove ", "delete ", "take out ", "drop "]
            for pattern in patterns where normalized.hasPrefix(pattern) {
                let target = String(normalized.dropFirst(pattern.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !target.isEmpty && target != "that" && target != "it" {
                    return .removeItem(target)
                }
            }
        }

        return nil
    }

    static func isRecentSavedMealUndoCommand(_ message: String) -> Bool {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return false }
        let commands = [
            "delete that",
            "delete that nvm",
            "delete it",
            "delete this",
            "delete last",
            "delete last meal",
            "remove that",
            "remove that nvm",
            "remove it",
            "remove last",
            "remove last meal",
            "undo that",
            "undo it",
            "undo last",
            "discard that",
            "clear that"
        ]
        return commands.contains(normalized)
    }

    static func saveSignature(for items: [MealRequestItem]) -> String {
        items
            .map { item in
                [
                    item.food_name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
                    item.unit.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
                    String(format: "%.3f", item.quantity),
                    String(format: "%.1f", item.calories),
                    String(format: "%.1f", item.protein),
                    String(format: "%.1f", item.carbs),
                    String(format: "%.1f", item.fat)
                ].joined(separator: ":")
            }
            .sorted()
            .joined(separator: "|")
    }

    static func quantityResolution(for message: String, items: [MealRequestItem]) -> MealAssistantQuantityResolution? {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return nil }
        let looksLikeQuantityEdit = normalized.contains("make") || normalized.contains("double") || normalized.contains("half") || normalized.contains("large") || normalized.contains("ounces") || normalized.contains("oz")
        guard looksLikeQuantityEdit else { return nil }

        let messageTokens = significantTokens(in: normalized)
        let namedMatches = items.filter { !messageTokens.isDisjoint(with: significantTokens(in: $0.food_name)) }
        if let match = namedMatches.first {
            return .target(foodName: match.food_name)
        }

        let pronounOnly = normalized.contains("that") || normalized.contains(" it ") || normalized.hasPrefix("it ") || normalized.hasSuffix(" it")
        if pronounOnly, let lastItem = items.last {
            return .target(foodName: lastItem.food_name)
        }

        return items.count == 1 ? items.first.map { .target(foodName: $0.food_name) } : .clarify
    }

    static func foodMatchWarning(for message: String, items: [MealRequestItem]) -> String? {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let itemNames = items.map { $0.food_name.lowercased() }

        if normalized.contains("banana"), itemNames.contains(where: { $0.contains("powder") || $0.contains("dehydrated") }) {
            return "That banana match looks off. Try choosing a plain banana result instead of powder or dehydrated banana."
        }

        if normalized.contains("sandwich"), normalized.contains("chips"), !itemNames.contains(where: { $0.contains("sandwich") }) {
            return "I only found the side item. Please retry so I can include the sandwich too."
        }

        return nil
    }

    static func shouldPreserveActiveMeal(currentItems: [MealRequestItem], responseItems: [MealRequestItem], responseSaved: Bool, incomingUserMessage: String) -> Bool {
        !currentItems.isEmpty && responseItems.isEmpty && !responseSaved && !looksLikeReplacementClarification(incomingUserMessage, currentItems: currentItems)
    }

    static func canAttemptSave(items: [MealRequestItem], isSaving: Bool) -> Bool {
        !isSaving && !items.isEmpty
    }

    /// Removes only the foods the person clearly named. Returns the items unchanged when the target is unclear,
    /// so the message goes to the assistant instead of deleting a food that merely shares a word.
    /// Help for someone who says they want to die or hurt themselves. Works without AI or a connection.
    /// Short copy of the self-harm patterns in lib/ai/messageSafety.ts, which also covers poisoning and eating disorders.
    static func crisisReply(to message: String) -> String? {
        let text = message.replacingOccurrences(of: "’", with: "'")
        let patterns = [
            #"\b(?:kill|killing|unalive) my ?self\b"#,
            #"\b(?:want to|wanna|going to|gonna|need to|ready to|trying to|thinking (?:of|about)) (?:just )?(?:die|dying|be dead|kms|end it all|end my life|ending it all|ending my life|not be alive|not exist)\b"#,
            #"\bwish i (?:was|were) dead\b|\bend(?:ing)? my (?:own )?life\b|\bsuicidal\b"#,
            #"\b(?:commit|committing|considering|attempted|thinking (?:of|about)) suicide\b"#,
            #"\bdo(?:n'?t| not) (?:want to|wanna) (?:live|be alive|be here|exist)(?: any ?more)?[\s.,!?]*$"#,
            #"\b(?:hurt|hurting|harm|harming|cutting) (?:my ?self)\b(?! (?:a |an |some |off |out ))"#,
        ]
        guard patterns.contains(where: { matches($0, text) }) else { return nil }
        return "I’m really sorry you’re hurting, and I’m glad you said it. Please talk to someone now. In the US you can call or text 988 at any hour, for free. Elsewhere, findahelpline.com lists numbers near you. If you’re in danger, call 911 or your local emergency number."
    }

    static func removingItems(matching target: String, from items: [MealRequestItem]) -> [MealRequestItem] {
        // "the pickles from my burger" changes the burger. It doesn't remove it.
        guard !matches(#"\b(?:from|off|on|in)\b"#, target) else { return items }
        if let index = indexOfOnlyItem(named: target, in: items) {
            return items.enumerated().filter { $0.offset != index }.map(\.element)
        }
        let parts = target.replacingOccurrences(of: " and ", with: ",").split(separator: ",").map(String.init)
        guard parts.count > 1 else { return items }
        let indexes = parts.map { indexOfOnlyItem(named: $0, in: items) }
        guard indexes.allSatisfy({ $0 != nil }) else { return items }
        let removed = Set(indexes.compactMap { $0 })
        return items.enumerated().filter { !removed.contains($0.offset) }.map(\.element)
    }

    private static func indexOfOnlyItem(named target: String, in items: [MealRequestItem]) -> Int? {
        let wanted = significantTokens(in: target).subtracting(["please", "my", "nvm"])
        guard !wanted.isEmpty else { return nil }
        let names = items.map { significantTokens(in: $0.food_name) }
        let exact = names.indices.filter { names[$0] == wanted }
        if !exact.isEmpty { return exact.count == 1 ? exact[0] : nil }
        // "mayo" is part of "turkey sandwich with mayo", not a name for it.
        let heads = items.map { item in
            significantTokens(in: item.food_name.lowercased().components(separatedBy: " with ")[0])
        }
        let named = names.indices.filter { wanted.isSubset(of: names[$0]) && !wanted.isDisjoint(with: heads[$0]) }
        guard named.count == 1 else { return nil }
        // "the chicken" is an ingredient of a chicken noodle soup. The soup goes only when "soup" is said.
        let dish = heads[named[0]].intersection(dishWords)
        return dish.isEmpty || !dish.isDisjoint(with: wanted) ? named[0] : nil
    }

    /// Same list as `dishNouns` in lib/ai/removeFood.ts.
    private static let dishWords: Set<String> = [
        "sandwich", "soup", "salad", "burrito", "bowl", "wrap", "pizza", "burger", "cheeseburger", "hamburger", "omelet",
        "omelette", "smoothie", "shake", "taco", "quesadilla", "casserole", "pie", "cake", "sub", "stew", "curry",
        "lasagna", "roll", "plate", "platter", "bagel", "toast", "latte", "coffee",
    ]

    private static func significantTokens(in text: String) -> Set<String> {
        let ignored: Set<String> = ["a", "an", "the", "of", "with", "and", "to", "that", "it"]
        let normalized = text.lowercased()
        let rawParts = normalized.split { character in
            !character.isLetter && !character.isNumber
        }
        let words = rawParts.map(String.init)
        let singularized = words.map { token in
            token.hasSuffix("s") && token.count > 3 ? String(token.dropLast()) : token
        }
        let filtered = singularized.filter { token in
            token.count > 1 && !ignored.contains(token)
        }
        return Set(filtered)
    }

    private static func looksLikeReplacementClarification(_ message: String, currentItems: [MealRequestItem]) -> Bool {
        let normalized = message.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let hasReplacementCue = normalized.hasPrefix("actually") ||
            normalized.hasPrefix("no ") ||
            normalized.hasPrefix("nah ") ||
            normalized.contains("meant") ||
            normalized.contains("instead") ||
            normalized.contains("change it") ||
            normalized.contains("change that") ||
            normalized.contains("make that")
        guard hasReplacementCue else { return false }

        let ignored: Set<String> = ["actually", "meant", "instead", "change", "make", "pack", "packet", "package", "please"]
        let foodCueTokens: Set<String> = ["skittle", "skittles", "snicker", "snickers", "quest", "bbq", "barbecue", "protein", "chip", "chips", "candy", "candies", "potato", "potatoes", "mms"]
        let messageTokens = significantTokens(in: normalized).subtracting(ignored)
        guard !messageTokens.isEmpty && !messageTokens.isDisjoint(with: foodCueTokens) else { return false }

        let currentTokens = currentItems.reduce(into: Set<String>()) { partialResult, item in
            partialResult.formUnion(significantTokens(in: item.food_name))
        }

        return !messageTokens.isSubset(of: currentTokens)
    }
}

struct PostMealRequest: Codable, Equatable {
    var draftId: String? = nil
    var meal_type: String
    var confidence_score: Double
    var raw_text: String?
    var source_reusable_meal_id: String? = nil
    var pending_meal_id: String? = nil
    var pending_meal_version: Int? = nil
    var idempotency_key: String? = nil
    var notes: String?
    var date: String?
    var items: [MealRequestItem]
}

struct PostMealResponse: Codable {
    let meal: MealResponse?
    let dashboard: DashboardResponse?
    let localOnly: Bool?
    let error: String?
    var existingMealId: String? = nil
}

struct MealResponse: Codable, Equatable, Identifiable {
    let id: String?
    let mealType: String?
    let rawText: String?
    let date: String?
    let createdAt: String?
    let confidenceScore: Double?
    let totalCalories: Double?
    let totalProtein: Double?
    let totalCarbs: Double?
    let totalFat: Double?
    let itemCount: Int?
    let trustedCount: Int?
    let estimatedCount: Int?
    let coverageSummary: String?
    let items: [MealRequestItem]?
    /// Food names only. Today sends these instead of full items.
    var foods: [String]? = nil
}

struct MealsListResponse: Codable {
    let meals: [MealResponse]
    let error: String?
    /// Present when older meals exist. Pass it back as `before` to load the next page.
    var nextCursor: String? = nil
}

struct MealHistoryPage: Equatable {
    let meals: [MealResponse]
    let nextCursor: String?
}

struct MealMutationResponse: Codable {
    let meal: MealResponse?
    let deleted: DeletedMealResponse?
    let dashboard: DashboardResponse?
    let error: String?
}

struct DeletedMealResponse: Codable, Equatable {
    let id: String
    let rawText: String?
    let date: String?
}

struct DashboardResponse: Codable {
    let calories: Double?
    let goalCalories: Double?
    let protein: Double?
    let carbs: Double?
    let fat: Double?
    let recentMeals: [MealResponse]?

    let totals: DashboardTotals?
    let macroGoals: MacroGoals?
    let mealCount: Int?
    let remainingCalories: Double?
    let dailySummary: DailySummary?
    let streaks: DashboardStreaks?

    var displayedCalories: Double { totals?.calories ?? calories ?? 0 }
    var displayedGoalCalories: Double { macroGoals?.calories ?? goalCalories ?? 1 }
    var displayedProtein: Double { totals?.protein ?? protein ?? 0 }
    var displayedProteinGoal: Double { macroGoals?.protein ?? max(protein ?? 0, 1) }
    var displayedCarbs: Double { totals?.carbs ?? carbs ?? 0 }
    var displayedCarbsGoal: Double { macroGoals?.carbs ?? max(carbs ?? 0, 1) }
    var displayedFat: Double { totals?.fat ?? fat ?? 0 }
    var displayedFatGoal: Double { macroGoals?.fat ?? max(fat ?? 0, 1) }

    static let empty = DashboardResponse(
        calories: 0,
        goalCalories: 2200,
        protein: 0,
        carbs: 0,
        fat: 0,
        recentMeals: [],
        totals: DashboardTotals(calories: 0, protein: 0, carbs: 0, fat: 0),
        macroGoals: MacroGoals(calories: 2200, protein: 160, carbs: 220, fat: 73),
        mealCount: 0,
        remainingCalories: 2200,
        dailySummary: DailySummary(
            title: "Ready when you are",
            description: "Guest mode is setting up. You can log your first meal whenever you are ready.",
            streaks: nil
        ),
        streaks: nil
    )
}

struct DashboardStreaks: Codable, Equatable {
    let currentStreakDays: Int
    let mealsLoggedThisWeek: Int
    let proteinGoalHitDaysThisWeek: Int
    let summary: String?
}

struct DashboardTotals: Codable {
    let calories: Double?
    let protein: Double?
    let carbs: Double?
    let fat: Double?
}

struct MacroGoals: Codable {
    let calories: Double?
    let protein: Double?
    let carbs: Double?
    let fat: Double?
}

struct DailySummary: Codable {
    let title: String?
    let description: String?
    let streaks: DashboardStreaks?
}

struct ReusableMealSummary: Codable, Equatable, Identifiable {
    let id: String
    let title: String
    let rawText: String?
    let mealType: String
    let lastUsedAt: String?
    let totalCalories: Double
    let totalProtein: Double?
    let itemCount: Int
    let trustedCount: Int?
    let confidenceScore: Double?
    let items: [MealRequestItem]?
}

struct ReusableMealsResponse: Codable, Equatable {
    let favoriteMeals: [ReusableMealSummary]
    let recentMeals: [ReusableMealSummary]
}

struct FoodSearchResult: Codable, Equatable, Identifiable {
    let id: String
    let name: String
    let brand: String?
    let restaurant: String?
    let sourceLabel: String
    let sourceType: String?
    let sourceName: String?
    let providerId: String?
    let servingQuantity: Double
    let servingUnit: String
    let calories: Double
    let protein: Double
    let carbs: Double
    let fat: Double
    let barcode: String?
    let mealType: String
    let confidenceScore: Double
    let estimated: Bool
    let needsReview: Bool
    let reason: String?
    let sourceReusableMealId: String?
    let items: [MealRequestItem]

    var reviewItems: [MealRequestItem] { items }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case brand
        case restaurant
        case sourceLabel
        case sourceType
        case sourceName
        case providerId
        case servingQuantity
        case servingUnit
        case calories
        case protein
        case carbs
        case fat
        case barcode
        case mealType
        case confidenceScore
        case estimated
        case needsReview
        case reason
        case sourceReusableMealId
        case items
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        brand = try container.decodeIfPresent(String.self, forKey: .brand)
        restaurant = try container.decodeIfPresent(String.self, forKey: .restaurant)
        sourceLabel = try container.decode(String.self, forKey: .sourceLabel)
        sourceType = try container.decodeIfPresent(String.self, forKey: .sourceType)
        sourceName = try container.decodeIfPresent(String.self, forKey: .sourceName)
        providerId = try container.decodeIfPresent(String.self, forKey: .providerId)
        servingQuantity = try container.decode(Double.self, forKey: .servingQuantity)
        servingUnit = try container.decode(String.self, forKey: .servingUnit)
        calories = try container.decode(Double.self, forKey: .calories)
        protein = try container.decode(Double.self, forKey: .protein)
        carbs = try container.decode(Double.self, forKey: .carbs)
        fat = try container.decode(Double.self, forKey: .fat)
        barcode = try container.decodeIfPresent(String.self, forKey: .barcode)
        mealType = try container.decode(String.self, forKey: .mealType)
        confidenceScore = try container.decode(Double.self, forKey: .confidenceScore)
        estimated = try container.decodeIfPresent(Bool.self, forKey: .estimated) ?? false
        needsReview = try container.decodeIfPresent(Bool.self, forKey: .needsReview) ?? false
        reason = try container.decodeIfPresent(String.self, forKey: .reason)
        sourceReusableMealId = try container.decodeIfPresent(String.self, forKey: .sourceReusableMealId)
        items = try container.decode([MealRequestItem].self, forKey: .items)
    }
}

struct FoodSearchResponse: Codable, Equatable {
    let query: String
    let normalizedQuery: String
    let results: [FoodSearchResult]
    let clarificationQuestion: String?
    let usedResolver: Bool
    let usedRanking: Bool
    let cache: FoodSearchCacheState?

    enum CodingKeys: String, CodingKey {
        case query
        case normalizedQuery
        case results
        case clarificationQuestion
        case usedResolver
        case usedRanking
        case cache
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        query = try container.decode(String.self, forKey: .query)
        normalizedQuery = try container.decodeIfPresent(String.self, forKey: .normalizedQuery) ?? query
        results = try container.decode([FoodSearchResult].self, forKey: .results)
        clarificationQuestion = try container.decodeIfPresent(String.self, forKey: .clarificationQuestion)
        usedResolver = try container.decodeIfPresent(Bool.self, forKey: .usedResolver) ?? false
        usedRanking = try container.decodeIfPresent(Bool.self, forKey: .usedRanking) ?? false
        cache = try container.decodeIfPresent(FoodSearchCacheState.self, forKey: .cache)
    }
}

struct FoodSearchCacheState: Codable, Equatable {
    let resolverHit: Bool
    let rankingHit: Bool
    let selectedResultHit: Bool
}

struct BarcodeLookupResponse: Codable, Equatable {
    let barcode: String?
    let found: Bool
    let result: FoodSearchResult?
    let error: String?
}

struct CustomFoodsResponse: Codable, Equatable {
    let customFoods: [FoodSearchResult]
}

struct CustomFoodRequest: Codable {
    let name: String
    let brand: String?
    let barcode: String?
    let servingQuantity: Double
    let servingUnit: String
    let calories: Double
    let protein: Double
    let carbs: Double
    let fat: Double
    let fiber: Double
    let sugar: Double
    let sodium: Double
}

struct CustomFoodMutationResponse: Codable, Equatable {
    let customFood: FoodSearchResult?
    let ok: Bool?
}

enum ManualQuickAddBuilder {
    static let sourceName = "Manual entry"

    static func build(name: String? = nil, calories: Double, protein: Double, carbs: Double, fat: Double, barcode: String?) -> MealRequestItem? {
        guard calories >= 0, protein >= 0, carbs >= 0, fat >= 0, calories + protein + carbs + fat > 0 else {
            return nil
        }
        let cleanedBarcode = barcode?.filter(\.isNumber)
        let barcodeNote = cleanedBarcode?.isEmpty == false ? "Manual barcode: \(cleanedBarcode ?? "")" : "Manual nutrition entry"

        return MealRequestItem(
            food_name: name?.nilIfBlank ?? "Manual Quick Add",
            quantity: 1,
            unit: "entry",
            calories: calories,
            protein: protein,
            carbs: carbs,
            fat: fat,
            fiber: 0,
            sugar: 0,
            sodium: 0,
            notes: barcodeNote,
            source_type: "AI_ESTIMATE",
            source_name: sourceName,
            confidence_label: "Estimated",
            is_trusted: false,
            catalog_food_id: nil
        )
    }
}

struct FavoriteMealRequest: Codable {
    let reusable_meal_id: String?
    let meal_type: String
    let confidence_score: Double
    let raw_text: String?
    let items: [MealRequestItem]
    var servings: Int? = nil
}

struct FavoriteMealMutationResponse: Codable, Equatable {
    let favoriteMeal: ReusableMealSummary?
}

struct AnalyticsResponse: Codable, Equatable {
    let analytics: NutritionAnalyticsSummary
    let weightTrend: WeightTrendSummary
    let weightEntries: [WeightEntry]?

    var weightHistory: WeightEntriesResponse? {
        weightEntries.map { WeightEntriesResponse(entries: $0, trend: weightTrend) }
    }
}

struct NutritionAnalyticsSummary: Codable, Equatable {
    let sevenDayAverageCalories: Double
    let sevenDayAverageProtein: Double
    let thirtyDayAverageCalories: Double
    let highestProteinDay: HighestProteinDay?
    let macroConsistencySummary: String
    let sevenDayLoggedDays: Int?
    let calorieGoalHitDays: Int?
    let proteinGoalHitDays: Int?
    let mostLoggedFoods: [LoggedFrequencyInsight]?
    let mostLoggedRestaurants: [LoggedFrequencyInsight]?
    let mostCommonMealType: LoggedFrequencyInsight?
    let weekendAverageCalories: Double?
    let weekdayAverageCalories: Double?
    let weeklySummary: String?
}

struct FoodIntelligenceRevalidationRequest: Codable {
    let origin: String
    let mealType: String
    let items: [MealRequestItem]
}

struct FoodIntelligenceReviewResponse: Codable, Equatable {
    let origin: String
    let mealType: String
    let items: [MealRequestItem]
    let confidenceScore: Double
    let needsReview: Bool
    let unresolvedItems: [String]
}

struct ReusableMealReviewResponse: Codable, Equatable {
    let review: FoodIntelligenceReviewResponse
    let saved: Bool
}

struct LoggedFrequencyInsight: Codable, Equatable, Identifiable {
    var id: String { name.lowercased() }
    let name: String
    let count: Int
}

struct HighestProteinDay: Codable, Equatable {
    let date: String
    let protein: Double
}

struct WeightEntry: Codable, Equatable, Identifiable {
    let id: String
    let date: String
    let weightLbs: Double
}

struct WeightTrendSummary: Codable, Equatable {
    let latestWeightLbs: Double?
    let changeLbs: Double
    let direction: String
}

struct WeightEntriesResponse: Codable, Equatable {
    let entries: [WeightEntry]
    let trend: WeightTrendSummary
}

struct CreateWeightEntryRequest: Codable {
    let weightLbs: Double
    let date: String?
}

enum ProteinPreference {
    case moderate
    case high
}

struct GoalTargets: Codable, Equatable {
    let dailyCalorieGoal: Int
    let proteinGoal: Int
    let carbsGoal: Int
    let fatGoal: Int
}

enum GoalSetupCalculator {
    /// Same minimums as lib/goal-safety.ts on the server, which has the final say.
    static func minimumCalories(age: Int?) -> Int { (age ?? 18) < 18 ? 1_600 : 1_200 }

    static func calculate(
        weightLbs: Double,
        goalWeightLbs: Double?,
        goal: String,
        activityLevel: String,
        ratePerWeekLbs: Double,
        proteinPreference: ProteinPreference,
        age: Int? = nil,
        heightCm: Double? = nil,
        sex: String? = nil
    ) -> GoalTargets {
        let activityMultiplier: Double
        switch activityLevel {
        case "LOW": activityMultiplier = 13
        case "HIGH": activityMultiplier = 17
        case "VERY_HIGH": activityMultiplier = 19
        default: activityMultiplier = 15
        }

        let weightKg = weightLbs * 0.45359237
        let boundedRate = min(max(ratePerWeekLbs, 0), weightLbs * 0.01)
        let activityFactor = ["LOW": 1.375, "MODERATE": 1.55, "HIGH": 1.725, "VERY_HIGH": 1.9][activityLevel] ?? 1.55
        let sexOffset: Double = sex == "MALE" ? 5 : (sex == "FEMALE" ? -161 : -78)
        let maintenance: Double
        if let age, age >= 18, let heightCm, heightCm > 0 {
            maintenance = (10 * weightKg + 6.25 * heightCm - 5 * Double(age) + sexOffset) * activityFactor
        } else {
            maintenance = weightLbs * activityMultiplier
        }
        // At or under BMI 18.5 there is no healthy weight left to lose.
        let isUnderweight = heightCm.map { $0 > 0 && weightKg / pow($0 / 100, 2) <= 18.5 } ?? false
        let deficitCap: Double = (age ?? 18) < 18 || isUnderweight ? 0 : 500
        let targetDelta = goalWeightLbs.map { $0 - weightLbs }
        let shouldAdjustForGoal = targetDelta == nil ||
            (goal == "LOSE_WEIGHT" && (targetDelta ?? 0) < -0.5) ||
            (goal == "GAIN_MUSCLE" && (targetDelta ?? 0) > 0.5)
        let adjustment: Double
        switch goal {
        case "LOSE_WEIGHT": adjustment = shouldAdjustForGoal ? -min(boundedRate * 500, deficitCap) : 0
        case "GAIN_MUSCLE": adjustment = shouldAdjustForGoal ? min(boundedRate * 325, 300) : 0
        default: adjustment = 0
        }

        let dailyCalories = max(minimumCalories(age: age), Int((maintenance + adjustment).rounded()))
        let proteinPerPound = proteinPreference == .high || goal != "MAINTAIN" ? 0.9 : 0.75
        let referenceWeight = min(weightLbs, max(0, goalWeightLbs ?? 0) > 0 ? (goalWeightLbs ?? weightLbs) : weightLbs)
        let fat = Int(((Double(dailyCalories) * 0.25) / 9).rounded())
        let protein = min(Int((referenceWeight * proteinPerPound).rounded()), Int(weightKg * 2.2), (dailyCalories - fat * 9) / 4)
        let carbs = max(0, Int(((Double(dailyCalories) - Double(protein * 4) - Double(fat * 9)) / 4).rounded()))

        return GoalTargets(dailyCalorieGoal: dailyCalories, proteinGoal: protein, carbsGoal: carbs, fatGoal: fat)
    }
}

struct NativeAppleAuthRequest: Encodable {
    let provider = "apple"
    let identityToken: String
    let authorizationCode: String?

    init(identityToken: String, authorizationCode: String?) {
        self.identityToken = identityToken
        self.authorizationCode = authorizationCode
    }
}

struct NativeAppleAuthResponse: Codable, Equatable {
    let ok: Bool?
    let code: String?
    let sessionIssued: Bool
    let account: NativeAppleAuthAccount?
    let session: NativeAppleAuthSession?
    let error: String?

    var hasBackendIssuedSession: Bool {
        ok == true &&
        sessionIssued &&
        account?.mode?.lowercased() == "account" &&
        session?.token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }
}

struct NativeAppleAuthAccount: Codable, Equatable {
    let mode: String?
    let userId: String?
    let provider: String?
    let canUpgradeGuest: Bool?
}

struct NativeAppleAuthSession: Codable, Equatable {
    let token: String
    let expiresAt: String?
    let tokenType: String?
}

struct NativeGuestBootstrapResponse: Codable, Equatable {
    let account: AccountSnapshot?
    let user: SessionUser?
    let session: NativeAppleAuthSession

    var sessionResponse: SessionResponse {
        SessionResponse(account: account, user: user)
    }
}

struct NativeLogoutResponse: Codable, Equatable {
    let ok: Bool?
    let mode: String?
    let code: String?
    let revoked: Bool?
    let message: String?
}

struct NativeLifecycleCounts: Codable, Equatable {
    let profile: Int?
    let meals: Int?
    let reusableMeals: Int?
    let dailyLogs: Int?
    let weightEntries: Int?

    var total: Int {
        (profile ?? 0) + (meals ?? 0) + (reusableMeals ?? 0) + (dailyLogs ?? 0) + (weightEntries ?? 0)
    }
}

struct NativeGuestMigrationResult: Codable, Equatable {
    let status: String?
    let accountUserId: String?
    let guestUserId: String?
    let migrated: NativeLifecycleCounts
    let skipped: NativeLifecycleCounts
}

struct NativeGuestMigrationResponse: Codable, Equatable {
    let ok: Bool?
    let code: String?
    let result: NativeGuestMigrationResult?
    let error: String?

    var successMessage: String {
        let moved = result?.migrated.total ?? 0
        let skipped = result?.skipped.total ?? 0
        if skipped > 0 {
            return "\(moved) items moved, \(skipped) skipped because matching account data already existed."
        }
        if moved == 0 {
            return "No guest data needed migration."
        }
        return "\(moved) items moved into your account."
    }
}

struct NativeAccountExportAccount: Codable, Equatable {
    let userId: String?
    let name: String?
    let email: String?
    let demo: Bool?
}

struct NativeAccountExportSession: Codable, Equatable {
    let id: String?
    let expiresAt: String?
    let revokedAt: String?
    let createdAt: String?
    let updatedAt: String?
}

struct NativeAccountExportResponse: Codable, Equatable {
    let ok: Bool?
    let code: String?
    let exportedAt: String?
    let account: NativeAccountExportAccount?
    let profile: ProfileData?
    let meals: [MealResponse]?
    let nativeSessions: [NativeAccountExportSession]?
    let error: String?

    var successMessage: String {
        "Export ready. \(meals?.count ?? 0) meals included."
    }
}

struct NativeAccountDeleteCounts: Codable, Equatable {
    let profile: Int?
    let meals: Int?
    let reusableMeals: Int?
    let dailyLogs: Int?
    let weightEntries: Int?
    let authProviders: Int?

    var totalAccountDataRows: Int {
        let profileCount = profile ?? 0
        let mealCount = meals ?? 0
        let reusableMealCount = reusableMeals ?? 0
        let dailyLogCount = dailyLogs ?? 0
        let weightEntryCount = weightEntries ?? 0
        let authProviderCount = authProviders ?? 0

        return profileCount + mealCount + reusableMealCount + dailyLogCount + weightEntryCount + authProviderCount
    }
}

struct NativeAccountDeleteResponse: Codable, Equatable {
    let ok: Bool?
    let code: String?
    let deleted: NativeAccountDeleteCounts?
    let revokedSessions: Int?
    let error: String?

    var successMessage: String {
        "Account data deleted. \(revokedSessions ?? 0) sessions revoked."
    }
}

enum BackendError: LocalizedError, Equatable {
    case badURL
    case noData
    case offline
    case unauthorized
    case forbidden
    case malformedResponse
    case server(String)
    case unsupported(String)

    var errorDescription: String? {
        switch self {
        case .badURL: return "MacroMesh couldn’t reach its server. Try again in a moment."
        case .noData: return "MacroMesh didn’t get a response. Try again in a moment."
        case .offline: return "You appear to be offline. Check your connection and try again."
        case .unauthorized: return "Your session has expired. Sign in again from Profile, or keep going as a guest."
        case .forbidden: return "That data belongs to a different session. Refresh and try again."
        case .malformedResponse: return "Something went wrong on our side. Try again in a moment."
        case .server(let message): return message
        case .unsupported(let message): return message
        }
    }
}

// Shares only unfinished reads. Completion and invalidation both allow a fresh request.
final class PendingRead<Value> {
    private final class Entry {
        var callbacks: [(Value) -> Void] = []
    }
    private let lock = NSLock()
    private var entries: [String: Entry] = [:]

    func invalidate() {
        lock.lock()
        entries.removeAll()
        lock.unlock()
    }

    func run(key: String, start: (@escaping (Value) -> Void) -> Void, completion: @escaping (Value) -> Void) {
        lock.lock()
        if let entry = entries[key] {
            entry.callbacks.append(completion)
            lock.unlock()
            return
        }
        let entry = Entry()
        entry.callbacks.append(completion)
        entries[key] = entry
        lock.unlock()

        start { value in
            self.lock.lock()
            if self.entries[key] === entry { self.entries.removeValue(forKey: key) }
            let callbacks = entry.callbacks
            entry.callbacks.removeAll()
            self.lock.unlock()
            callbacks.forEach { $0(value) }
        }
    }
}

class BackendService {
    private static let profileReads = PendingRead<Result<ProfileData, Error>>()
    private static let dashboardReads = PendingRead<Result<DashboardResponse, Error>>()
    private static let growthReads = PendingRead<(AnalyticsResponse?, Result<WeightEntriesResponse, Error>)>()

    private static func invalidateReads() {
        profileReads.invalidate()
        dashboardReads.invalidate()
        growthReads.invalidate()
    }

    private static func readKey(_ request: URLRequest) -> String {
        let cookies = request.url.flatMap { HTTPCookieStorage.shared.cookies(for: $0) } ?? []
        let cookieHeader = HTTPCookie.requestHeaderFields(with: cookies)["Cookie"] ?? ""
        let headers = (request.allHTTPHeaderFields ?? [:]).sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value)" }.joined(separator: "\n")
        // Include credentials, timezone, cookies and local day without retaining a completed response.
        let day = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970
        return "\(request.url?.absoluteString ?? "")\n\(headers)\n\(cookieHeader)\n\(day)"
    }

    static var baseURL: URL { AppConfig.current.backendBaseURL }
    static var nativeSessionTokenProvider: () -> String? = {
        KeychainAuthStorage().readBackendSessionToken()
    }

    @discardableResult
    private static func perform<T: Decodable>(
        _ urlRequest: URLRequest,
        recover: ((Int, Data) -> T?)? = nil,
        observeFailure: ((Int?, Error?) -> Void)? = nil,
        completion: @escaping (Result<T, Error>) -> Void
    ) -> Task<Void, Never> {
        let isWrite = (urlRequest.httpMethod ?? "GET") != "GET"
        if isWrite { invalidateReads() }
        let deliver: (Result<T, Error>) -> Void = { result in
            if isWrite { invalidateReads() }
            completion(result)
        }
        return Task {
            defer { if isWrite { invalidateReads() } }
            let path = urlRequest.url?.path ?? ""
            for attempt in 0...1 {
                if Task.isCancelled { return }
                do {
                    let (data, response) = try await URLSession.shared.data(for: urlRequest)
                    if Task.isCancelled { return }
                    guard let http = response as? HTTPURLResponse else {
                        observeFailure?(nil, nil)
                        deliver(.failure(BackendError.malformedResponse))
                        return
                    }
                    if !(200...299).contains(http.statusCode) {
                        if let recovered = recover?(http.statusCode, data) {
                            deliver(.success(recovered))
                            return
                        }
                        if attempt == 0, BackendRetryPolicy.shouldRetry(method: urlRequest.httpMethod, status: http.statusCode) {
                            try await Task.sleep(for: .milliseconds(Int.random(in: 150...350)))
                            continue
                        }
                        if http.statusCode >= 500 { AppErrorReporter.shared.backendFailure(path: path, status: http.statusCode) }
                        observeFailure?(http.statusCode, nil)
                        deliver(.failure(mapHTTPError(statusCode: http.statusCode, data: data)))
                        return
                    }
                    guard !data.isEmpty else {
                        observeFailure?(nil, nil)
                        deliver(.failure(BackendError.noData))
                        return
                    }
                    do { deliver(.success(try JSONDecoder().decode(T.self, from: data))) }
                    catch {
                        observeFailure?(nil, nil)
                        deliver(.failure(BackendError.malformedResponse))
                    }
                    return
                } catch {
                    if Task.isCancelled { return }
                    if attempt == 0, BackendRetryPolicy.shouldRetry(method: urlRequest.httpMethod, error: error) {
                        try? await Task.sleep(for: .milliseconds(Int.random(in: 150...350)))
                        continue
                    }
                    AppErrorReporter.shared.backendFailure(path: path, status: 0)
                    observeFailure?(nil, error)
                    deliver(.failure(mapTransportError(error)))
                    return
                }
            }
        }
    }

    static func mapHTTPError(statusCode: Int, data: Data?) -> BackendError {
        if statusCode == 401 { return .unauthorized }
        if statusCode == 403 { return .forbidden }
        if let data,
           let apiError = try? JSONDecoder().decode(APIErrorResponse.self, from: data),
           let message = apiError.error,
           !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return .server(message)
        }
        return .server("Request failed with status \(statusCode).")
    }

    static func mapTransportError(_ error: Error) -> BackendError {
        let nsError = error as NSError
        let offlineCodes = [
            NSURLErrorNotConnectedToInternet,
            NSURLErrorNetworkConnectionLost,
            NSURLErrorCannotFindHost,
            NSURLErrorCannotConnectToHost,
            NSURLErrorTimedOut,
            NSURLErrorInternationalRoamingOff,
            NSURLErrorDataNotAllowed
        ]
        if nsError.domain == NSURLErrorDomain && offlineCodes.contains(nsError.code) {
            return .offline
        }
        return .server(error.localizedDescription)
    }

    static func applyNativeSessionAuthorization(to request: inout URLRequest, token: String?) {
        guard let token = token?.trimmingCharacters(in: .whitespacesAndNewlines),
              !token.isEmpty else {
            return
        }
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }

    private static func request(path: String, method: String = "GET", queryItems: [URLQueryItem] = [], includeNativeSession: Bool = true) -> URLRequest? {
        guard var components = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false) else { return nil }
        if !queryItems.isEmpty { components.queryItems = queryItems }
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 20
        let consent = UserDefaults.standard.string(forKey: AIMealLoggingConsent.storageKey)
        request.setValue(consent == AIMealLoggingConsent.granted.rawValue ? "granted" : "denied", forHTTPHeaderField: "X-MacroMesh-AI-Consent")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("ios", forHTTPHeaderField: "X-Calorie-Compass-Client")
        // Lets the server file meals under the user's own calendar day instead of the UTC day.
        request.setValue(TimeZone.current.identifier, forHTTPHeaderField: "X-Calorie-Compass-Timezone")
        if includeNativeSession {
            applyNativeSessionAuthorization(to: &request, token: nativeSessionTokenProvider())
        }
        return request
    }

    static func makeNativeAccountLifecycleRequest(path: String, method: String, token: String?) -> URLRequest? {
        guard let token = token?.trimmingCharacters(in: .whitespacesAndNewlines),
              !token.isEmpty,
              var urlRequest = request(path: path, method: method, includeNativeSession: false) else {
            return nil
        }
        applyNativeSessionAuthorization(to: &urlRequest, token: token)
        return urlRequest
    }

    static func fetchSession(completion: @escaping (Result<SessionResponse, Error>) -> Void) {
        guard let urlRequest = request(path: "api/session", method: "GET") else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest, completion: completion)
    }

    static func createGuestSession(completion: @escaping (Result<NativeGuestBootstrapResponse, Error>) -> Void) {
        guard let urlRequest = request(path: "api/session/guest", method: "POST", includeNativeSession: false) else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest, completion: completion)
    }

    static func signInWithApple(identityToken: String, authorizationCode: String?, completion: @escaping (Result<NativeAppleAuthResponse, Error>) -> Void) {
        guard var urlRequest = request(path: "api/auth/apple/native", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        let body = NativeAppleAuthRequest(identityToken: identityToken, authorizationCode: authorizationCode)
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return }
        perform(urlRequest, completion: completion)
    }

    static func logoutNativeSession(token: String?, completion: @escaping (Result<NativeLogoutResponse, Error>) -> Void) {
        guard var urlRequest = request(path: "api/auth/logout", method: "POST", includeNativeSession: false) else { completion(.failure(BackendError.badURL)); return }
        applyNativeSessionAuthorization(to: &urlRequest, token: token)
        perform(urlRequest, completion: completion)
    }

    static func migrateGuestData(completion: @escaping (Result<NativeGuestMigrationResponse, Error>) -> Void) {
        guard let urlRequest = makeNativeAccountLifecycleRequest(path: "api/auth/guest/migrate", method: "POST", token: nativeSessionTokenProvider()) else {
            completion(.failure(BackendError.unauthorized))
            return
        }
        perform(urlRequest, completion: completion)
    }

    static func exportNativeAccountData(completion: @escaping (Result<NativeAccountExportResponse, Error>) -> Void) {
        guard let urlRequest = makeNativeAccountLifecycleRequest(path: "api/account/native/export", method: "GET", token: nativeSessionTokenProvider()) else {
            completion(.failure(BackendError.unauthorized))
            return
        }
        perform(urlRequest, completion: completion)
    }

    static func downloadNativeAccountExport(completion: @escaping (Result<AccountExportFile, Error>) -> Void) {
        let token = nativeSessionTokenProvider()
        guard var request = makeNativeAccountLifecycleRequest(path: "api/account/native/export", method: "GET", token: token) else {
            completion(.failure(BackendError.unauthorized))
            return
        }
        request.cachePolicy = .reloadIgnoringLocalCacheData

        Task {
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                guard let http = response as? HTTPURLResponse else {
                    completion(.failure(BackendError.malformedResponse))
                    return
                }
                guard (200...299).contains(http.statusCode) else {
                    let error = http.statusCode == 429
                        ? BackendError.server("Wait a minute and try again.")
                        : mapHTTPError(statusCode: http.statusCode, data: data)
                    completion(.failure(error))
                    return
                }
                guard nativeSessionTokenProvider() == token else {
                    completion(.failure(BackendError.unauthorized))
                    return
                }
                guard !data.isEmpty else {
                    completion(.failure(BackendError.noData))
                    return
                }
                completion(.success(AccountExportFile(
                    data: data,
                    contentDisposition: http.value(forHTTPHeaderField: "Content-Disposition")
                )))
            } catch {
                completion(.failure(mapTransportError(error)))
            }
        }
    }

    static func deleteGuestData(completion: @escaping (Result<NativeAccountDeleteResponse, Error>) -> Void) {
        guard let urlRequest = makeNativeAccountLifecycleRequest(path: "api/account/guest", method: "DELETE", token: nativeSessionTokenProvider()) else {
            completion(.failure(BackendError.unauthorized))
            return
        }
        perform(urlRequest, completion: completion)
    }

    static func deleteNativeAccount(completion: @escaping (Result<NativeAccountDeleteResponse, Error>) -> Void) {
        guard let urlRequest = makeNativeAccountLifecycleRequest(path: "api/account/native/delete", method: "DELETE", token: nativeSessionTokenProvider()) else {
            completion(.failure(BackendError.unauthorized))
            return
        }
        perform(urlRequest, completion: completion)
    }

    private static var chatWokenAt = Date.distantPast

    /// Starts the chat's server while the person is still typing, so the first reply doesn't wait for it.
    /// Sends no meal text, and the answer doesn't matter: the first message works the same without it.
    @MainActor
    static func wakeChat() {
        // The server stays awake for a while, and Log appears again on every tab switch.
        guard Date().timeIntervalSince(chatWokenAt) > 240, let urlRequest = request(path: "api/meal-assistant") else { return }
        chatWokenAt = Date()
        URLSession.shared.dataTask(with: urlRequest).resume()
    }

    static func discardDraft(_ id: String) {
        guard let urlRequest = request(path: "api/meal-assistant", method: "DELETE",
                                       queryItems: [URLQueryItem(name: "draftId", value: id)]) else { return }
        perform(urlRequest) { (_: Result<[String: Bool], Error>) in }
    }

    static func sendMealAssistant(
        request body: MealAssistantRequest,
        consent: AIMealLoggingConsent,
        requestID: UUID = UUID(),
        completion: @escaping (Result<MealAssistantResponse, Error>) -> Void
    ) {
        guard var urlRequest = request(path: "api/meal-assistant", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        urlRequest.setValue(requestID.uuidString, forHTTPHeaderField: "X-Request-ID")
        urlRequest.setValue(consent.canSend ? "granted" : "denied", forHTTPHeaderField: "X-MacroMesh-AI-Consent")
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return }
        perform(urlRequest, completion: completion)
    }

    /// Restaurant mode. Sends one downsized menu photo; only called after AI consent is granted.
    @discardableResult
    static func scanMenu(
        request body: MenuScanRequest,
        consent: AIMealLoggingConsent,
        completion: @escaping (Result<MenuScanResponse, Error>) -> Void
    ) -> Task<Void, Never>? {
        guard consent.canSend else {
            completion(.failure(BackendError.unsupported("Turn on AI meal logging in Profile to scan menus.")))
            return nil
        }
        guard var urlRequest = request(path: "api/menu-scan", method: "POST") else { completion(.failure(BackendError.badURL)); return nil }
        urlRequest.setValue("granted", forHTTPHeaderField: "X-MacroMesh-AI-Consent")
        // Reading a full menu photo takes longer than a text meal.
        urlRequest.timeoutInterval = 45
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return nil }
        return perform(urlRequest, completion: completion)
    }

    static func saveConfirmedMeal(request body: PostMealRequest, onFailure: ((String) -> Void)? = nil, completion: @escaping (Result<PostMealResponse, Error>) -> Void) {
        guard var urlRequest = request(path: "api/meals", method: "POST") else {
            onFailure?("server")
            completion(.failure(BackendError.badURL))
            return
        }
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch {
            onFailure?("validation")
            completion(.failure(error))
            return
        }
        perform(urlRequest, recover: { status, data in
            recoveredMealSave(status: status, data: data, idempotencyKey: body.idempotency_key)
        }, observeFailure: { status, error in
            if (error as? URLError)?.code == .timedOut { onFailure?("timeout") }
            else if let error, mapTransportError(error) == .offline { onFailure?("offline") }
            else if let status, [400, 409, 422].contains(status) { onFailure?("validation") }
            else { onFailure?("server") }
        }, completion: completion)
    }

    static func recoveredMealSave(status: Int, data: Data, idempotencyKey: String?) -> PostMealResponse? {
        guard status == 409, let idempotencyKey, !idempotencyKey.isEmpty,
              let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data),
              error.duplicate == true, let id = error.mealId, !id.isEmpty else { return nil }
        return PostMealResponse(meal: nil, dashboard: nil, localOnly: false, error: nil, existingMealId: id)
    }

    static func fetchReusableMeals(completion: @escaping (Result<ReusableMealsResponse, Error>) -> Void) {
        guard let urlRequest = request(path: "api/reusable-meals", method: "GET") else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest, completion: completion)
    }

    @discardableResult
    static func searchFoods(query: String, completion: @escaping (Result<FoodSearchResponse, Error>) -> Void) -> Task<Void, Never>? {
        guard let urlRequest = request(path: "api/food-search", method: "GET", queryItems: [URLQueryItem(name: "q", value: query)]) else { completion(.failure(BackendError.badURL)); return nil }
        return perform(urlRequest, completion: completion)
    }

    static func lookupBarcode(_ barcode: String, completion: @escaping (Result<BarcodeLookupResponse, Error>) -> Void) {
        guard let urlRequest = request(path: "api/barcode-lookup", method: "GET", queryItems: [URLQueryItem(name: "barcode", value: barcode)]) else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest, completion: completion)
    }

    static func createCustomFood(request body: CustomFoodRequest, completion: @escaping (Result<FoodSearchResult, Error>) -> Void) {
        guard var urlRequest = request(path: "api/custom-foods", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        do {
            urlRequest.httpBody = try JSONEncoder().encode(body)
        } catch {
            completion(.failure(error))
            return
        }
        perform(urlRequest) { (result: Result<CustomFoodMutationResponse, Error>) in
            switch result {
            case .success(let response):
                if let customFood = response.customFood {
                    completion(.success(customFood))
                } else {
                    completion(.failure(BackendError.malformedResponse))
                }
            case .failure(let error):
                completion(.failure(error))
            }
        }
    }

    static func saveFavoriteMeal(request body: FavoriteMealRequest, completion: @escaping (Result<FavoriteMealMutationResponse, Error>) -> Void) {
        guard var urlRequest = request(path: "api/reusable-meals", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return }
        perform(urlRequest, completion: completion)
    }

    static func repeatReusableMeal(id: String, completion: @escaping (Result<ReusableMealReviewResponse, Error>) -> Void) {
        guard var urlRequest = request(path: "api/reusable-meals/\(id)/repeat", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        urlRequest.httpBody = Data()
        perform(urlRequest, completion: completion)
    }

    static func revalidateFoods(
        origin: String,
        mealType: String,
        items: [MealRequestItem],
        completion: @escaping (Result<FoodIntelligenceReviewResponse, Error>) -> Void
    ) {
        guard var urlRequest = request(path: "api/food-intelligence/revalidate", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        do {
            urlRequest.httpBody = try JSONEncoder().encode(FoodIntelligenceRevalidationRequest(
                origin: origin,
                mealType: mealType,
                items: items
            ))
        } catch {
            completion(.failure(error))
            return
        }
        perform(urlRequest, completion: completion)
    }

    /// Today lists its meals without their foods. Finds the full saved meal among the newest ones, or nil if it is gone.
    static func fetchSavedMeal(id: String, completion: @escaping (Result<MealResponse?, Error>) -> Void) {
        fetchMealHistoryPage { result in
            completion(result.map { page in page.meals.first { $0.id == id } })
        }
    }

    static func fetchMeals(completion: @escaping (Result<[MealResponse], Error>) -> Void) {
        guard let urlRequest = request(path: "api/meals", method: "GET") else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest) { (result: Result<MealsListResponse, Error>) in
            switch result {
            case .success(let response): completion(.success(response.meals))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    /// Loads one page of History, newest first. Pass the previous page's `nextCursor` to load older meals.
    static func fetchMealHistoryPage(before cursor: String? = nil, limit: Int = 50, completion: @escaping (Result<MealHistoryPage, Error>) -> Void) {
        var query = [URLQueryItem(name: "limit", value: String(limit))]
        if let cursor, !cursor.isEmpty { query.append(URLQueryItem(name: "before", value: cursor)) }
        guard let urlRequest = request(path: "api/meals", method: "GET", queryItems: query) else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest) { (result: Result<MealsListResponse, Error>) in
            switch result {
            case .success(let response): completion(.success(MealHistoryPage(meals: response.meals, nextCursor: response.nextCursor)))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    static func updateMeal(id: String, request body: PostMealRequest, completion: @escaping (Result<MealMutationResponse, Error>) -> Void) {
        guard !id.hasPrefix("local-") else { completion(.failure(BackendError.unsupported("Local-only meals cannot be edited until the backend saves them."))); return }
        guard var urlRequest = request(path: "api/meals/\(id)", method: "PATCH") else { completion(.failure(BackendError.badURL)); return }
        do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return }
        perform(urlRequest, completion: completion)
    }

    static func deleteMeal(id: String, completion: @escaping (Result<MealMutationResponse, Error>) -> Void) {
        guard !id.hasPrefix("local-") else { completion(.failure(BackendError.unsupported("Local-only meals cannot be deleted until the backend saves them."))); return }
        guard let urlRequest = request(path: "api/meals/\(id)", method: "DELETE") else { completion(.failure(BackendError.badURL)); return }
        perform(urlRequest, recover: recoveredMealDelete, completion: completion)
    }

    /// The meal is already gone, for example because the answer to an earlier delete got lost. That is what was asked for.
    static func recoveredMealDelete(status: Int, data: Data) -> MealMutationResponse? {
        guard status == 404, let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data),
              error.code == "MEAL_NOT_FOUND" else { return nil }
        return MealMutationResponse(meal: nil, deleted: nil, dashboard: nil, error: nil)
    }

    static func fetchDashboard(completion: @escaping (Result<DashboardResponse, Error>) -> Void) {
        guard let urlRequest = request(path: "api/dashboard", method: "GET") else { completion(.failure(BackendError.badURL)); return }
        dashboardReads.run(key: readKey(urlRequest), start: { done in
            perform(urlRequest, completion: done)
        }, completion: completion)
    }

    static func fetchGrowthData(completion: @escaping (AnalyticsResponse?, Result<WeightEntriesResponse, Error>) -> Void) {
        let query = [URLQueryItem(name: "includeWeights", value: "1")]
        guard let analyticsRequest = request(path: "api/analytics", queryItems: query),
              let fallback = request(path: "api/weight-entries") else {
            completion(nil, .failure(BackendError.badURL))
            return
        }
        growthReads.run(key: readKey(analyticsRequest), start: { done in
            perform(analyticsRequest) { (result: Result<AnalyticsResponse, Error>) in
                let analytics = try? result.get()
                if let history = analytics?.weightHistory {
                    done((analytics, .success(history)))
                    return
                }
                // Older servers and degraded analytics responses omit weight history.
                perform(fallback) { (weights: Result<WeightEntriesResponse, Error>) in
                    done((analytics, weights))
                }
            }
        }, completion: { completion($0.0, $0.1) })
    }

    static func createWeightEntry(weightLbs: Double, date: String? = nil, completion: @escaping (Result<WeightEntry, Error>) -> Void) {
        guard var urlRequest = request(path: "api/weight-entries", method: "POST") else { completion(.failure(BackendError.badURL)); return }
        do {
            urlRequest.httpBody = try JSONEncoder().encode(CreateWeightEntryRequest(weightLbs: weightLbs, date: date))
        } catch {
            completion(.failure(error))
            return
        }
        perform(urlRequest) { (result: Result<CreateWeightEntryResponse, Error>) in
            switch result {
            case .success(let response): completion(.success(response.entry))
            case .failure(let error): completion(.failure(error))
            }
        }
    }

    static func fetchProfile(completion: @escaping (Result<ProfileData, Error>) -> Void) {
        guard let urlRequest = request(path: "api/profile", method: "GET") else { completion(.failure(BackendError.badURL)); return }
        profileReads.run(key: readKey(urlRequest), start: { done in
            perform(urlRequest, completion: done)
        }, completion: completion)
    }

    static func sendUsageEvents(_ payload: UsageEventBatch) async -> Bool {
        guard var request = request(path: "api/events", method: "POST", includeNativeSession: false) else { return false }
        request.httpShouldHandleCookies = false
        request.setValue(nil, forHTTPHeaderField: "X-MacroMesh-AI-Consent")
        request.setValue(nil, forHTTPHeaderField: "X-Calorie-Compass-Timezone")
        request.timeoutInterval = 8
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        do {
            request.httpBody = try encoder.encode(payload)
            let (_, response) = try await URLSession.shared.data(for: request)
            return (response as? HTTPURLResponse)?.statusCode == 202
        } catch {
            return false
        }
    }

    /// Send once with the native session. The server selects only the reported food.
    static func sendFoodReport(mealID: String, item: MealRequestItem, reason: FoodReportReason, note: String) async -> Bool {
        guard var request = request(path: "api/food-reports", method: "POST") else { return false }
        request.timeoutInterval = 8
        request.httpBody = try? JSONEncoder().encode([
            "mealId": mealID, "food": item.food_name, "reason": reason.rawValue, "platform": "ios",
            "note": String(note.prefix(200))
        ])
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 202 else { return false }
        return (try? JSONDecoder().decode([String: Bool].self, from: data))?["accepted"] == true
    }

    static func saveProfile(_ profile: ProfileData, completion: @escaping (Result<ProfileData, Error>) -> Void) {
        guard var urlRequest = request(path: "api/profile", method: "PATCH") else { completion(.failure(BackendError.badURL)); return }
        do { urlRequest.httpBody = try JSONEncoder().encode(profile) } catch { completion(.failure(error)); return }
        perform(urlRequest, completion: completion)
    }

    /// Shared JSON call for feature files (adaptive targets, Apple Health sync) so they reuse auth, retries and errors.
    static func sendJSON<Body: Encodable, Response: Decodable>(
        path: String,
        method: String,
        body: Body?,
        completion: @escaping (Result<Response, Error>) -> Void
    ) {
        guard var urlRequest = request(path: path, method: method) else { completion(.failure(BackendError.badURL)); return }
        if let body {
            do { urlRequest.httpBody = try JSONEncoder().encode(body) } catch { completion(.failure(error)); return }
        }
        perform(urlRequest, completion: completion)
    }
}

private struct CreateWeightEntryResponse: Codable {
    let entry: WeightEntry
}

private struct APIErrorResponse: Codable {
    let error: String?
    let duplicate: Bool?
    let mealId: String?
    let code: String?
}
