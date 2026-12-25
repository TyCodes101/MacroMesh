//
//  LogChatView.swift
//  MacroMesh
//
//  Native chat logger main view for Phase 2A
//
import AVFoundation
import PhotosUI
import StoreKit
import SwiftUI
import UIKit
import Vision

enum BarcodeCameraPermissionState: Equatable {
    case notDetermined
    case authorized
    case denied
    case restricted
    case unavailable

    static var current: BarcodeCameraPermissionState {
        from(status: AVCaptureDevice.authorizationStatus(for: .video), hasCamera: BarcodeCameraAvailability.hasVideoCamera)
    }

    static func from(status: AVAuthorizationStatus, hasCamera: Bool) -> BarcodeCameraPermissionState {
        guard hasCamera else { return .unavailable }
        switch status {
        case .notDetermined: return .notDetermined
        case .authorized: return .authorized
        case .denied: return .denied
        case .restricted: return .restricted
        @unknown default: return .restricted
        }
    }

    var allowsScanning: Bool { self == .authorized }

    var permissionCopy: String {
        switch self {
        case .notDetermined:
            return "The camera is used only to read barcodes. No photo is saved."
        case .authorized:
            return "The camera is used only to read barcodes. No photo is saved."
        case .denied:
            return "Camera access is off."
        case .restricted:
            return "Camera access is restricted on this device."
        case .unavailable:
            return "This device has no camera."
        }
    }
}

enum BarcodeCameraAvailability {
    static var hasVideoCamera: Bool {
        AVCaptureDevice.default(for: .video) != nil
    }
}

struct BarcodeLookupFallbackModel: Equatable {
    let barcode: String

    var normalizedBarcode: String {
        BarcodeDigits.only(in: barcode)
    }

    var canLookup: Bool {
        (8...14).contains(normalizedBarcode.count)
    }
}

enum BarcodeDigits {
    /// Plain 0 to 9, whichever keyboard typed them. The server only knows those.
    static func only(in text: String) -> String {
        text.compactMap(\.wholeNumberValue).filter { (0...9).contains($0) }.map(String.init).joined()
    }

    /// The last digit of a barcode is computed from the others, so one mistyped digit shows.
    /// Eight digits starting with 0 or 1 can be a shortened code whose check needs the long form, so those pass.
    static func looksMistyped(_ digits: String) -> Bool {
        let numbers = digits.compactMap(\.wholeNumberValue)
        guard let check = numbers.last, !(numbers.count == 8 && numbers[0] < 2) else { return false }
        var sum = 0
        for (index, number) in numbers.dropLast().reversed().enumerated() {
            sum += index.isMultiple(of: 2) ? number * 3 : number
        }
        return (10 - sum % 10) % 10 != check
    }
}

/// "Log again" promises the same foods and portions. A fresh database record may update the numbers, but only for
/// the same amount, and never over numbers the person typed in.
enum RepeatedMeal {
    static func items(saved: [MealRequestItem], checked: [MealRequestItem]) -> [MealRequestItem] {
        guard checked.count == saved.count else { return saved }
        return zip(saved, checked).map { old, new in
            let samePortion = abs(old.quantity - new.quantity) < 0.01
                && ServingUnitFormatter.clean(old.unit) == ServingUnitFormatter.clean(new.unit)
            return samePortion && !FoodTrustPresentation.isUserEntered(sourceName: old.source_name) ? new : old
        }
    }
}

/// What another tab asked Log to do. Tabs load when first opened, so Log may not exist yet: the request waits here
/// until Log is on screen to take it.
enum LogRequest: Equatable {
    case tool(LogToolLaunch)
    case repeatMeal(MealResponse)
    /// Put the cursor in the composer.
    case describe
}

final class LogHandoff {
    static let shared = LogHandoff()
    private var pending: LogRequest?

    func send(_ request: LogRequest) {
        pending = request
        NotificationCenter.default.post(name: .macroMeshLogRequested, object: nil)
    }

    func take() -> LogRequest? {
        defer { pending = nil }
        return pending
    }
}

struct NutritionLabelOCRResult: Equatable {
    let rawText: String
    let lines: [String]

    var hasUsableText: Bool { !lines.isEmpty }

    static func fromRecognizedText(_ recognizedText: [String]) -> NutritionLabelOCRResult {
        let lines = recognizedText
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression) }
            .filter { !$0.isEmpty }
        return NutritionLabelOCRResult(rawText: lines.joined(separator: "\n"), lines: lines)
    }
}

enum NutritionLabelManualEntryBuilder {
    static func build(
        foodName: String, calories: Double, protein: Double, carbs: Double, fat: Double,
        extractedText: String?, quantity: Double = 1, unit: String = "label",
        fiber: Double = 0, sugar: Double = 0, sodium: Double = 0
    ) -> MealRequestItem? {
        let cleanedName = foodName.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        guard !cleanedName.isEmpty,
              quantity.isFinite, quantity > 0, !unit.isEmpty,
              [calories, protein, carbs, fat, fiber, sugar, sodium].allSatisfy({ $0.isFinite && $0 >= 0 }) else {
            return nil
        }

        let cleanedText = extractedText?.trimmingCharacters(in: .whitespacesAndNewlines)
        let note: String
        if let cleanedText, !cleanedText.isEmpty {
            note = "Values verified manually against the label photo."
        } else {
            note = "Nutrition label values entered manually."
        }

        return MealRequestItem(
            food_name: cleanedName,
            quantity: quantity,
            unit: unit,
            calories: calories,
            protein: protein,
            carbs: carbs,
            fat: fat,
            fiber: fiber,
            sugar: sugar,
            sodium: sodium,
            notes: note,
            source_type: "AI_ESTIMATE",
            source_name: "Nutrition label manual entry",
            confidence_label: "User-entered",
            is_trusted: false,
            catalog_food_id: nil
        )
    }
}

enum AIMealLoggingConsent: String {
    case undecided, granted, denied

    static let storageKey = "macroMesh.aiMealLoggingConsent"
    static let disclosure = "With AI logging on, MacroMesh sends OpenAI what you type in Log and Food Search, your current meal, recent and favorite meals, food preferences, and the calories and protein you have left today. OpenAI uses this to identify foods and portions. Without it you can still use search, barcodes, nutrition labels and Quick Add."

    var canSend: Bool { self == .granted }
    var shouldAsk: Bool { self == .undecided }
}

enum LogActionSheet: Identifiable {
    case foodSearch
    /// "Not right?" on a food in review: search opens on its name and the pick takes its place.
    case replaceFood(name: String)
    case barcode(prefersCamera: Bool)
    case quickAdd(barcode: String?)
    case customFood(barcode: String?, name: String? = nil)
    case aiConsent
    case nutritionLabel(barcode: String? = nil)
    case restaurantMenu

    var id: String {
        switch self {
        case .foodSearch: return "food-search"
        case .replaceFood(let name): return "replace-food-\(name)"
        case .barcode(let prefersCamera): return prefersCamera ? "barcode-camera" : "barcode-manual"
        case .quickAdd(let barcode): return "quick-add-\(barcode ?? "none")"
        case .customFood(let barcode, let name): return "custom-food-\(barcode ?? name ?? "none")"
        case .aiConsent: return "ai-consent"
        case .nutritionLabel(let barcode): return "nutrition-label-\(barcode ?? "none")"
        case .restaurantMenu: return "restaurant-menu"
        }
    }
}

enum LogToolLaunch: String, CaseIterable, Equatable {
    case foodSearch
    case barcodeManual
    case barcodeCamera
    case quickAdd
    case customFood
    case nutritionLabel

    var sheet: LogActionSheet {
        switch self {
        case .foodSearch: return .foodSearch
        case .barcodeManual: return .barcode(prefersCamera: false)
        case .barcodeCamera: return .barcode(prefersCamera: true)
        case .quickAdd: return .quickAdd(barcode: nil)
        case .customFood: return .customFood(barcode: nil)
        case .nutritionLabel: return .nutritionLabel()
        }
    }
}

enum LogToolCatalog {
    static let foodToolTitles = ["Food Search", "Enter Barcode", "Quick Add", "Custom Food"]
    static let cameraToolTitles = ["Scan Barcode", "Scan Label", "Scan Menu"]
    static var allTitles: [String] { foodToolTitles + cameraToolTitles }
}

private struct RecentSavedMealSnapshot {
    let id: String?
    let signature: String
    let savedAt: Date
    let items: [MealRequestItem]

    var canUndo: Bool {
        Date().timeIntervalSince(savedAt) <= 120
    }
}

struct LearnedMealSuggestion: Identifiable, Equatable {
    let id: String
    let item: MealRequestItem
    let title: String
    let detail: String
}

enum LearnedMealSuggestionBuilder {
    private struct Candidate {
        var item: MealRequestItem
        var score: Int
        var occurrences: Int
    }

    static func build(
        currentItems: [MealItem],
        favoriteMeals: [ReusableMealSummary],
        recentMeals: [ReusableMealSummary]
    ) -> LearnedMealSuggestion? {
        let currentNames = currentItems.map { normalize($0.name) }.filter { !$0.isEmpty }
        guard !currentNames.isEmpty else { return nil }

        var candidates: [String: Candidate] = [:]
        addCandidates(from: favoriteMeals, weight: 3, currentNames: currentNames, candidates: &candidates)
        addCandidates(from: recentMeals, weight: 1, currentNames: currentNames, candidates: &candidates)

        guard let best = candidates.values.sorted(by: {
            $0.score > $1.score || ($0.score == $1.score && $0.item.food_name < $1.item.food_name)
        }).first else { return nil }

        let key = "\(normalize(best.item.food_name)):\(best.item.quantity):\(best.item.unit.lowercased())"
        return LearnedMealSuggestion(
            id: key,
            item: best.item,
            title: "Add \(best.item.food_name)?",
            detail: best.occurrences > 1 ? "You often log these together." : "You logged these together before."
        )
    }

    private static func addCandidates(
        from meals: [ReusableMealSummary],
        weight: Int,
        currentNames: [String],
        candidates: inout [String: Candidate]
    ) {
        for meal in meals {
            guard let items = meal.items, items.contains(where: { item in
                currentNames.contains(where: { identitiesMatch($0, normalize(item.food_name)) })
            }) else { continue }

            for item in items {
                let identity = normalize(item.food_name)
                guard !identity.isEmpty,
                      !currentNames.contains(where: { identitiesMatch($0, identity) }),
                      item.is_trusted != false,
                      item.source_type != "AI_ESTIMATE" else { continue }

                var candidate = candidates[identity] ?? Candidate(item: item, score: 0, occurrences: 0)
                candidate.score += weight
                candidate.occurrences += 1
                candidates[identity] = candidate
            }
        }
    }

    private static func identitiesMatch(_ left: String, _ right: String) -> Bool {
        left == right || (left.count >= 5 && right.count >= 5 && (left.contains(right) || right.contains(left)))
    }

    private static func normalize(_ value: String) -> String {
        value
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current)
            .lowercased()
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

struct LogChatView: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.requestReview) private var requestReview
    @AppStorage(OnboardingState.exampleKey) private var showSetupExamples = false
    @State private var reviewSource = MealUsageSource.chat
    @State private var initialReviewItems: [MealRequestItem] = []
    @EnvironmentObject private var sessionStore: SessionStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var showFavorites = false
    @State private var replyPreviews: [Int: String] = [:]
    @State private var messages: [MealAssistantTranscriptMessage] = []
    @State private var choice: MealFoodChoice?
    @State private var choiceIndex: Int?
    @State private var inputText = ""
    @State private var isLoading = false
    @State private var activeMealAssistantRequestID: UUID?
    @State private var error: String?
    @State private var retryMessage: String?
    @State private var assistantState = MealAssistantState()
    @State private var selectedMealType = MealAssistantClientLogic.defaultMealType()
    // Set when the person picks a meal type for the meal they're about to log; otherwise it follows the clock.
    @State private var mealTypePickedByUser = false
    @State private var favoriteMeals: [ReusableMealSummary] = []
    @State private var recentMeals: [ReusableMealSummary] = []
    @State private var quickActionMessage: String?
    @State private var activeSheet: LogActionSheet?
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @State private var dismissedSuggestionID: String?

    @State private var reviewItems: [MealItem] = []
    @State private var showReviewCard = false
    @State private var isSavingRecipe = false
    @State private var recipeStatus: String?
    @State private var isSavingMeal = false
    @State private var isDeletingRecentSavedMeal = false
    @State private var recentSavedMeal: RecentSavedMealSnapshot?
    @State private var foodReportMeal: RecentSavedMealSnapshot?
    /// The food being replaced, kept while the person moves from search to a label, barcode or Quick Add.
    @State private var replacingItemID: MealItem.ID?
    @State private var isOnScreen = false
    /// Changes with each new meal, so a slow reply for the last meal can't add food to the next one.
    @State private var reviewSessionID = UUID()
    /// The last meal was saved or dropped, so offer meals to repeat again.
    @State private var finishedMeal = false
    /// Meals left in review when the person started another one, newest last.
    @State private var unsavedMeals: [UnsavedMeal] = []
    @State private var restoredMeals = false
    @State private var reviewStartedAt = Date()
    /// The last day Log was in use. A new day starts with a clean chat.
    @State private var chatDay = Date()
    @State private var saveError: String? = nil
    @State private var saveAttempt: MealSaveAttempt?
    /// Set once the keyboard has stopped moving, as in `FirstRunSetup`.
    @State private var keyboardShown = false
    @FocusState private var mealInputFocused: Bool
    private let stabilityReporter = ConsoleStabilityReporter()
    private let ownerID: String?
    private let showingOnboarding: Bool
    /// Passes false when another meal is waiting for review, so the person stays in Log.
    private let onMealSaved: (_ opensToday: Bool) -> Void
    private let bottomAnchorID = "meal-log-bottom-anchor"
    private let typingAnchorID = "meal-log-typing"
    private let reviewCardAnchorID = "meal-review-card-anchor"
    private let reviewSaveErrorAnchorID = "meal-review-save-error-anchor"
    init(
        previewMessages: [MealAssistantTranscriptMessage] = [],
        previewReviewItems: [MealItem] = [],
        previewMealType: String? = nil,
        ownerID: String? = nil,
        showingOnboarding: Bool = false,
        onMealSaved: @escaping (_ opensToday: Bool) -> Void = { _ in }
    ) {
        _messages = State(initialValue: previewMessages)
        _reviewItems = State(initialValue: previewReviewItems)
        _showReviewCard = State(initialValue: !previewReviewItems.isEmpty)
        _selectedMealType = State(initialValue: previewMealType ?? MealAssistantClientLogic.defaultMealType())
        self.ownerID = ownerID
        self.showingOnboarding = showingOnboarding
        self.onMealSaved = onMealSaved
    }

    // Keep the transcript intact for follow-ups, but show the latest answer with its estimate.
    private var reviewReplyIndex: Int? {
        guard choice == nil, showReviewCard, !isLoading, !reviewItems.isEmpty,
              let index = messages.indices.last, messages[index].role == "assistant" else { return nil }
        return index
    }

    var body: some View {
        NavigationView {
            ZStack {
                MacroMeshTokens.background.ignoresSafeArea()
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            OfflineStatusBanner()
                            if messages.isEmpty && !showReviewCard {
                                logStart
                                NutritionDisclaimerView()
                            }
                            ForEach(Array(messages.enumerated()), id: \.offset) { index, msg in
                                if index != reviewReplyIndex {
                                    ChatBubble(role: msg.role, text: replyPreviews[index] ?? msg.text)
                                        .id(index)
                                    if let active = choice, choiceIndex == index, index == messages.indices.last, msg.role == "assistant" {
                                        MealChoiceButtons(options: active.options) { option in
                                            guard !isLoading, !isSavingMeal,
                                                  let text = MealFoodChoice.take(option, from: &choice) else { return }
                                            inputText = text
                                            sendMessage()
                                        } other: {
                                            choice = nil
                                            mealInputFocused = true
                                        }
                                        .disabled(isLoading || isSavingMeal)
                                    }
                                }
                            }
                            if isLoading && !showReviewCard {
                                AssistantTypingCard()
                                    .id(typingAnchorID)
                            }
                            if finishedMeal && !messages.isEmpty && !showReviewCard && !isLoading {
                                quickRepeatSection
                            }
                            if showReviewCard {
                                // One anchor for the totals and the card, so opening the review at a large
                                // text size scrolls the meal total into view instead of under the title.
                                VStack(alignment: .leading, spacing: 14) {
                                    if dynamicTypeSize.isAccessibilitySize, !reviewItems.isEmpty {
                                        MealReviewTotals(items: reviewItems, countsToday: saveDate == nil)
                                    }
                                    MealReviewCard(
                                        items: $reviewItems,
                                        onFindExact: { item in
                                            replacingItemID = item.id
                                            activeSheet = .replaceFood(name: item.name)
                                        },
                                        reply: reviewReplyIndex.map { replyPreviews[$0] ?? messages[$0].text }
                                    )
                                        .disabled(isSavingMeal || isLoading)
                                        .onChange(of: reviewItems) { _, nextItems in
                                            syncActiveMealItems(nextItems)
                                        }
                                }
                                .id(reviewCardAnchorID)
                                HStack {
                                    Spacer(minLength: 4)
                                    Button(isSavingRecipe ? "Adding to Favorites…" : "Add to Favorites", action: saveRecipe)
                                    .buttonStyle(TextButtonStyle())
                                    .disabled(isSavingRecipe || isSavingMeal || isLoading || hasUnsentText || reviewItems.isEmpty)
                                }
                                .font(.mm(.subheadline))
                                .tint(MacroMeshTokens.accent)
                                if let recipeStatus {
                                    Text(recipeStatus)
                                        .spoken(recipeStatus)
                                        .font(.mm(.caption))
                                        .foregroundColor(MacroMeshTheme.muted)
                                }
                                if let saveError {
                                    InlineRecoveryCard(message: saveError) { saveMeal(items: reviewItems) }
                                        .disabled(hasUnsentText || isLoading || isSavingMeal)
                                        .id(reviewSaveErrorAnchorID)
                                }
                                if !isLoading && !isSavingMeal, let suggestion = learnedSuggestion {
                                    LearnedMealSuggestionCard(
                                        suggestion: suggestion,
                                        onAdd: { addLearnedSuggestion(suggestion) },
                                        onDismiss: { dismissedSuggestionID = suggestion.id }
                                    )
                                }
                            }
                            ForEach(unsavedMeals.reversed()) { meal in
                                UnsavedMealCard(meal: meal) { openUnsavedMeal(meal) }
                                    .disabled(isLoading || isSavingMeal)
                            }
                            if let meal = recentSavedMeal,
                               let mealID = meal.id, !mealID.hasPrefix("local-"), !meal.items.isEmpty {
                                Button("Report a wrong food") { foodReportMeal = meal }
                                    .font(.mm(.caption))
                                    .buttonStyle(TextButtonStyle())
                            }
                            if let error, !showReviewCard || saveError == nil {
                                InlineRecoveryCard(message: error, retry: retryFailedMessage)
                                    .disabled(isSavingMeal || (hasUnsentText && inputText.trimmingCharacters(in: .whitespacesAndNewlines) != retryMessage))
                            }
                            Color.clear
                                .frame(height: 1)
                                .id(bottomAnchorID)
                        }
                        .padding(.horizontal, MacroMeshTokens.margin)
                        .padding(.top, 12)
                        .padding(.bottom, 12)
                    }
                    .hardTopScrollEdge()
                    .task(id: scrollTarget) {
                        let target = scrollTarget
                        await Task.yield()
                        guard !Task.isCancelled, target == scrollTarget else { return }
                        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                            scroll(to: target, using: proxy)
                        }
                    }
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        VStack(spacing: MacroMeshTokens.Space.xs) {
                            if showsSaveBar {
                                Hairline()
                                if !dynamicTypeSize.isAccessibilitySize {
                                    MealReviewTotals(items: reviewItems, showsMacros: !keyboardShown, countsToday: saveDate == nil)
                                        .padding(.horizontal, MacroMeshTokens.margin)
                                        .padding(.top, 4)
                                }
                                if hasUnsentText && !isSavingMeal {
                                    Text("Send or clear your message to save this meal.")
                                        .font(.mm(.footnote))
                                        .foregroundStyle(MacroMeshTokens.textSecondary)
                                }
                                saveMealBar
                            }
                            // Without a session the composer is off, so say why and how to turn it back on.
                            if let banner = sessionStore.state.banner, sessionStore.state.isActionBlocked,
                               !sessionStore.state.isPreparingSession {
                                SessionBannerView(model: banner, onRetry: sessionStore.refresh)
                                    .padding(.horizontal, MacroMeshTokens.margin)
                                    .padding(.top, MacroMeshTokens.Space.xs)
                            }
                            composer.disabled(isSavingMeal)
                        }
                        .background(MacroMeshTokens.background.ignoresSafeArea(edges: .bottom))
                    }
                }
            }
            .navigationTitle("Log")
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar(mealInputFocused ? .hidden : .visible, for: .tabBar)
            .toolbar {
                if mealInputFocused {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Done") { mealInputFocused = false }
                    }
                } else if showReviewCard && !isLoading {
                    ToolbarItem(placement: .principal) { mealPicker }
                    ToolbarItem(placement: .cancellationAction) {
                        Button {
                            discardActiveMeal()
                            openLastUnsavedMeal(after: "Dropped that meal.")
                        } label: {
                            Image(systemName: "xmark").font(.system(size: 16, weight: .semibold))
                        }
                            .disabled(isSavingMeal)
                            .accessibilityLabel("Cancel meal")
                            .accessibilityHint("Discards this meal without saving.")
                    }
                } else {
                    ToolbarItem(placement: .topBarLeading) { mealPicker }
                    if !showsSearchShortcut {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Food Search", systemImage: "magnifyingglass") { activeSheet = .foodSearch }
                                .disabled(isLoading)
                        }
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in keyboardShown = true }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in keyboardShown = false }
            .onAppear {
                isOnScreen = true
                restoreUnsavedMeals()
                startNewDayIfIdle()
                refreshDefaultMealTypeIfIdle()
                loadReusableMeals()
                if aiConsent != .denied { BackendService.wakeChat() }
                takeRequest()
            }
            .onDisappear { isOnScreen = false }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                startNewDayIfIdle()
                refreshDefaultMealTypeIfIdle()
            }
            .onChange(of: mealsToKeep) { _, meals in
                keep(meals)
            }
            .onChange(of: activeSheet?.id) { _, sheet in
                if sheet == nil { replacingItemID = nil }
            }
            .onChange(of: messages.count) { old, new in
                if new > old, isOnScreen { sayReply(at: new - 1) }
            }
            .onChange(of: inputText) { _, value in if !value.isEmpty { showSetupExamples = false } }
            .onReceive(NotificationCenter.default.publisher(for: .macroMeshLogRequested)) { _ in
                if isOnScreen { takeRequest() }
            }
            .sheet(isPresented: Binding(get: { foodReportMeal != nil }, set: { if !$0 { foodReportMeal = nil } })) {
                if let meal = foodReportMeal, let mealID = meal.id {
                    FoodReportSheet(mealID: mealID, items: meal.items) { foodReportMeal = nil }
                        .presentationDetents([.medium, .large])
                }
            }
            .sheet(item: $activeSheet) { sheet in
                switch sheet {
                case .foodSearch:
                    foodSearchSheet()
                case .replaceFood(let name):
                    foodSearchSheet(replacing: name)
                case .barcode(let prefersCamera):
                    BarcodeLookupSheet(prefersCamera: prefersCamera) { result in
                        // The lookup can finish after the person closed the sheet. Then they no longer want it.
                        guard activeSheet?.id == sheet.id else { return }
                        reviewSearchResult(result, source: .barcode, assistantText: "That barcode matches \(result.name).")
                    } onCreateCustomFood: { barcode in
                        activeSheet = .customFood(barcode: barcode)
                    } onQuickAdd: { barcode in
                        activeSheet = .quickAdd(barcode: barcode)
                    } onScanLabel: { barcode in
                        activeSheet = .nutritionLabel(barcode: barcode)
                    } onDescribeWithAI: { _ in
                        describe("")
                    }
                case .quickAdd(let barcode):
                    QuickAddSheet(barcode: barcode) { item in
                        beginReview(
                            items: [item],
                            mealType: selectedMealType,
                            confidenceScore: 0.72,
                            rawText: item.food_name,
                            sourceReusableMealId: nil,
                            source: .quickAdd,
                            assistantText: "Here’s what you entered."
                        )
                    }
                case .customFood(let barcode, let name):
                    CustomFoodEditorSheet(initialBarcode: barcode, initialName: name) { result in
                        // Saved either way; it only joins the meal when the sheet is still open.
                        loadReusableMeals()
                        guard activeSheet?.id == sheet.id else { return }
                        reviewSearchResult(result, source: .custom, assistantText: "Custom food saved. Add it to this meal?")
                    }
                case .aiConsent:
                    AIConsentSheet { allowed in
                        aiConsent = allowed ? .granted : .denied
                        Telemetry.shared.record(.consent, ["granted": .flag(allowed)])
                        activeSheet = nil
                    }
                case .nutritionLabel(let barcode):
                    NutritionLabelSheet(barcode: barcode) { item in
                        guard activeSheet?.id == sheet.id else { return }
                        beginReview(
                            items: [item],
                            mealType: selectedMealType,
                            confidenceScore: 0.95,
                            rawText: item.food_name,
                            sourceReusableMealId: nil,
                            source: .label,
                            assistantText: "Here’s what I read on the label."
                        )
                    } onQuickAdd: {
                        activeSheet = .quickAdd(barcode: barcode)
                    } onScanBarcode: {
                        activeSheet = .barcode(prefersCamera: true)
                    }
                case .restaurantMenu:
                    RestaurantMenuSheet { dish in
                        beginReview(
                            items: [dish.reviewItem],
                            mealType: selectedMealType,
                            confidenceScore: dish.isOfficial ? 0.9 : 0.55,
                            rawText: dish.name,
                            sourceReusableMealId: nil,
                            source: .restaurantMenu,
                            assistantText: dish.isOfficial
                                ? "\(dish.name) uses the restaurant’s numbers."
                                : "\(dish.name) is an estimate. Does the portion look right?"
                        )
                    }
                }
            }
        }
    }

    private func foodSearchSheet(replacing name: String? = nil) -> some View {
        FoodSearchSheet(
            onSelect: { reviewSearchResult($0, assistantText: "I found \($0.name).") },
            onQuickAdd: { activeSheet = .quickAdd(barcode: nil) },
            onCreateCustomFood: { activeSheet = .customFood(barcode: nil, name: $0) },
            onScanLabel: { activeSheet = .nutritionLabel() },
            onScanBarcode: { activeSheet = .barcode(prefersCamera: true) },
            onDescribeWithAI: { describe($0) },
            initialQuery: name ?? ""
        )
    }

    /// Moves to the composer. When a food is being replaced, the sentence says which one so only that food changes.
    private func describe(_ text: String) {
        let target = reviewItems.first { $0.id == replacingItemID }
        if let target {
            let sameFood = text.isEmpty || text.caseInsensitiveCompare(target.name) == .orderedSame
            inputText = "Change \(target.name) to " + (sameFood ? "" : text)
        } else {
            inputText = text
        }
        activeSheet = nil
        mealInputFocused = true
    }

    private func takeRequest() {
        guard let request = LogHandoff.shared.take() else { return }
        switch request {
        case .tool(let tool):
            guard !isLoading, !isSavingMeal else { return }
            // Let the tab finish appearing before a sheet covers it.
            DispatchQueue.main.async { activeSheet = tool.sheet }
        case .repeatMeal(let meal):
            repeatSavedMeal(meal)
        case .describe:
            guard !isLoading, !showReviewCard, aiConsent != .denied else { return }
            // The field can't take focus until the tab has finished appearing.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                if isOnScreen, activeSheet == nil { mealInputFocused = true }
            }
        }
    }

    private var logStart: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What did you have?")
                .font(.mm(size: 26, .bold, relativeTo: .title))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if showSetupExamples && inputText.isEmpty && aiConsent != .denied {
                setupExamples
            }
            quickRepeatSection
        }
    }

    private var setupExamples: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Try an example").font(.mm(.headline))
                Spacer()
                Button("Dismiss") { showSetupExamples = false }
                    .font(.mm(.subheadline))
                    .buttonStyle(TextButtonStyle())
            }
            ForEach(["2 eggs and toast", "Chipotle chicken bowl", "Greek yogurt with berries"], id: \.self) { example in
                Divider()
                Button {
                    showSetupExamples = false
                    inputText = example
                    mealInputFocused = true
                } label: {
                    HStack {
                        Text(example)
                        Spacer()
                        Image(systemName: "arrow.up.left").accessibilityHidden(true)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
            }
        }
        .tint(MacroMeshTokens.accent)
    }

    private var mealPicker: some View {
        Menu {
            mealTypeChoices
        } label: {
            HStack(spacing: 4) {
                Text(selectedMealType.capitalized)
                Image(systemName: "chevron.down").font(.mm(.caption2))
            }
            .font(.mm(.headline))
            .foregroundStyle(MacroMeshTokens.textPrimary)
            .frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("Meal type")
        .accessibilityValue(selectedMealType.capitalized)
        .disabled(isLoading || isSavingMeal)
    }

    /// Short enough to be read whole at the largest text sizes.
    private var composerPrompt: LocalizedStringKey {
        if dynamicTypeSize.isAccessibilitySize { return showReviewCard ? "Edit meal" : "Add food" }
        return showReviewCard ? "Tell me what to change" : "Describe what you ate"
    }

    private var composer: some View {
        HStack(spacing: 4) {
            compactTools
            if aiConsent == .denied {
                Button("Log without AI") { activeSheet = .foodSearch }
                    .buttonStyle(PrimaryCTAButtonStyle())
            } else {
                TextField(
                    logTitle: sessionStore.state.isPreparingSession ? "Setting up guest session…" : composerPrompt,
                    text: $inputText
                )
                    .textFieldStyle(.plain)
                    .font(dynamicTypeSize.isAccessibilitySize ? .mm(.footnote) : .mm(.body))
                    .frame(minWidth: 0, maxWidth: .infinity, minHeight: 44)
                    .disabled(isLoading || sessionStore.state.isActionBlocked)
                    .focused($mealInputFocused)
                    .submitLabel(.send)
                    .onSubmit { sendMessage() }
                    .accessibilityLabel("Meal description")
                Button { sendMessage() } label: {
                    Group {
                        if isLoading {
                            ProgressView().tint(MacroMeshTokens.onAccent)
                        } else {
                            Image(systemName: "arrow.up")
                        }
                    }
                        .font(.mm(.body, .semibold))
                        .frame(width: 34, height: 34)
                        .foregroundStyle(MacroMeshTokens.onAccent)
                        .background(MacroMeshTokens.accent, in: Circle())
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .opacity(composerSendDisabled ? 0.4 : 1)
                }
                .buttonStyle(.plain)
                .disabled(composerSendDisabled)
                .accessibilityLabel(isLoading ? "Updating meal" : "Send meal description")
            }
        }
        .padding(4)
        .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
        .padding(.horizontal, MacroMeshTokens.margin)
        .padding(.vertical, 10)
    }

    private var showsSaveBar: Bool {
        showReviewCard && !isLoading && !mealInputFocused && !reviewItems.isEmpty
    }

    private var saveMealDisabled: Bool {
        isSavingMeal || isLoading || hasUnsentText || reviewItems.isEmpty
    }

    // The one primary action on review: always in the same place, just above the composer.
    private var saveMealBar: some View {
        let total = reviewItems.reduce(0) { $0 + $1.calories }
        return Button {
            saveMeal(items: reviewItems)
        } label: {
            HStack(spacing: MacroMeshTokens.Space.xs) {
                if isSavingMeal {
                    ProgressView().tint(MacroMeshTokens.onAccent)
                    Text("Saving…")
                } else {
                    Text(saveDate == nil ? "Save \(selectedMealType)"
                        : "Save \(selectedMealType) to \(saveDayName)")
                }
            }
            .font(.mm(.headline))
            .foregroundStyle(MacroMeshTokens.onAccent)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(MacroMeshTokens.accent, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
            .opacity(saveMealDisabled && !isSavingMeal ? 0.45 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(saveMealDisabled)
        .accessibilityLabel(saveDate == nil ? "Save meal" : "Save meal to \(saveDayName)")
        .accessibilityValue("\(total.displayWhole) calories")
        .accessibilityHint(hasUnsentText ? "Send or clear your change first." : "")
        .padding(.horizontal, MacroMeshTokens.margin)
    }

    private var hasUnsentText: Bool {
        !inputText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var composerSendDisabled: Bool {
        isLoading || isSavingMeal || sessionStore.state.isActionBlocked || !hasUnsentText
    }

    private var mealTypeChoices: some View {
        ForEach(["breakfast", "lunch", "dinner", "snack"], id: \.self) { mealType in
            Button {
                selectMealType(mealType)
            } label: {
                if mealType == selectedMealType {
                    Label(mealType.capitalized, systemImage: "checkmark")
                } else {
                    Text(mealType.capitalized)
                }
            }
            .accessibilityLabel("Set meal type to \(mealType)")
        }
    }

    @ViewBuilder
    private var moreFoodTools: some View {
        Button(LogToolCatalog.foodToolTitles[1], systemImage: "barcode") {
            activeSheet = .barcode(prefersCamera: false)
        }
        Button(LogToolCatalog.foodToolTitles[2], systemImage: "plus.circle") {
            activeSheet = .quickAdd(barcode: nil)
        }
        Button(LogToolCatalog.foodToolTitles[3], systemImage: "fork.knife") {
            activeSheet = .customFood(barcode: nil)
        }
        Button(LogToolCatalog.cameraToolTitles[2], systemImage: "menucard") {
            activeSheet = .restaurantMenu
        }
    }

    private var compactTools: some View {
        Menu {
            Menu(selectedMealType.capitalized) { mealTypeChoices }
            Button(LogToolCatalog.foodToolTitles[0], systemImage: "magnifyingglass") {
                activeSheet = .foodSearch
            }
            Button(LogToolCatalog.cameraToolTitles[0], systemImage: "barcode.viewfinder") {
                activeSheet = .barcode(prefersCamera: true)
            }
            Button(LogToolCatalog.cameraToolTitles[1], systemImage: "camera") {
                activeSheet = .nutritionLabel()
            }
            moreFoodTools
        } label: {
            LogActionGlyph(icon: "plus")
        }
        .accessibilityLabel(mealInputFocused ? "Meal type and food tools" : "More food tools")
        .disabled(isLoading)
    }

    private func selectMealType(_ mealType: String) {
        selectedMealType = mealType
        mealTypePickedByUser = true
        assistantState = MealAssistantClientLogic.applyingMealType(mealType, to: assistantState)
    }

    private var showsSearchShortcut: Bool {
        messages.isEmpty && !showReviewCard && recentMeals.isEmpty && favoriteMeals.isEmpty
            && (!showSetupExamples || aiConsent == .denied)
    }

    private var quickRepeatSection: some View {
        let hasBoth = !recentMeals.isEmpty && !favoriteMeals.isEmpty
        let favorites = recentMeals.isEmpty || (hasBoth && showFavorites)
        let meals = favorites ? favoriteMeals : recentMeals
        return VStack(alignment: .leading, spacing: 8) {
            if !meals.isEmpty {
                if hasBoth {
                    Picker("Repeat a meal", selection: $showFavorites) {
                        Text("Recent").tag(false)
                        Text("Favorites").tag(true)
                    }
                    .pickerStyle(.segmented)
                } else {
                    Text(favorites ? "Favorites" : "Recently logged").font(.mm(.headline))
                }
                ForEach(meals.prefix(mealInputFocused ? 2 : messages.isEmpty ? 8 : 4)) { meal in
                    QuickRepeatMealButton(meal: meal) {
                        reviewReusableMeal(meal, label: favorites ? "favorite" : "recent")
                    }
                    .disabled(isLoading || isSavingMeal)
                }
            } else if showsSearchShortcut {
                Button {
                    activeSheet = .foodSearch
                } label: {
                    Label("Search foods", systemImage: "magnifyingglass")
                        .font(.mm(.subheadline, .medium))
                        .frame(minHeight: 44)
                }
                .accessibilityLabel("Food Search")
                .tint(MacroMeshTokens.accent)
            }
            if let quickActionMessage {
                Text(quickActionMessage)
                    .spoken(quickActionMessage)
                    .font(.mm(.caption))
                    .foregroundColor(MacroMeshTheme.primaryDark)
            }
        }
    }

    private var learnedSuggestion: LearnedMealSuggestion? {
        let suggestion = LearnedMealSuggestionBuilder.build(
            currentItems: reviewItems,
            favoriteMeals: favoriteMeals,
            recentMeals: recentMeals
        )
        return suggestion?.id == dismissedSuggestionID ? nil : suggestion
    }

    private func addLearnedSuggestion(_ suggestion: LearnedMealSuggestion) {
        let normalizedName = suggestion.item.food_name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !reviewItems.contains(where: {
            $0.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == normalizedName
        }) else {
            dismissedSuggestionID = suggestion.id
            return
        }

        // Hide the card now: a second tap must not add the food twice.
        dismissedSuggestionID = suggestion.id
        let reviewID = reviewSessionID
        BackendService.revalidateFoods(
            origin: "suggestion",
            mealType: selectedMealType,
            items: [suggestion.item]
        ) { result in
            DispatchQueue.main.async {
                let refreshedItem: MealRequestItem
                switch result {
                case .success(let response):
                    refreshedItem = response.items.first ?? suggestion.item
                case .failure:
                    refreshedItem = suggestion.item
                }
                // The meal may have been saved or cancelled while this loaded.
                guard reviewID == reviewSessionID, showReviewCard, !isSavingMeal else { return }
                reviewItems.append(MealItem(from: refreshedItem))
                syncActiveMealItems(reviewItems)
                UIAccessibility.post(notification: .announcement, argument: "Added \(refreshedItem.food_name) to meal review")
            }
        }
    }

    /// A food picked while a meal is in review joins that meal, or takes the place of the food being replaced.
    /// It never starts over: the foods already there have not been saved anywhere.
    private func extendReview(with items: [MealRequestItem], rawText: String, confidenceScore: Double) {
        let added = items.map(MealItem.init(from:))
        guard !added.isEmpty else { return }
        let replaced = reviewItems.first { $0.id == replacingItemID }
        reviewItems = MealReviewMerge.merge(added, into: reviewItems, replacing: replacingItemID)
        syncActiveMealItems(reviewItems)
        assistantState.confidenceScore = min(assistantState.confidenceScore, min(max(confidenceScore, 0), 1))
        assistantState.currentMealText = replaced == nil
            ? [assistantState.currentMealText?.nilIfBlank, rawText].compactMap { $0 }.joined(separator: ", ")
            : reviewItems.map(\.name).joined(separator: ", ")
        saveError = nil
        error = nil
        let name = added.count == 1 ? added[0].name : "\(added.count) foods"
        let note = replaced.map { "Swapped \($0.name) for \(name)." } ?? "Added \(name) to this meal."
        messages.append(MealAssistantTranscriptMessage(role: "assistant", text: note))
        if replaced != nil { Telemetry.shared.record(.corrected, ["kind": .text("food")]) }
        activeSheet = nil
    }

    private func reviewSearchResult(_ result: FoodSearchResult, source: MealUsageSource = .search, assistantText: String) {
        beginReview(
            items: result.reviewItems,
            // Search and barcode results always say "snack". The meal the person is logging is the one in the picker.
            mealType: selectedMealType,
            confidenceScore: result.confidenceScore,
            rawText: result.name,
            sourceReusableMealId: result.sourceReusableMealId,
            source: source,
            assistantText: assistantText
        )
    }

    private func beginReview(
        items: [MealRequestItem],
        mealType: String,
        confidenceScore: Double,
        rawText: String,
        sourceReusableMealId: String?,
        source: MealUsageSource,
        assistantText: String
    ) {
        if showReviewCard && !reviewItems.isEmpty {
            extendReview(with: items, rawText: rawText, confidenceScore: confidenceScore)
            return
        }
        reviewSessionID = UUID()
        finishedMeal = false
        let normalizedMealType = ["breakfast", "lunch", "dinner", "snack"].contains(mealType) ? mealType : selectedMealType
        selectedMealType = normalizedMealType
        assistantState = MealAssistantState()
        assistantState.mealType = normalizedMealType
        assistantState.confidenceScore = min(max(confidenceScore, 0), 1)
        assistantState.currentMealText = rawText
        assistantState.sourceReusableMealId = sourceReusableMealId
        reviewItems = items.map(MealItem.init(from:))
        dismissedSuggestionID = nil
        syncActiveMealItems(reviewItems)
        showReviewCard = !reviewItems.isEmpty
        saveError = nil
        error = nil
        quickActionMessage = nil
        messages.append(MealAssistantTranscriptMessage(role: "assistant", text: assistantText))
        if !reviewItems.isEmpty {
            recordReview(source: source)
        }
        activeSheet = nil
    }

    private func recordReview(source: MealUsageSource) {
        reviewSource = source
        reviewStartedAt = Date()
        initialReviewItems = reviewItems.map { $0.asMealRequestItem() }
        Telemetry.shared.record(.review, source.properties(count: reviewItems.count))
    }

    private func saveRecipe() {
        guard !isSavingRecipe, !reviewItems.isEmpty else { return }
        let request = FavoriteMealRequest(
            reusable_meal_id: nil,
            meal_type: selectedMealType,
            confidence_score: assistantState.confidenceScore,
            raw_text: assistantState.currentMealText ?? reviewItems.map(\.name).joined(separator: ", "),
            items: reviewItems.map { $0.asMealRequestItem() },
            servings: 1
        )
        isSavingRecipe = true
        recipeStatus = nil
        BackendService.saveFavoriteMeal(request: request) { result in
            DispatchQueue.main.async {
                isSavingRecipe = false
                switch result {
                case .success:
                    recipeStatus = "Added to Favorites."
                    loadReusableMeals()
                case .failure:
                    recipeStatus = "Couldn’t save that meal. Try again."
                }
            }
        }
    }

    private func reviewReusableMeal(_ meal: ReusableMealSummary, label: String) {
        guard !isLoading, !isSavingMeal else { return }
        guard let items = meal.items, !items.isEmpty else {
            quickActionMessage = "That \(label) item is missing details. Open History to review it first."
            return
        }
        isLoading = true
        reviewAgain(
            title: meal.title,
            rawText: meal.rawText ?? meal.title,
            mealType: meal.mealType,
            items: items,
            confidenceScore: meal.confidenceScore,
            origin: label == "favorite" ? "favorite" : "history",
            sourceReusableMealId: label == "favorite" ? meal.id : nil
        )
    }

    /// "Log again" on Today or History: the same foods and portions, ready to save.
    private func repeatSavedMeal(_ meal: MealResponse) {
        guard !isLoading, !isSavingMeal else { return }
        isLoading = true
        error = nil
        func review(_ full: MealResponse, _ items: [MealRequestItem]) {
            reviewAgain(
                title: full.displayTitle,
                rawText: full.displayTitle,
                mealType: full.normalizedMealType,
                items: items,
                confidenceScore: full.confidenceScore,
                origin: "history",
                sourceReusableMealId: nil
            )
        }
        if let items = meal.items, !items.isEmpty {
            review(meal, items)
            return
        }
        guard let id = meal.id else {
            isLoading = false
            inputText = MealPrefillBuilder.buildPrefill(meal: meal)
            return
        }
        BackendService.fetchSavedMeal(id: id) { result in
            DispatchQueue.main.async {
                if case .success(let found?) = result, let items = found.items, !items.isEmpty {
                    review(found, items)
                    return
                }
                isLoading = false
                if case .failure(let failure) = result { sessionStore.apply(failure) }
                // The foods could not be loaded, so leave the description ready to send instead.
                if inputText.isEmpty { inputText = MealPrefillBuilder.buildPrefill(meal: meal) }
            }
        }
    }

    /// Checks saved foods against today's database, then opens them for review. Call with `isLoading` set.
    private func reviewAgain(
        title: String,
        rawText: String,
        mealType: String,
        items: [MealRequestItem],
        confidenceScore: Double?,
        origin: String,
        sourceReusableMealId: String?
    ) {
        BackendService.revalidateFoods(origin: origin, mealType: mealType, items: items) { result in
            DispatchQueue.main.async {
                isLoading = false
                let fresh = try? result.get()
                let checked = fresh.map { RepeatedMeal.items(saved: items, checked: $0.items) }
                beginReview(
                    items: checked ?? items,
                    mealType: mealType,
                    confidenceScore: fresh?.confidenceScore ?? min(confidenceScore ?? 0.82, 0.7),
                    rawText: rawText,
                    sourceReusableMealId: sourceReusableMealId,
                    source: .repeatMeal,
                    assistantText: checked == nil
                        ? "I couldn’t check the database, so these are the numbers you saved before."
                        : "Here’s \(title) again."
                )
            }
        }
    }

    func sendMessage(retryText: String? = nil) {
        let isRetry = retryText != nil
        let trimmedInput = (retryText ?? inputText).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedInput.isEmpty else { return }
        // Works offline and for someone who said no to AI. Nothing leaves the phone.
        if !isLoading, let reply = MealAssistantClientLogic.crisisReply(to: trimmedInput) {
            messages.append(MealAssistantTranscriptMessage(role: "user", text: trimmedInput))
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: reply))
            inputText = ""
            mealInputFocused = false
            return
        }
        guard aiConsent.canSend else {
            mealInputFocused = false
            activeSheet = aiConsent.shouldAsk ? .aiConsent : .foodSearch
            return
        }
        guard !isLoading, !isSavingMeal else {
            stabilityReporter.record(.duplicateSubmissionBlocked(screen: "Log"))
            return
        }
        guard !sessionStore.state.isActionBlocked else {
            error = sessionStore.state.isPreparingSession ? "MacroMesh is still setting up your guest session. Please try again in a moment." : "Your session needs attention before logging. Tap Try again, then send your meal."
            return
        }
        let userMessage = String(trimmedInput.prefix(1000))
        if trimmedInput.count > 1000 {
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "I’ll use the first 1,000 characters. You can send the rest separately."))
        }
        choice = nil
        // Sending the restored text again is a retry too: do not show the same message twice.
        let alreadyShown = messages.last?.role == "user" && messages.last?.text == userMessage
        if !isRetry && !alreadyShown {
            messages.append(MealAssistantTranscriptMessage(role: "user", text: userMessage))
        }
        finishedMeal = false
        inputText = ""
        mealInputFocused = false

        if !isRetry, handleLocalCommand(userMessage) {
            return
        }

        if reviewItems.isEmpty {
            // A new meal: use the meal type they picked for it, or the one that fits the time of day.
            refreshDefaultMealTypeIfIdle()
        }

        let activeItems = reviewItems.map { $0.asMealRequestItem() }
        let startsNewDraft = choiceIndex == nil && !activeItems.isEmpty &&
            MealAssistantClientLogic.shouldStartNewMealDraft(message: userMessage, activeItems: activeItems)

        isLoading = true
        saveError = nil
        error = nil
        retryMessage = nil

        // The request carries the current message separately, including on retry.
        let conversationHistory = messages.last?.role == "user" && messages.last?.text == userMessage
            ? Array(messages.dropLast()) : messages
        var requestState = startsNewDraft
            // The picked meal type belongs to the meal being left.
            ? MealAssistantClientLogic.applyingMealType(MealAssistantClientLogic.defaultMealType(), to: MealAssistantState())
            : buildAssistantRequestState(for: userMessage)
        requestState.supportsDrafts = true
        let answersChoice = choiceIndex != nil
        choiceIndex = nil
        let req = MealAssistantRequest(
            message: userMessage,
            state: requestState,
            context: nil,
            conversationHistory: conversationHistory
        )
        let requestID = UUID()
        activeMealAssistantRequestID = requestID
        BackendService.sendMealAssistant(request: req, consent: aiConsent, requestID: requestID) { result in
            DispatchQueue.main.async {
                guard MealAssistantClientLogic.shouldApplyResponse(
                    requestID: requestID,
                    activeRequestID: activeMealAssistantRequestID
                ) else {
                    return
                }
                activeMealAssistantRequestID = nil
                isLoading = false
                switch result {
                case .success(let resp):
                    let activeItemsBeforeResponse = reviewItems.map { $0.asMealRequestItem() }
                    var authoritativeItems = MealAssistantClientLogic.authoritativeItems(
                        responseItems: resp.meal.items,
                        state: resp.next_state
                    )
                    let answeredItems = authoritativeItems
                    let mealTextBeforeResponse = assistantState.currentMealText
                    if !startsNewDraft && !answersChoice && !resp.next_state.saved {
                        authoritativeItems = MealAssistantClientLogic.itemsKeepingActiveMeal(
                            intent: resp.intent,
                            message: userMessage,
                            currentItems: activeItemsBeforeResponse,
                            responseItems: authoritativeItems
                        )
                    }
                    if let warning = MealAssistantClientLogic.foodMatchWarning(for: userMessage, items: authoritativeItems) {
                        error = warning
                        retryMessage = userMessage
                        return
                    }
                    let assistantReply = MealAssistantClientLogic.reconciledAssistantReply(
                        resp.assistant_reply,
                        responseItems: resp.meal.items,
                        authoritativeItems: authoritativeItems,
                        saved: resp.next_state.saved
                    )
                    if startsNewDraft {
                        guard !authoritativeItems.isEmpty || resp.food_choice != nil
                                || resp.clarification_question != nil || resp.next_state.saved else {
                            // Nothing was started, such as "what should I have for dinner?". Stay on this meal.
                            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: assistantReply))
                            return
                        }
                        setMealAside()
                    }
                    // Keep the original reply for follow-up requests.
                    choice = resp.food_choice
                    choiceIndex = choice == nil ? nil : messages.count
                    if choice == nil, !authoritativeItems.isEmpty, !resp.next_state.saved, resp.clarification_question == nil {
                        replyPreviews[messages.count] = LogReplyCopy.preview(assistantReply, intent: resp.intent)
                    }
                    messages.append(MealAssistantTranscriptMessage(role: "assistant", text: assistantReply))
                    if !startsNewDraft && MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: activeItemsBeforeResponse, responseItems: authoritativeItems, responseSaved: resp.next_state.saved, incomingUserMessage: userMessage) {
                        assistantState = resp.next_state
                        assistantState.draftId = nil
                        assistantState.draftVersion = nil
                        assistantState.currentMealItems = activeItemsBeforeResponse
                        selectedMealType = assistantState.mealType
                        showReviewCard = true
                        return
                    }
                    assistantState = resp.next_state
                    // Any kept foods are a local edit, so the server's draft no longer matches the meal.
                    assistantState.currentMealItems = answeredItems
                    if authoritativeItems.count > answeredItems.count {
                        assistantState.currentMealText = [mealTextBeforeResponse?.nilIfBlank, userMessage]
                            .compactMap { $0 }.joined(separator: ", ")
                    }
                    selectedMealType = assistantState.mealType
                    reviewItems = authoritativeItems.map(MealItem.init(from:))
                    if !reviewItems.isEmpty {
                        syncActiveMealItems(reviewItems)
                    }
                    showReviewCard = !reviewItems.isEmpty && resp.next_state.saved == false
                    if showReviewCard && (activeItemsBeforeResponse.isEmpty || startsNewDraft) {
                        reviewSessionID = UUID()
                        recordReview(source: .chat)
                    }
                    if resp.next_state.saved {
                        mealTypePickedByUser = false
                        reviewItems.removeAll()
                        finishedMeal = true
                        NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                        openLastUnsavedMeal(after: nil)
                    }
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Log", message: err.localizedDescription))
                    retryMessage = userMessage
                    if inputText.isEmpty { inputText = userMessage }
                    error = RetryCopy.nonDestructiveFailure(action: "send that meal description", error: err)
                }
            }
        }
    }

    private func retryFailedMessage() {
        guard let retryMessage else { return }
        sendMessage(retryText: retryMessage)
    }

    private enum ScrollTarget: Equatable {
        case typing, saveFailure, failure
        case review(Int)
        case reply(Int), end(Int)
    }

    private var scrollTarget: ScrollTarget {
        if isLoading { return .typing }
        if showReviewCard && saveError != nil { return .saveFailure }
        if error != nil { return .failure }
        if showReviewCard {
            if reviewReplyIndex == nil, let index = messages.indices.last { return .reply(index) }
            return .review(messages.count)
        }
        return .end(messages.count)
    }

    private func scroll(to target: ScrollTarget, using proxy: ScrollViewProxy) {
        switch target {
        case .typing:
            proxy.scrollTo(typingAnchorID, anchor: showReviewCard ? .center : .bottom)
        case .saveFailure:
            proxy.scrollTo(reviewSaveErrorAnchorID, anchor: .center)
        case .reply(let index):
            proxy.scrollTo(index, anchor: .top)
        case .review:
            proxy.scrollTo(reviewCardAnchorID, anchor: .top)
        case .end(0):
            break
        case .end, .failure:
            proxy.scrollTo(bottomAnchorID, anchor: .bottom)
        }
    }

    private func buildAssistantRequestState(for userMessage: String) -> MealAssistantState {
        let typedState = MealAssistantClientLogic.applyingMealType(selectedMealType, to: assistantState)
        return MealAssistantClientLogic.buildRequestState(
            assistantState: typedState,
            currentMealItems: reviewItems.map { $0.asMealRequestItem() },
            incomingUserMessage: userMessage,
            fallbackMealType: selectedMealType
        )
    }

    private func loadReusableMeals() {
        BackendService.fetchReusableMeals { result in
            DispatchQueue.main.async {
                if case .success(let response) = result {
                    favoriteMeals = response.favoriteMeals
                    recentMeals = response.recentMeals
                }
            }
        }
    }

    private func handleLocalCommand(_ userMessage: String) -> Bool {
        let activeItems = reviewItems.map { $0.asMealRequestItem() }
        if activeItems.isEmpty && MealAssistantClientLogic.isRecentSavedMealUndoCommand(userMessage) {
            deleteRecentSavedMeal()
            return true
        }

        guard let command = MealAssistantClientLogic.detectLocalCommand(userMessage, hasActiveMeal: !activeItems.isEmpty) else {
            return false
        }

        switch command {
        case .discard:
            discardActiveMeal()
            if !openLastUnsavedMeal(after: "Dropped that meal.") {
                messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "Dropped that draft. What did you have instead?"))
            }
            return true
        case .startNewMeal:
            setMealAside()
            refreshDefaultMealTypeIfIdle()
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "Your last meal is still here, not saved yet. What else did you have?"))
            return true
        case .save:
            saveMeal(items: reviewItems)
            return true
        case .removeItem(let target):
            let nextItems = MealAssistantClientLogic.removingItems(matching: target, from: activeItems)
            guard nextItems.count < activeItems.count else {
                return false
            }
            reviewItems = nextItems.map(MealItem.init(from:))
            syncActiveMealItems(reviewItems)
            showReviewCard = !reviewItems.isEmpty
            let reply = reviewItems.isEmpty
                ? "Took out \(target). That was the last item."
                : "Took out \(target)."
            if reviewItems.isEmpty {
                resetAssistantDraft()
            }
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: reply))
            return true
        }
    }

    private func deleteRecentSavedMeal() {
        guard !isDeletingRecentSavedMeal else {
            stabilityReporter.record(.duplicateSubmissionBlocked(screen: "Log"))
            return
        }

        guard let snapshot = recentSavedMeal, snapshot.canUndo else {
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "I don’t have a recent saved meal to remove here. Open History if you need to delete an older entry."))
            return
        }

        guard let mealID = snapshot.id, !mealID.hasPrefix("local-") else {
            recentSavedMeal = nil
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "That local save can’t be removed from the server, but I won’t log it again."))
            return
        }

        isDeletingRecentSavedMeal = true
        saveError = nil
        BackendService.deleteMeal(id: mealID) { result in
            DispatchQueue.main.async {
                isDeletingRecentSavedMeal = false
                switch result {
                case .success:
                    recentSavedMeal = nil
                    MealReminderScheduler.shared.didDelete(id: mealID)
                    Telemetry.shared.record(.corrected, ["kind": .text("delete")])
                    MealRatingPrompt.recordCorrection()
                    assistantState = MealAssistantState()
                    reviewItems.removeAll()
                    showReviewCard = false
                    messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "Deleted that saved meal. What would you like to log instead?"))
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                    loadReusableMeals()
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Log", message: err.localizedDescription))
                    messages.append(MealAssistantTranscriptMessage(role: "assistant", text: RetryCopy.nonDestructiveFailure(action: "delete that saved meal", error: err)))
                }
            }
        }
    }

    private func syncActiveMealItems(_ items: [MealItem]) {
        let updated = items.map { $0.asMealRequestItem() }
        if updated.map(\.id) != assistantState.currentMealItems.map(\.id)
            || updated.map(\.calories) != assistantState.currentMealItems.map(\.calories) {
            assistantState.draftItemsEdited = true
            choice = nil
            choiceIndex = nil
        }
        assistantState.currentMealItems = updated
        assistantState.saved = false
        if !items.isEmpty {
            assistantState.activeMode = "logging_mode"
            assistantState.activeTopic = "meal"
        }
    }

    private func refreshDefaultMealTypeIfIdle() {
        guard reviewItems.isEmpty, !mealTypePickedByUser else { return }
        selectedMealType = MealAssistantClientLogic.defaultMealType()
    }

    /// After a night away, yesterday's chat and yesterday's picked meal type don't belong to today's first meal.
    private func startNewDayIfIdle() {
        guard !Calendar.current.isDateInToday(chatDay), !isLoading, !isSavingMeal,
              reviewItems.isEmpty, !hasUnsentText else { return }
        chatDay = Date()
        messages.removeAll()
        replyPreviews.removeAll()
        choice = nil
        choiceIndex = nil
        resetAssistantDraft()
        finishedMeal = false
        error = nil
    }

    private var saveDate: String? { MealSaveDay.date(startedAt: reviewStartedAt) }

    private var saveDayName: String {
        reviewStartedAt.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    private var mealInReview: UnsavedMeal? {
        guard !reviewItems.isEmpty else { return nil }
        return UnsavedMeal(
            id: reviewSessionID,
            items: reviewItems,
            mealType: selectedMealType,
            mealTypePickedByUser: mealTypePickedByUser,
            state: assistantState,
            source: reviewSource,
            initialItems: initialReviewItems,
            saveAttempt: saveAttempt,
            startedAt: reviewStartedAt
        )
    }

    private var mealsToKeep: [UnsavedMeal] {
        unsavedMeals + (showReviewCard ? [mealInReview].compactMap { $0 } : [])
    }

    private func keep(_ meals: [UnsavedMeal]) {
        if restoredMeals { UnsavedMealStore.shared.save(meals, owner: ownerID) }
    }

    /// Meals that were in review when the app was closed come back as cards.
    private func restoreUnsavedMeals() {
        guard !restoredMeals else { return }
        restoredMeals = true
        let known = Set(mealsToKeep.map(\.id))
        unsavedMeals.insert(contentsOf: UnsavedMealStore.shared.load(owner: ownerID).filter { !known.contains($0.id) }, at: 0)
    }

    private func discardActiveMeal() {
        if let id = assistantState.draftId { BackendService.discardDraft(id) }
        choice = nil
        choiceIndex = nil
        resetAssistantDraft()
        showReviewCard = false
        saveError = nil
        error = nil
    }

    /// Reads the newest reply to someone using VoiceOver, with the meal now waiting for review.
    private func sayReply(at index: Int) {
        guard messages.indices.contains(index), messages[index].role == "assistant" else { return }
        let reply = replyPreviews[index] ?? messages[index].text
        guard showReviewCard, !reviewItems.isEmpty else { return Spoken.say(reply) }
        let calories = reviewItems.reduce(0) { $0 + $1.calories }.displayWhole
        let foods = reviewItems.count == 1 ? "1 food" : "\(reviewItems.count) foods"
        Spoken.say("\(reply) \(foods) to review, about \(calories) calories.")
    }

    /// Leaves the meal in review for later. Nothing the person entered is lost, and nothing is saved for them.
    private func setMealAside() {
        guard let mealInReview else { return }
        unsavedMeals.append(mealInReview)
        UIAccessibility.post(notification: .announcement, argument: "Your \(selectedMealType) isn't saved yet. It stays in Log.")
        reviewSessionID = UUID()
        choice = nil
        choiceIndex = nil
        showReviewCard = false
        saveError = nil
        error = nil
        resetAssistantDraft()
        finishedMeal = false
    }

    private func openUnsavedMeal(_ meal: UnsavedMeal, after message: String? = nil) {
        guard unsavedMeals.contains(where: { $0.id == meal.id }) else { return }
        unsavedMeals.removeAll { $0.id == meal.id }
        setMealAside()
        reviewSessionID = meal.id
        reviewStartedAt = meal.startedAt
        finishedMeal = false
        choice = nil
        choiceIndex = nil
        saveError = nil
        error = nil
        retryMessage = nil
        recipeStatus = nil
        assistantState = meal.state
        assistantState.mealType = meal.mealType
        selectedMealType = meal.mealType
        mealTypePickedByUser = meal.mealTypePickedByUser
        reviewSource = meal.source
        initialReviewItems = meal.initialItems
        saveAttempt = meal.saveAttempt
        reviewItems = meal.items
        showReviewCard = true
        let status = meal.saveAttempt == nil ? "It isn't saved yet." : "It may not have saved, so check Today first."
        let note = [message, "Here's your \(meal.mealType) again. \(status)"].compactMap { $0 }.joined(separator: " ")
        messages.append(MealAssistantTranscriptMessage(role: "assistant", text: note))
    }

    /// Brings the waiting meal back once the current one is saved or dropped, so it can't be forgotten.
    @discardableResult
    private func openLastUnsavedMeal(after message: String?) -> Bool {
        guard let meal = unsavedMeals.last else { return false }
        openUnsavedMeal(meal, after: message)
        return true
    }

    private func resetAssistantDraft() {
        finishedMeal = true
        quickActionMessage = nil
        recipeStatus = nil
        mealTypePickedByUser = false
        saveAttempt = nil
        activeMealAssistantRequestID = nil
        assistantState = MealAssistantState()
        reviewItems.removeAll()
        retryMessage = nil
    }

    func saveMeal(items: [MealItem]) {
        guard !isLoading, !hasUnsentText else { return }
        let requestItems = items.map { $0.asMealRequestItem() }
        let saveSignature = MealAssistantClientLogic.saveSignature(for: requestItems)
        if let recentSavedMeal, recentSavedMeal.signature == saveSignature, abs(Date().timeIntervalSince(recentSavedMeal.savedAt)) <= 8 {
            stabilityReporter.record(.duplicateSubmissionBlocked(screen: "Meal review"))
            messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "That meal was already saved. Send the next one when you’re ready."))
            return
        }

        guard MealAssistantClientLogic.canAttemptSave(items: requestItems, isSaving: isSavingMeal) else {
            if isSavingMeal {
                stabilityReporter.record(.duplicateSubmissionBlocked(screen: "Meal review"))
            }
            return
        }
        let recovering = saveError != nil || error != nil
        isSavingMeal = true
        saveError = nil
        error = nil
        let pending = MealAssistantClientLogic.pendingSaveMetadata(from: assistantState)
        let key = pending.key ?? (saveAttempt?.signature == saveSignature ? saveAttempt?.key : nil) ?? UUID().uuidString
        saveAttempt = MealSaveAttempt(signature: saveSignature, key: key)
        // Write it down before sending: the app can be closed before the answer comes back.
        keep(mealsToKeep)
        let req = PostMealRequest(
            draftId: assistantState.draftId,
            meal_type: assistantState.mealType,
            confidence_score: assistantState.confidenceScore,
            raw_text: assistantState.currentMealText,
            source_reusable_meal_id: assistantState.sourceReusableMealId,
            pending_meal_id: pending.id,
            pending_meal_version: pending.version,
            idempotency_key: key,
            notes: nil,
            date: saveDate,
            items: requestItems
        )
        let source = reviewSource
        let edited = !initialReviewItems.isEmpty && initialReviewItems != requestItems
        BackendService.saveConfirmedMeal(request: req, onFailure: { category in
            DispatchQueue.main.async { Telemetry.shared.record(.saveFailed, ["category": .text(category)]) }
        }) { result in
            DispatchQueue.main.async {
                isSavingMeal = false
                switch result {
                case .success(let response):
                    saveAttempt = nil
                    showReviewCard = false
                    finishedMeal = true
                    quickActionMessage = nil
                    recipeStatus = nil
                    mealTypePickedByUser = false
                    reviewItems.removeAll()
                    assistantState = MealAssistantClientLogic.buildRequestState(
                        assistantState: assistantState,
                        currentMealItems: requestItems,
                        incomingUserMessage: assistantState.currentMealText ?? ""
                    )
                    assistantState = MealAssistantClientLogic.markPendingMealSaved(state: assistantState, items: requestItems)
                    recentSavedMeal = RecentSavedMealSnapshot(
                        id: response.meal?.id ?? response.existingMealId,
                        signature: saveSignature,
                        savedAt: Date(),
                        items: requestItems
                    )
                    let hasUnsavedMeal = openLastUnsavedMeal(after: "Meal saved.")
                    if !hasUnsavedMeal {
                        messages.append(MealAssistantTranscriptMessage(role: "assistant", text: "Meal saved."))
                    }
                    if let id = response.meal?.id ?? response.existingMealId, response.localOnly != true {
                        MealReminderScheduler.shared.didSave(type: response.meal?.mealType ?? req.meal_type,
                            id: id, date: response.meal?.localMealDate ?? Date())
                    }
                    if response.localOnly != true && (response.meal != nil || response.existingMealId != nil) {
                        Telemetry.shared.savedMeal(source: source, count: requestItems.count, edited: edited)
                        if MealRatingPrompt.successfulSave(onboarding: showingOnboarding,
                            recovering: recovering || response.existingMealId != nil, corrected: edited) {
                            Telemetry.shared.record(.reviewPrompt)
                            requestReview()
                        }
                    }
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                    // Leaving for Today can hold back this screen's own updates.
                    keep(mealsToKeep)
                    // Saving switches to Today, unless another meal still needs saving here.
                    onMealSaved(!hasUnsavedMeal)
                case .failure(let err):
                    sessionStore.apply(err)
                    stabilityReporter.record(.networkFailure(screen: "Meal review", message: err.localizedDescription))
                    saveError = "Your meal is still in review. \(err.localizedDescription)"
                }
            }
        }
    }
}

extension Double {
    var cleanServingQuantity: String {
        self == floor(self) ? String(Int(self)) : String(format: "%.1f", self)
    }
}

private enum LogChatPreviewFixtures {
    static let longRestaurantItem = MealItem(from: MealRequestItem(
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

    static let chatMessages = [
        MealAssistantTranscriptMessage(role: "user", text: "A subway meatball sandwich"),
        MealAssistantTranscriptMessage(role: "assistant", text: "I found the 6-inch Meatball Marinara.")
    ]
}

#Preview("Empty Log") {
    LogChatView()
        .environmentObject(SessionStore())
}

#Preview("Review Card") {
    LogChatView(
        previewMessages: LogChatPreviewFixtures.chatMessages,
        previewReviewItems: [LogChatPreviewFixtures.longRestaurantItem],
        previewMealType: "lunch"
    )
    .environmentObject(SessionStore())
}

#Preview("Small Review") {
    LogChatView(
        previewMessages: LogChatPreviewFixtures.chatMessages,
        previewReviewItems: [LogChatPreviewFixtures.longRestaurantItem],
        previewMealType: "lunch"
    )
    .environmentObject(SessionStore())
    .previewDevice("iPhone SE (3rd generation)")
}

private extension View {
    /// Keep chat text from showing through the navigation bar controls on iOS 26.
    @ViewBuilder
    func hardTopScrollEdge() -> some View {
        if #available(iOS 26, *) {
            scrollEdgeEffectStyle(.hard, for: .top)
        } else {
            self
        }
    }
}
