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

struct MMSavedMealDetail: View {
    let model: HistoryMealCardModel

    var body: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
            Text(model.title)
                .font(MacroMeshTokens.TypeStyle.callout.weight(.semibold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MacroMeshTokens.Space.xs) {
                    energy.fixedSize()
                    trust.fixedSize()
                }
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    energy
                    trust
                }
            }
            if model.isZeroCalorie {
                Label("Needs review", systemImage: "info.circle")
                    .font(MacroMeshTokens.TypeStyle.footnote.weight(.medium))
                    .foregroundStyle(MacroMeshTokens.estimated)
                    .accessibilityLabel("Missing nutrition details")
            }
        }
    }

    private var energy: some View {
        Text("\(model.caloriesText) kcal")
            .font(MacroMeshTokens.TypeStyle.footnote.monospacedDigit())
            .foregroundStyle(MacroMeshTokens.textSecondary)
            .accessibilityLabel("\(model.caloriesText) calories")
    }

    @ViewBuilder
    private var trust: some View {
        if !(model.isZeroCalorie && model.trustBadgeText == "Verified") {
            let estimated = ["Estimated", "Mixed"].contains(model.trustBadgeText)
            Label(model.trustBadgeText, systemImage: estimated ? "info.circle" : "checkmark.seal")
                .font(MacroMeshTokens.TypeStyle.footnote.weight(.medium))
                .foregroundStyle(estimated ? MacroMeshTokens.estimated : MacroMeshTokens.verified)
                .accessibilityLabel("Trust level \(model.trustBadgeText)")
        }
    }
}

struct HistoryMealCard: View {
    let meal: MealResponse
    var onFavorite: (() -> Void)? = nil
    var onRepeat: (() -> Void)? = nil
    var onOpen: (() -> Void)? = nil
    var onDelete: (() -> Void)? = nil

    private var model: HistoryMealCardModel {
        HistoryMealCardModel.build(meal: meal)
    }

    var body: some View {
        MMCard(padding: MacroMeshTokens.Space.sm) {
            HStack(alignment: .top, spacing: MacroMeshTokens.Space.xs) {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    MMSavedMealDetail(model: model)
                    Text(model.subtitleText)
                        .font(MacroMeshTokens.TypeStyle.footnote)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                    Text(model.macroLineText ?? "This meal is missing nutrition details.")
                        .font(MacroMeshTokens.TypeStyle.footnote)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)

                if onFavorite != nil || onRepeat != nil || onOpen != nil || onDelete != nil {
                    Menu {
                        if let onOpen {
                            Button(action: onOpen) {
                                Label("Edit meal", systemImage: "pencil")
                            }
                        }
                        if let onFavorite {
                            Button(action: onFavorite) {
                                Label("Add to Favorites", systemImage: "star")
                            }
                        }
                        if let onRepeat {
                            Button(action: onRepeat) {
                                Label("Log again", systemImage: "arrow.clockwise")
                            }
                        }
                        if let onDelete {
                            Button(role: .destructive, action: onDelete) {
                                Label("Delete meal", systemImage: "trash")
                            }
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.subheadline.weight(.semibold))
                            .foregroundColor(MacroMeshTokens.textSecondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .background(MacroMeshTokens.surfaceRaised)
                            .clipShape(Circle())
                            .accessibilityLabel("Meal actions")
                    }
                }
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { onOpen?() }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("History meal \(model.title)")
        .accessibilityLabel(model.accessibilityLabelText)
        .accessibilityHint(onOpen == nil ? "" : "Double tap to view or edit. Swipe up or down for more actions.")
        .accessibilityAddTraits(onOpen == nil ? [] : .isButton)
        .accessibilityAction { onOpen?() }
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

struct HistoryActionButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.caption.weight(.semibold))
            .foregroundColor(MacroMeshTheme.primaryDark)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(MacroMeshTheme.cardSubtle.opacity(configuration.isPressed ? 0.65 : 1))
            .clipShape(Capsule())
    }
}

struct HistoryMacroChip: View {
    let label: String
    let value: Int
    let color: Color
    var body: some View {
        HStack(spacing: 4) {
            Text(label)
                .font(.caption2.weight(.bold))
            Text("\(value)g")
                .font(.caption2)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .background(color.opacity(0.14))
        .clipShape(Capsule())
        .foregroundColor(color)
    }
}
