import SwiftUI
import UIKit

// Empty results and clarification prompts are successful searches too.
func shouldRequestFoodSearch(_ trimmed: String, submitted: String, inFlight: String?, failed: Bool) -> Bool {
    trimmed != inFlight && (trimmed.isEmpty || trimmed != submitted || failed)
}

struct FoodSearchSheet: View {
    let onSelect: (FoodSearchResult) -> Void
    // Other ways to add a food. The saved-meal editor offers search only.
    var onQuickAdd: (() -> Void)? = nil
    var onCreateCustomFood: ((String) -> Void)? = nil
    var onScanLabel: (() -> Void)? = nil
    var onScanBarcode: (() -> Void)? = nil
    var onDescribeWithAI: ((String) -> Void)? = nil
    /// "Not right?" on the review card opens search already filled with the food's name.
    var initialQuery: String = ""
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var results: [FoodSearchResult] = []
    @State private var isLoading = false
    @State private var message: String?
    @State private var errorMessage: String?
    @State private var clarificationQuestion: String?
    @State private var submittedQuery = ""
    @State private var inFlightQuery: String?
    @State private var lastFailedQuery: String?
    @State private var requestID = UUID()
    @State private var debounceWorkItem: DispatchWorkItem?
    @State private var searchTask: Task<Void, Never>?
    @FocusState private var searchFocused: Bool

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    TextField(logTitle: "Search foods", text: $query)
                        .textFieldStyle(LogToolTextFieldStyle())
                        .submitLabel(.search)
                        .onSubmit(submitSearch)
                        .onChange(of: query) { _, newValue in
                            scheduleSearch(for: newValue)
                        }
                        .focused($searchFocused)
                        .accessibilityLabel("Search foods")
                    Button(action: submitSearch) {
                        Image(systemName: "magnifyingglass")
                            .font(.headline.weight(.semibold))
                    }
                    .buttonStyle(LogToolButtonStyle.primary)
                    .frame(width: 54)
                    .disabled(!canSearch)
                    .accessibilityLabel("Search")
                }
                if let message {
                    Text(message)
                        .font(.caption)
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
                if let clarificationQuestion {
                    Label(clarificationQuestion, systemImage: "questionmark.circle")
                        .font(.caption.weight(.semibold))
                        .foregroundColor(MacroMeshTheme.primaryDark)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(MacroMeshTokens.surface, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium))
                }
                if let errorMessage {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(errorMessage)
                            .font(.caption)
                            .foregroundStyle(MacroMeshTokens.warning)
                        Button("Retry") {
                            retrySearch()
                        }
                        .buttonStyle(LogToolButtonStyle.secondary)
                    }
                }
                ScrollView {
                    LazyVStack(spacing: results.isEmpty ? 10 : 0) {
                        if isLoading {
                            ProgressView("Searching foods")
                                .frame(maxWidth: .infinity, minHeight: 120)
                                .foregroundStyle(MacroMeshTokens.textSecondary)
                        } else if results.isEmpty && submittedQuery.isEmpty {
                            FoodSearchEmptyState(
                                title: "Search verified foods",
                                message: "Try a restaurant item, brand, common food, favorite, or recent meal."
                            )
                        } else if results.isEmpty && errorMessage == nil {
                            FoodSearchEmptyState(
                                title: "No matches found",
                                message: onScanLabel == nil
                                    ? "Try the brand, or a simpler name."
                                    : "Packaged food? Scan the barcode, or snap the label if we don't have it."
                            )
                            // Barcode first for packaged foods, then the label, then typing it in.
                            if let onScanBarcode, BarcodeCameraPermissionState.current != .unavailable {
                                Button("Scan barcode", action: onScanBarcode)
                                    .buttonStyle(LogToolButtonStyle.primary)
                            }
                            if let onScanLabel {
                                Button("Snap the label", action: onScanLabel)
                                    .buttonStyle(LogToolButtonStyle.secondary)
                            }
                            if let onCreateCustomFood {
                                Button("Create custom food") { onCreateCustomFood(submittedQuery) }
                                    .buttonStyle(LogToolButtonStyle.secondary)
                            }
                            if let onDescribeWithAI, aiConsent.canSend {
                                Button("Describe it to the assistant") { onDescribeWithAI(submittedQuery) }
                                    .buttonStyle(LogToolButtonStyle.secondary)
                            }
                            if let onQuickAdd {
                                Button("Quick add", action: onQuickAdd)
                                    .buttonStyle(LogToolButtonStyle.secondary)
                            }
                        }
                        ForEach(results) { result in
                            FoodSearchResultRow(result: result) {
                                onSelect(result)
                                dismiss()
                            }
                            Divider()
                        }
                    }
                }
                .scrollDismissesKeyboard(.immediately)
                .accessibilityIdentifier("Food search results")
                if let onQuickAdd, results.isEmpty && !isLoading && (submittedQuery.isEmpty || errorMessage != nil) {
                    Button("Quick Add Calories/Macros") {
                        onQuickAdd()
                    }
                    .buttonStyle(LogToolButtonStyle.secondary)
                }
            }
            .padding(18)
            .logToolSheetChrome("Food Search")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .onAppear {
                if query.isEmpty && !initialQuery.isEmpty {
                    query = initialQuery
                } else {
                    searchFocused = true
                }
            }
            .onDisappear {
                debounceWorkItem?.cancel()
                searchTask?.cancel()
            }
        }
    }

    private var canSearch: Bool {
        query.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2
    }

    private func submitSearch() {
        guard canSearch else { return }
        searchFocused = false
        search()
    }

    private func scheduleSearch(for rawQuery: String) {
        debounceWorkItem?.cancel()
        let trimmed = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard shouldRequestFoodSearch(trimmed, submitted: submittedQuery, inFlight: inFlightQuery, failed: errorMessage != nil) else { return }
        // Invalidate the previous query immediately, including during debounce.
        requestID = UUID()
        searchTask?.cancel()
        searchTask = nil
        inFlightQuery = nil
        submittedQuery = ""
        results = []
        message = nil
        clarificationQuestion = nil
        errorMessage = nil
        isLoading = trimmed.count >= 2
        guard isLoading else { return }
        let workItem = DispatchWorkItem { search() }
        debounceWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: workItem)
    }

    private func search() {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return }
        guard shouldRequestFoodSearch(trimmed, submitted: submittedQuery, inFlight: inFlightQuery, failed: errorMessage != nil) else { return }
        debounceWorkItem?.cancel()
        searchTask?.cancel()
        let currentRequestID = UUID()
        requestID = currentRequestID
        inFlightQuery = trimmed
        submittedQuery = trimmed
        isLoading = true
        errorMessage = nil
        clarificationQuestion = nil
        message = nil
        searchTask = BackendService.searchFoods(query: trimmed) { result in
            DispatchQueue.main.async {
                guard requestID == currentRequestID else { return }
                isLoading = false
                inFlightQuery = nil
                searchTask = nil
                switch result {
                case .success(let response):
                    results = response.results
                    clarificationQuestion = response.clarificationQuestion
                    let quietlyCorrected = response.normalizedQuery.caseInsensitiveCompare(trimmed) != .orderedSame
                    message = quietlyCorrected && !response.results.isEmpty
                        ? "Showing results for \(response.normalizedQuery)."
                        : nil
                    lastFailedQuery = nil
                    let announcement = response.clarificationQuestion
                        ?? "Found \(response.results.count) food result\(response.results.count == 1 ? "" : "s")"
                    UIAccessibility.post(notification: .announcement, argument: announcement)
                case .failure(let error):
                    results = []
                    message = nil
                    lastFailedQuery = trimmed
                    errorMessage = RetryCopy.nonDestructiveFailure(action: "search foods", error: error)
                    UIAccessibility.post(notification: .announcement, argument: "Food search failed. Retry is available.")
                }
            }
        }
    }

    private func retrySearch() {
        guard let lastFailedQuery else { return }
        query = lastFailedQuery
        submittedQuery = ""
        search()
    }
}

struct FoodSearchEmptyState: View {
    let title: String
    let message: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
            Text(message)
                .font(.caption)
                .foregroundStyle(MacroMeshTokens.textSecondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .leading)
        .background(MacroMeshTokens.surface, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge))
    }
}

struct FoodSearchResultRow: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let result: FoodSearchResult
    let action: () -> Void

    @State private var showingDetails = false

    var body: some View {
        let stacked = dynamicTypeSize >= .xxLarge
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 8))
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 0) {
                Button(action: action) {
                    layout {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(result.name)
                                .font(.subheadline.weight(.semibold))
                            Text(servingSummary)
                                .font(.caption)
                                .foregroundStyle(MacroMeshTokens.textSecondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        VStack(alignment: stacked ? .leading : .trailing, spacing: 3) {
                            Text("\(result.calories.displayWhole) cal")
                                .font(.subheadline.weight(.semibold).monospacedDigit())
                            FoodTrustBadge(presentation: trustPresentation)
                        }
                    }
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel(accessibilityText)
                Button {
                    showingDetails.toggle()
                } label: {
                    Image(systemName: showingDetails ? "info.circle.fill" : "info.circle")
                        .foregroundStyle(MacroMeshTokens.accent)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(showingDetails ? "Hide details for \(result.name)" : "Show details for \(result.name)")
            }
            .buttonStyle(.plain)
            if showingDetails {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(result.protein.displayWhole)g protein · \(result.carbs.displayWhole)g carbs · \(result.fat.displayWhole)g fat")
                    Text(trustPresentation.explanation)
                    if let reason = result.reason, !reason.isEmpty {
                        Text(reason)
                    }
                }
                .font(.caption)
                .foregroundStyle(MacroMeshTokens.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 8)
    }

    private var servingSummary: String {
        let quantity = result.servingQuantity.formatted(.number.precision(.fractionLength(0...3)))
        let portion = "\(quantity) \(result.servingUnit)"
        guard let subtitle = result.restaurant ?? result.brand ?? result.sourceName,
              !subtitle.isEmpty, !result.name.localizedCaseInsensitiveContains(subtitle) else { return portion }
        return "\(portion) · \(subtitle)"
    }

    private var trustPresentation: FoodTrustPresentation {
        let item = result.items.first
        return FoodTrustPresentation.build(
            sourceType: result.sourceType ?? item?.source_type,
            sourceName: result.sourceName ?? item?.source_name,
            providerUsed: result.providerId ?? item?.provider_used,
            matchType: item?.match_type,
            usedAiFallback: item?.used_ai_fallback,
            isTrusted: item?.is_trusted,
            reviewStatus: item?.review_status,
            modifierResolution: item?.modifier_resolution,
            sourceLabel: result.sourceLabel
        )
    }

    private var accessibilityText: String {
        var parts = [
            "Review \(result.name)",
            servingSummary,
            "\(result.calories.displayWhole) calories",
            trustPresentation.badge,
            trustPresentation.explanation
        ]
        if result.needsReview {
            parts.append("Needs review")
        }
        return parts.joined(separator: ", ")
    }
}

struct FoodSearchBadge: View {
    let text: String
    let emphasized: Bool

    var body: some View {
        Text(text)
            .font(.caption2.weight(.bold))
            .foregroundColor(emphasized ? MacroMeshTheme.primaryDark : MacroMeshTheme.muted)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(emphasized ? MacroMeshTheme.cardSubtle : MacroMeshTheme.card)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(MacroMeshTheme.border, lineWidth: 1))
    }
}
