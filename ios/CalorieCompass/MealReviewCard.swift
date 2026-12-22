// MealReviewCard.swift
// MacroMesh native iOS
//
// Phase 2B: Review-before-save card for meal confirmation, editing, removal
//
import SwiftUI

struct MealItem: Identifiable, Codable, Equatable {
    var id = UUID()
    var name: String
    var quantity: Double
    var unit: String
    var calories: Double
    var protein: Double
    var carbs: Double
    var fat: Double
    var fiber: Double = 0
    var sugar: Double = 0
    var sodium: Double = 0
    var confidence: String?
    var source: String?
    var notes: String?
    var sourceType: String?
    var isTrusted: Bool?
    var catalogFoodID: String?
    var matchType: String?
    var matchedQuery: String?
    var originalUserText: String?
    var providerUsed: String?
    var usedAiFallback: Bool?
    var userQuantity: Double?
    var userUnit: String?
    var userTextSpan: String?
    var normalizedGrams: Double?
    var normalizedOunces: Double?
    var sourceID: String?
    var providerCandidateID: String?
    var confidenceScore: Double?
    var requestedModifiers: [String] = []
    var modifierResolution: String?
    var reviewStatus: String?
    var nutritionBasis: MealNutritionBasis?

    init(from item: MealRequestItem) {
        name = item.food_name
        quantity = item.quantity
        unit = ServingUnitFormatter.clean(item.unit)
        calories = item.calories
        protein = item.protein
        carbs = item.carbs
        fat = item.fat
        fiber = item.fiber
        sugar = item.sugar
        sodium = item.sodium
        confidence = item.confidence_label
        source = item.source_name
        notes = item.notes
        sourceType = item.source_type
        isTrusted = item.is_trusted
        catalogFoodID = item.catalog_food_id
        matchType = item.match_type
        matchedQuery = item.matched_query
        originalUserText = item.original_user_text
        providerUsed = item.provider_used
        usedAiFallback = item.used_ai_fallback
        userQuantity = item.userQuantity
        userUnit = item.userUnit
        userTextSpan = item.userTextSpan
        normalizedGrams = item.normalizedGrams
        normalizedOunces = item.normalizedOunces
        sourceID = item.sourceId
        providerCandidateID = item.providerCandidateId
        confidenceScore = item.confidence
        requestedModifiers = item.requested_modifiers ?? []
        modifierResolution = item.modifier_resolution
        reviewStatus = item.review_status
        nutritionBasis = item.nutrition_basis
    }

    mutating func applyServing(quantity nextQuantity: Double, unit nextUnit: String? = nil) {
        let safeQuantity = max(0.01, nextQuantity)
        let currentQuantity = max(0.01, quantity)
        let currentUnit = ServingUnitFormatter.clean(unit)
        let requestedUnit = ServingUnitFormatter.clean(nextUnit ?? unit)

        if let basis = nutritionBasis,
           let scaleFactor = Self.scaleFactor(
               quantity: safeQuantity,
               unit: requestedUnit,
               currentQuantity: currentQuantity,
               currentUnit: currentUnit,
               basis: basis
           ) {
            quantity = rounded(safeQuantity)
            unit = requestedUnit
            calories = rounded(basis.base_nutrition.calories * scaleFactor)
            protein = rounded(basis.base_nutrition.protein * scaleFactor)
            carbs = rounded(basis.base_nutrition.carbs * scaleFactor)
            fat = rounded(basis.base_nutrition.fat * scaleFactor)
            fiber = rounded(basis.base_nutrition.fiber * scaleFactor)
            sugar = rounded(basis.base_nutrition.sugar * scaleFactor)
            sodium = rounded(basis.base_nutrition.sodium * scaleFactor)
            nutritionBasis?.scale_factor = scaleFactor
            userQuantity = safeQuantity
            userUnit = requestedUnit
            return
        }

        // Never relabel a serving when the conversion cannot be proven.
        guard requestedUnit == currentUnit else { return }
        let factor = safeQuantity / currentQuantity
        quantity = rounded(safeQuantity)
        unit = requestedUnit
        calories = rounded(calories * factor)
        protein = rounded(protein * factor)
        carbs = rounded(carbs * factor)
        fat = rounded(fat * factor)
        fiber = rounded(fiber * factor)
        sugar = rounded(sugar * factor)
        sodium = rounded(sodium * factor)
    }

    /// One tap on + or −. Weights move in tens so 150 g to 200 g is five taps, not a hundred.
    var servingStep: Double {
        switch displayUnit {
        case "g", "ml": return quantity <= 10 ? 1 : 10
        default: return quantity < 1 ? 0.25 : 0.5
        }
    }

    /// Some sources call 100 grams "100 serving". Show those as the grams they are.
    var displayUnit: String {
        let cleaned = ServingUnitFormatter.clean(unit)
        return cleaned == "serving" && quantity >= 50 ? "g" : cleaned
    }

    /// Units this food can really be converted to. One entry means there is nothing to switch between.
    var availableUnits: [String] {
        let current = ServingUnitFormatter.clean(unit)
        guard let basis = nutritionBasis, displayUnit == current else { return [displayUnit] }
        var units = [current]
        for candidate in [ServingUnitFormatter.clean(basis.provider_unit), "g", "oz"]
        where !units.contains(candidate) && convertedQuantity(to: candidate) != nil {
            units.append(candidate)
        }
        return units
    }

    /// Shows the same amount of food in another unit: 1 cup becomes 244 g, never 1 g.
    mutating func changeUnit(to nextUnit: String) {
        let requested = ServingUnitFormatter.clean(nextUnit)
        guard requested != ServingUnitFormatter.clean(unit), let converted = convertedQuantity(to: requested) else { return }
        let places = converted >= 100 ? 1.0 : converted >= 10 ? 10.0 : 100.0
        applyServing(quantity: (converted * places).rounded() / places, unit: requested)
    }

    private func convertedQuantity(to requested: String) -> Double? {
        let current = ServingUnitFormatter.clean(unit)
        guard let basis = nutritionBasis, quantity > 0,
              let now = Self.scaleFactor(quantity: quantity, unit: current, currentQuantity: quantity, currentUnit: current, basis: basis),
              let perUnit = Self.scaleFactor(quantity: 1, unit: requested, currentQuantity: quantity, currentUnit: current, basis: basis),
              now > 0, perUnit > 0 else { return nil }
        return now / perUnit
    }

    var trust: FoodTrustPresentation {
        FoodTrustPresentation.build(
            sourceType: sourceType,
            sourceName: source,
            providerUsed: providerUsed,
            matchType: matchType,
            usedAiFallback: usedAiFallback,
            isTrusted: isTrusted,
            reviewStatus: reviewStatus,
            modifierResolution: modifierResolution
        )
    }

    func asMealRequestItem() -> MealRequestItem {
        MealRequestItem(
            food_name: name,
            quantity: quantity,
            unit: ServingUnitFormatter.clean(unit),
            calories: calories,
            protein: protein,
            carbs: carbs,
            fat: fat,
            fiber: fiber,
            sugar: sugar,
            sodium: sodium,
            notes: notes,
            source_type: sourceType,
            source_name: source,
            confidence_label: confidence,
            is_trusted: isTrusted,
            catalog_food_id: catalogFoodID,
            match_type: matchType,
            matched_query: matchedQuery,
            original_user_text: originalUserText,
            provider_used: providerUsed,
            used_ai_fallback: usedAiFallback,
            userQuantity: userQuantity,
            userUnit: userUnit,
            userTextSpan: userTextSpan,
            normalizedGrams: normalizedGrams,
            normalizedOunces: normalizedOunces,
            sourceId: sourceID,
            providerCandidateId: providerCandidateID,
            confidence: confidenceScore,
            requested_modifiers: requestedModifiers,
            modifier_resolution: modifierResolution,
            review_status: reviewStatus,
            nutrition_basis: nutritionBasis
        )
    }

    private static func scaleFactor(
        quantity: Double,
        unit: String,
        currentQuantity: Double,
        currentUnit: String,
        basis: MealNutritionBasis
    ) -> Double? {
        let providerQuantity = basis.provider_quantity
        guard providerQuantity > 0 else { return nil }
        let providerUnit = ServingUnitFormatter.clean(basis.provider_unit)

        if unit == currentUnit, basis.scale_factor > 0 {
            return basis.scale_factor * quantity / currentQuantity
        }
        if unit == providerUnit {
            return quantity / providerQuantity
        }

        let requestedGrams: Double?
        switch unit {
        case "g": requestedGrams = quantity
        case "oz": requestedGrams = quantity * 28.3495
        default: requestedGrams = nil
        }
        guard let requestedGrams else { return nil }

        if providerUnit == "g" {
            return requestedGrams / providerQuantity
        }
        if providerUnit == "oz" {
            return requestedGrams / (providerQuantity * 28.3495)
        }
        if let providerWeight = basis.provider_weight_grams, providerWeight > 0 {
            return requestedGrams / (providerQuantity * providerWeight)
        }
        return nil
    }

    private func rounded(_ value: Double) -> Double {
        (value * 100).rounded() / 100
    }
}

enum MealReviewMerge {
    /// Adds food to the meal under review, or swaps out only the food being replaced. Everything else stays.
    static func merge(_ added: [MealItem], into current: [MealItem], replacing target: MealItem.ID?) -> [MealItem] {
        guard !added.isEmpty else { return current }
        var next = current
        if let target, let index = next.firstIndex(where: { $0.id == target }) {
            next.replaceSubrange(index...index, with: added)
        } else {
            next.append(contentsOf: added)
        }
        return next
    }
}

enum ServingUnitFormatter {
    static func clean(_ unit: String) -> String {
        let cleaned = unit.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        if cleaned.isEmpty { return "serving" }
        if cleaned.range(of: #"^\d+(?:\.\d+)?\s+1\s+onz$"#, options: .regularExpression) != nil { return "oz" }
        if cleaned.range(of: #"^\d+(?:\.\d+)?\s+g(?:ram|rams)?$"#, options: .regularExpression) != nil { return "g" }
        switch cleaned {
        case "ounces", "ounce", "onz", "1 onz": return "oz"
        case "grams", "gram", "gms": return "g"
        case "cups": return "cup"
        case "servings": return "serving"
        case "bars": return "bar"
        case "bottles": return "bottle"
        case "bowls": return "bowl"
        case "packs", "packets": return "pack"
        default: return cleaned
        }
    }
}

struct FoodTrustPresentation: Equatable {
    enum Tone: Equatable {
        case trusted
        case review
    }

    static let userEnteredExplanation = "These are the numbers you entered. Change them if they look off."

    let badge: String
    let explanation: String
    let systemImage: String
    let tone: Tone

    static func build(
        sourceType: String?,
        sourceName: String?,
        providerUsed: String? = nil,
        matchType: String? = nil,
        usedAiFallback: Bool? = nil,
        isTrusted: Bool? = nil,
        reviewStatus: String? = nil,
        modifierResolution: String? = nil,
        sourceLabel: String? = nil
    ) -> FoodTrustPresentation {
        let type = normalized(sourceType)
        let source = normalized(sourceName)
        let provider = normalized(providerUsed)
        let match = normalized(matchType)
        let label = normalized(sourceLabel)
        let modifierNeedsReview = modifierResolution == "unresolved" || modifierResolution == "estimated"
        let needsReview = reviewStatus == "required"
            || isTrusted == false
            || usedAiFallback == true
            || type.contains("ai")
            || modifierNeedsReview

        if needsReview {
            if modifierNeedsReview {
                return .init(
                    badge: "Needs Review",
                    explanation: "Base nutrition was found, but the requested changes still need your review.",
                    systemImage: "exclamationmark.circle.fill",
                    tone: .review
                )
            }
            if isUserEntered(sourceName: sourceName) {
                return .init(
                    badge: "Estimated",
                    explanation: userEnteredExplanation,
                    systemImage: "pencil",
                    tone: .review
                )
            }
            if type.contains("ai") || usedAiFallback == true {
                return .init(
                    badge: "Estimated",
                    explanation: "Estimated because no exact database entry was available. Check the serving and nutrition.",
                    systemImage: "sparkles",
                    tone: .review
                )
            }
            return .init(
                badge: "Needs Review",
                explanation: "The identity or serving is uncertain. Check it before saving.",
                systemImage: "exclamationmark.circle.fill",
                tone: .review
            )
        }

        if match.contains("barcode") {
            return .init(
                badge: "Barcode Match",
                explanation: "Matched to the product barcode. Confirm the package serving before saving.",
                systemImage: "barcode.viewfinder",
                tone: .trusted
            )
        }
        if label == "favorite" || label == "recent" || label == "custom" || source.contains("custom food") {
            return .init(
                badge: label == "custom" || source.contains("custom food") ? "Your Food" : "Previously Logged",
                explanation: "Loaded from nutrition you previously confirmed.",
                systemImage: label == "custom" ? "person.crop.circle.fill" : "clock.arrow.circlepath",
                tone: .trusted
            )
        }
        if type.contains("official_restaurant") {
            return .init(
                badge: "Restaurant Match",
                explanation: modifierResolution == "deterministic_database"
                    ? "Matched to official restaurant nutrition with supported adjustments."
                    : "Matched to an exact item from official restaurant nutrition.",
                systemImage: "fork.knife.circle.fill",
                tone: .trusted
            )
        }
        if type.contains("usda") || provider.contains("usda") || source.contains("fooddata central") {
            return .init(
                badge: "USDA Match",
                explanation: "Matched to a USDA generic food and serving.",
                systemImage: "leaf.circle.fill",
                tone: .trusted
            )
        }
        if provider.contains("open food facts") || provider.contains("open-food-facts") || source.contains("community") {
            return .init(
                badge: "Community Product",
                explanation: "Matched to a community product record. Compare it with the package label.",
                systemImage: "person.2.circle.fill",
                tone: .trusted
            )
        }
        if type.contains("brand") || label.contains("brand") || (!source.isEmpty && !source.contains("generic")) {
            return .init(
                badge: "Branded Product",
                explanation: "Matched by brand and product identity from a nutrition database.",
                systemImage: "checkmark.seal.fill",
                tone: .trusted
            )
        }
        if type.contains("generic_reference") || source.contains("generic") {
            return .init(
                badge: "Structured Match",
                explanation: "Matched to a structured generic food reference. Check the serving for your meal.",
                systemImage: "checkmark.circle.fill",
                tone: .trusted
            )
        }
        if isTrusted == true {
            return .init(
                badge: "Database Match",
                explanation: "Matched to structured nutrition data. Check the serving before saving.",
                systemImage: "checkmark.circle.fill",
                tone: .trusted
            )
        }
        return .init(
            badge: "Review",
            explanation: "Check the food identity, serving, and nutrition before saving.",
            systemImage: "eye.circle.fill",
            tone: .review
        )
    }

    static func isUserEntered(sourceName: String?) -> Bool {
        [ManualQuickAddBuilder.sourceName, "Nutrition label manual entry", MealDraft.userEditSourceName]
            .contains { normalized($0) == normalized(sourceName) }
    }

    private static func normalized(_ value: String?) -> String {
        value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
    }
}

struct FoodTrustBadge: View {
    let presentation: FoodTrustPresentation
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var tint: Color {
        presentation.tone == .review ? MacroMeshTokens.estimated : MacroMeshTokens.verified
    }

    var body: some View {
        Label(presentation.badge, systemImage: presentation.systemImage)
            .font(.caption2.weight(.bold))
            .foregroundColor(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(tint.opacity(0.11))
            .clipShape(Capsule())
            .fixedSize(horizontal: !dynamicTypeSize.isAccessibilitySize, vertical: true)
    }
}

struct MealReviewCard: View {
    static let reviewTitle = "Review meal"
    @Binding var items: [MealItem]
    /// Opens Food Search for the item so a wrong food is one tap to replace, not a delete and retype.
    var onFindExact: ((MealItem) -> Void)? = nil

    var reply: String? = nil

    private var totalCalories: Double { items.reduce(0) { $0 + $1.calories } }
    private var totalProtein: Double { items.reduce(0) { $0 + $1.protein } }
    private var totalCarbs: Double { items.reduce(0) { $0 + $1.carbs } }
    private var totalFat: Double { items.reduce(0) { $0 + $1.fat } }
    private var trustedCount: Int {
        items.filter { $0.trust.tone == .trusted }.count
    }
    private var matchSummary: String {
        let toCheck = items.count - trustedCount
        return "\(trustedCount) of \(items.count) matched"
            + (toCheck > 0 ? ", \(toCheck) to check" : "")
            + " · Tap a food to edit"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(items.isEmpty ? "No foods left." : "About \(totalCalories.displayWhole) calories.")
                .font(.title2.weight(.semibold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .accessibilityIdentifier(Self.reviewTitle)
                .accessibilityAddTraits(.isHeader)
            if let reply {
                ChatBubble(role: "assistant", text: reply)
            }
            if !items.isEmpty {
                ReviewMacroSummary(protein: totalProtein, carbs: totalCarbs, fat: totalFat)
                Text(matchSummary)
                    .font(.footnote)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
            ForEach($items) { $item in
                Divider()
                MealReviewItemRow(item: $item, onRemove: { id in
                    items.removeAll { $0.id == id }
                }, onFindExact: onFindExact.map { handler in { handler(item) } })
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(MacroMeshTokens.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium))
        .padding(.horizontal, -8)
        .accessibilityElement(children: .contain)
    }
}

private struct MealReviewItemRow: View {
    @Binding var item: MealItem
    let onRemove: (MealItem.ID) -> Void
    var onFindExact: (() -> Void)? = nil

    private var foodName: some View {
        Text(item.name)
            .font(.body.weight(.semibold))
            .foregroundStyle(MacroMeshTokens.textPrimary)
    }

    private var energy: some View {
        Text("\(item.calories.displayWhole) cal")
            .font(.body.monospacedDigit())
            .foregroundStyle(MacroMeshTokens.textPrimary)
    }

    private var portion: some View {
        Text(servingText)
            .font(.subheadline)
            .foregroundStyle(MacroMeshTokens.textSecondary)
    }

    private var trust: FoodTrustPresentation { item.trust }

    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xs) {
            Button {
                expanded.toggle()
            } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        ViewThatFits(in: .horizontal) {
                            HStack(alignment: .firstTextBaseline) {
                                foodName.fixedSize(horizontal: true, vertical: false)
                                Spacer(minLength: 8)
                                energy.fixedSize()
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                foodName
                                energy
                            }
                        }
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 8) {
                                portion.fixedSize()
                                FoodTrustBadge(presentation: trust).fixedSize()
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                portion
                                FoodTrustBadge(presentation: trust)
                            }
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            .accessibilityIdentifier("Review food \(item.name)")
            .accessibilityHint("Show or hide serving controls and nutrition details.")

            if !item.requestedModifiers.isEmpty {
                Text("Requested: \(item.requestedModifiers.joined(separator: ", "))")
                    .font(MacroMeshTokens.TypeStyle.footnote)
                    .foregroundStyle(MacroMeshTokens.warning)
            }
            if expanded {
                ServingAdjuster(item: $item)
                ReviewMacroSummary(protein: item.protein, carbs: item.carbs, fat: item.fat)
                // One explanation per food: the item's own review note is more specific than the generic one.
                Text(reviewNote ?? trust.explanation)
                    .font(MacroMeshTokens.TypeStyle.footnote)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel("\(trust.badge). \(reviewNote ?? trust.explanation)")
                if let onFindExact {
                    Button("Not right? Pick the exact food", action: onFindExact)
                        .font(MacroMeshTokens.TypeStyle.footnote.weight(.semibold))
                        .foregroundStyle(MacroMeshTokens.accent)
                        .frame(minHeight: 44)
                        .accessibilityHint("Searches for \(item.name) so you can replace it")
                }
                Button("Remove \(item.name)", role: .destructive) { onRemove(item.id) }
                    .font(.subheadline)
                    .frame(minHeight: 44)
            }
            if !expanded, let notes = reviewNote,
               item.reviewStatus == "required" || item.confidence == "Needs Review" {
                Text(notes)
                    .font(MacroMeshTokens.TypeStyle.footnote)
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var reviewNote: String? {
        guard trust.tone == .review, trust.explanation != FoodTrustPresentation.userEnteredExplanation,
              let notes = item.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty else { return nil }
        return notes
    }

    private var servingText: String {
        let quantity = item.quantity.formatted(.number.precision(.fractionLength(0...3)))
        return "\(quantity) \(item.displayUnit)"
    }
}

private struct ReviewMacroSummary: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let protein: Double
    let carbs: Double
    let fat: Double

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: MacroMeshTokens.Space.sm))
        layout {
            macro(label: "Protein", value: protein, tint: MacroMeshTokens.protein)
            macro(label: "Carbs", value: carbs, tint: MacroMeshTokens.carbs)
            macro(label: "Fat", value: fat, tint: MacroMeshTokens.fat)
        }
    }

    private func macro(label: String, value: Double, tint: Color) -> some View {
        HStack(spacing: 4) {
            Circle()
                .fill(tint)
                .frame(width: 6, height: 6)
                .accessibilityHidden(true)
            Text("\(label) \(value.displayWhole) g")
                .font(MacroMeshTokens.TypeStyle.footnote.monospacedDigit())
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
    }
}

struct ServingAdjuster: View {
    @Binding var item: MealItem
    // Typing "150" passes through 1 and 15. Each keystroke rescales from the food as it was when typing began,
    // so rounding never adds up.
    @State private var typingBaseline: MealItem?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MacroMeshTokens.Space.xs))
            : AnyLayout(HStackLayout(spacing: MacroMeshTokens.Space.xs))
        layout {
            HStack(spacing: MacroMeshTokens.Space.xs) {
                Button {
                    step(-item.servingStep)
                } label: {
                    Image(systemName: "minus")
                        .font(.caption.weight(.bold))
                        .frame(width: 44, height: 44)
                        .background(MacroMeshTokens.accent.opacity(0.10))
                        .clipShape(Circle())
                }
                .disabled(item.quantity <= item.servingStep)
                .accessibilityLabel("Decrease \(item.name) serving")

                DecimalField(
                    label: "Amount of \(item.name)",
                    value: Binding(get: { item.quantity }, set: { applyTyped($0) }),
                    allowsZero: false,
                    onFocusChange: { typingBaseline = $0 ? item : nil }
                )
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                    .multilineTextAlignment(.center)
                    .frame(width: dynamicTypeSize.isAccessibilitySize ? 120 : 64)
                    .frame(minHeight: 44)
                    .background(MacroMeshTheme.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(MacroMeshTheme.border, lineWidth: 1)
                    )

                Button {
                    step(item.servingStep)
                } label: {
                    Image(systemName: "plus")
                        .font(.caption.weight(.bold))
                        .frame(width: 44, height: 44)
                        .background(MacroMeshTokens.accent.opacity(0.10))
                        .clipShape(Circle())
                }
                .accessibilityLabel("Increase \(item.name) serving")

            }
            .buttonStyle(.plain)
            unitControl
        }
        .foregroundStyle(MacroMeshTokens.accent)
    }

    @ViewBuilder
    private var unitControl: some View {
        let units = item.availableUnits
        if units.count > 1 {
            Menu {
                ForEach(units, id: \.self) { unit in
                    Button {
                        item.changeUnit(to: unit)
                        if typingBaseline != nil { typingBaseline = item }
                    } label: {
                        if unit == item.displayUnit {
                            Label(unit, systemImage: "checkmark")
                        } else {
                            Text(unit)
                        }
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(item.displayUnit)
                    Image(systemName: "chevron.up.chevron.down").font(.caption2)
                }
                .font(.subheadline.weight(.medium))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Unit for \(item.name)")
            .accessibilityValue(item.displayUnit)
        } else {
            Text(item.displayUnit)
                .font(.subheadline)
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
    }

    private func step(_ change: Double) {
        item.applyServing(quantity: item.quantity + change)
        if typingBaseline != nil { typingBaseline = item }
    }

    private func applyTyped(_ quantity: Double) {
        var next = typingBaseline ?? item
        next.applyServing(quantity: quantity)
        item = next
    }
}

struct SourceBadge: View {
    let sourceType: String?
    let sourceName: String?
    let modifierResolution: String?

    init(sourceType: String?, sourceName: String?, modifierResolution: String? = nil) {
        self.sourceType = sourceType
        self.sourceName = sourceName
        self.modifierResolution = modifierResolution
    }

    var body: some View {
        if let label = displayLabel {
            Text(label)
                .font(.caption2.weight(.bold))
                .foregroundColor(tint)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(tint.opacity(0.10))
                .clipShape(Capsule())
        }
    }

    private var tint: Color {
        let normalizedType = sourceType?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        if normalizedType.contains("AI") { return MacroMeshTheme.orange }
        return MacroMeshTheme.primary
    }

    private var displayLabel: String? {
        Self.label(sourceType: sourceType, sourceName: sourceName, modifierResolution: modifierResolution)
    }

    static func label(sourceType: String?, sourceName: String?, modifierResolution: String? = nil) -> String? {
        let normalizedType = sourceType?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        if normalizedType.contains("USDA") { return "USDA match" }
        if normalizedType.contains("OFFICIAL_RESTAURANT") {
            if modifierResolution == "unresolved" || modifierResolution == "estimated" { return "Official base nutrition" }
            if modifierResolution == "deterministic_database" { return "Official adjusted nutrition" }
            return "Restaurant verified"
        }
        if normalizedType.contains("BRAND") { return "Brand verified" }
        if normalizedType.contains("GENERIC_REFERENCE") {
            if modifierResolution == "unresolved" || modifierResolution == "estimated" { return "Structured base nutrition" }
            return "Generic reference"
        }
        if normalizedType.contains("AI") { return "AI estimate" }

        if let name = sourceName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
            if name.localizedCaseInsensitiveContains("FoodData Central") { return "USDA match" }
            if name.localizedCaseInsensitiveContains("common serving") || name.localizedCaseInsensitiveContains("generic") { return "Generic fallback" }
            return name
        }

        return nil
    }
}

struct FoodAvatar: View {
    let name: String

    private var symbol: String {
        let lower = name.lowercased()
        if lower.contains("drink") || lower.contains("shake") || lower.contains("coffee") { return "takeoutbag.and.cup.and.straw.fill" }
        if lower.contains("bar") || lower.contains("pack") || lower.contains("chips") { return "bag.fill" }
        return "fork.knife.circle.fill"
    }

    var body: some View {
        Image(systemName: symbol)
            .font(.subheadline.weight(.semibold))
            .foregroundColor(MacroMeshTheme.primary)
            .frame(width: 34, height: 34)
            .background(MacroMeshTheme.cardSubtle)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

struct ConfidenceBadge: View {
    let label: String?
    let isTrusted: Bool?
    let reviewStatus: String?

    init(label: String?, isTrusted: Bool?, reviewStatus: String? = nil) {
        self.label = label
        self.isTrusted = isTrusted
        self.reviewStatus = reviewStatus
    }

    var body: some View {
        Text(display)
            .font(.caption2.weight(.bold))
            .foregroundColor(isTrusted == false ? MacroMeshTheme.orange : MacroMeshTheme.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background((isTrusted == false ? MacroMeshTheme.orange : MacroMeshTheme.primary).opacity(0.12))
            .clipShape(Capsule())
    }

    private var display: String {
        Self.label(label: label, isTrusted: isTrusted, reviewStatus: reviewStatus)
    }

    static func label(label: String?, isTrusted: Bool?, reviewStatus: String? = nil) -> String {
        if reviewStatus == "required" { return "Review" }
        if let label, !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if label == "Needs Review" || label == "Estimated" { return "Review" }
            return label
        }
        return isTrusted == false ? "Review" : "High confidence"
    }
}

private enum MealReviewPreviewFixtures {
    static let chickFilA = MealItem(from: MealRequestItem(
        food_name: "Chick-fil-A Chicken Sandwich",
        quantity: 1,
        unit: "sandwich",
        calories: 420,
        protein: 29,
        carbs: 41,
        fat: 18,
        fiber: 2,
        sugar: 6,
        sodium: 1460,
        notes: "Matched to trusted restaurant catalog entry.",
        source_type: "OFFICIAL_RESTAURANT",
        source_name: "Chick-fil-A official nutrition",
        confidence_label: "Verified",
        is_trusted: true,
        catalog_food_id: "chickfila_sandwich"
    ))

    static let longSubway = MealItem(from: MealRequestItem(
        food_name: "SUBWAY Meatball Marinara 6-Inch on white bread with lettuce and tomato",
        quantity: 100,
        unit: "g",
        calories: 220,
        protein: 10,
        carbs: 27,
        fat: 10,
        fiber: 3,
        sugar: 4,
        sodium: 565,
        notes: "Scaled from the restaurant serving.",
        source_type: "OFFICIAL_RESTAURANT",
        source_name: "Subway official nutrition",
        confidence_label: "Verified",
        is_trusted: true,
        catalog_food_id: "subway_meatball_marinara_6in"
    ))
}

#Preview("Meal Review") {
    MacroMeshScreen {
        ScrollView {
            MealReviewCard(items: .constant([MealReviewPreviewFixtures.chickFilA]))
            .padding()
        }
    }
}

#Preview("Long Restaurant Item") {
    MacroMeshScreen {
        ScrollView {
            MealReviewCard(items: .constant([MealReviewPreviewFixtures.longSubway]))
            .padding()
        }
    }
    .previewDevice("iPhone SE (3rd generation)")
}
