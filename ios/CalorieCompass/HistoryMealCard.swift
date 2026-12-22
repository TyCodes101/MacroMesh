import Foundation
import SwiftUI

struct HistoryMealCardModel: Equatable {
    let title: String
    let caloriesText: String
    let subtitleText: String
    let macroLineText: String?
    let trustBadgeText: String

    let isZeroCalorie: Bool

    var accessibilityLabelText: String {
        [
            title,
            "\(caloriesText) calories",
            subtitleText,
            macroLineText,
            "Trust level \(trustBadgeText)"
        ]
        .compactMap { $0 }
        .joined(separator: ", ")
    }

    static func build(meal: MealResponse) -> HistoryMealCardModel {
        let title = meal.displayTitle
        let caloriesValue = meal.safeTotalCalories.displayWhole
        let caloriesText = "\(caloriesValue)"

        let subtitleText = "\(meal.displayMealType) • \(meal.displayDate)"

        let macros = (meal.safeTotalProtein.displayWhole, meal.safeTotalCarbs.displayWhole, meal.safeTotalFat.displayWhole)
        let macroLineText: String? = {
            guard caloriesValue > 0 || macros.0 > 0 || macros.1 > 0 || macros.2 > 0 else { return nil }
            return "P \(macros.0)g  •  C \(macros.1)g  •  F \(macros.2)g"
        }()

        let trustBadgeText = MealTrustBadgeBuilder.badgeText(meal: meal)
        let isZero = caloriesValue == 0 && (macros.0 + macros.1 + macros.2) == 0

        return HistoryMealCardModel(
            title: title,
            caloriesText: caloriesText,
            subtitleText: subtitleText,
            macroLineText: macroLineText,
            trustBadgeText: trustBadgeText,
            isZeroCalorie: isZero
        )
    }
}

extension HistoryMealCardModel {
    var isEstimate: Bool { ["Estimated", "Mixed"].contains(trustBadgeText) }

    /// "Lunch, estimated". A meal with one guessed food says so, even when the rest is verified.
    func detailText(mealType: String) -> String {
        if isZeroCalorie { return "\(mealType), needs review" }
        let trust = switch trustBadgeText {
        case "Mixed": "partly estimated"
        case "Restaurant": "restaurant match"
        case "Brand": "brand match"
        case "USDA": "USDA match"
        default: trustBadgeText.lowercased()
        }
        return "\(mealType), \(trust)"
    }
}

/// A saved meal in Today and History. Tap to open it, press and hold for everything else.
struct HistoryMealCard: View {
    let meal: MealResponse
    var onFavorite: (() -> Void)? = nil
    var onRepeat: (() -> Void)? = nil
    var onOpen: (() -> Void)? = nil
    var onDelete: (() -> Void)? = nil

    private var model: HistoryMealCardModel { HistoryMealCardModel.build(meal: meal) }

    var body: some View {
        let model = model
        Button { onOpen?() } label: {
            FoodRow(
                name: model.title,
                detail: model.detailText(mealType: meal.displayMealType),
                calories: meal.safeTotalCalories.displayWhole,
                isEstimate: model.isEstimate,
                needsAttention: model.isZeroCalorie
            )
        }
        .buttonStyle(.plain)
        .disabled(onOpen == nil && onRepeat == nil)
        .contextMenu {
            if let onOpen { Button("Open meal", systemImage: "pencil", action: onOpen) }
            if let onRepeat { Button("Log again", systemImage: "arrow.clockwise", action: onRepeat) }
            if let onFavorite { Button("Add to Favorites", systemImage: "star", action: onFavorite) }
            if let onDelete { Button("Delete meal", systemImage: "trash", role: .destructive, action: onDelete) }
        }
        .accessibilityIdentifier("History meal \(model.title)")
        .accessibilityLabel(model.accessibilityLabelText)
        .accessibilityHint(onOpen == nil ? "" : "Opens the meal")
        .accessibilityActions {
            if let onRepeat { Button("Log again", action: onRepeat) }
            if let onFavorite { Button("Add to Favorites", action: onFavorite) }
            if let onDelete { Button("Delete meal", action: onDelete) }
        }
    }
}

private enum MealTrustBadgeBuilder {
    static func badgeText(meal: MealResponse) -> String {
        let items = meal.items ?? []
        let toCheck = items.filter { MealItem(from: $0).trust.tone == .review
            || ($0.confidence_label ?? "").localizedCaseInsensitiveContains("Needs Review") }.count
        let hasEstimated = toCheck > 0 || (meal.estimatedCount ?? 0) > 0
        let hasTrusted = items.count > toCheck || (meal.trustedCount ?? 0) > 0
        if hasEstimated { return hasTrusted ? "Mixed" : "Estimated" }
        let types = items.compactMap { $0.source_type?.uppercased() }
        if types.contains(where: { $0.contains("OFFICIAL_RESTAURANT") }) { return "Restaurant" }
        if types.contains(where: { $0.contains("USDA") }) { return "USDA" }
        if types.contains(where: { $0.contains("BRAND") }) { return "Brand" }
        // Without any record of a source, "Verified" would be a promise nobody checked.
        let hasEvidence = hasTrusted || (meal.coverageSummary ?? "").localizedCaseInsensitiveContains("verified")
        return hasEvidence ? "Verified" : "Estimated"
    }
}
