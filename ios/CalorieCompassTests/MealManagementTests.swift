// MealManagementTests.swift
// MacroMesh iOS — Phase 3C meal management coverage
import AVFoundation
import XCTest
import SwiftUI
import UIKit
@testable import CalorieCompass

final class SearchRequestTests: XCTestCase {
    func testRepeatedSearchNeedsAnErrorOrChangedQuery() {
        let query = "eggo  ".trimmingCharacters(in: .whitespacesAndNewlines)
        XCTAssertFalse(shouldRequestFoodSearch(query, submitted: "eggo", inFlight: nil, failed: false))
        XCTAssertFalse(shouldRequestFoodSearch(query, submitted: "eggo", inFlight: "eggo", failed: true))
        XCTAssertTrue(shouldRequestFoodSearch(query, submitted: "eggo", inFlight: nil, failed: true))
        XCTAssertTrue(shouldRequestFoodSearch("eggs", submitted: "eggo", inFlight: "eggo", failed: false))
    }
}

final class PendingReadTests: XCTestCase {
    func testSharesPendingReadButFetchesAgainAfterCompletion() {
        let reads = PendingRead<Result<Int, Error>>()
        var calls = 0
        var finish: ((Result<Int, Error>) -> Void)?
        var values: [Int] = []
        let start: (@escaping (Result<Int, Error>) -> Void) -> Void = { done in
            calls += 1
            finish = done
        }
        let receive: (Result<Int, Error>) -> Void = { values.append((try? $0.get()) ?? -1) }
        reads.run(key: "account-a", start: start, completion: receive)
        reads.run(key: "account-a", start: start, completion: receive)
        XCTAssertEqual(calls, 1)
        finish?(.success(8))
        XCTAssertEqual(values, [8, 8])
        reads.run(key: "account-a", start: start, completion: receive)
        XCTAssertEqual(calls, 2)
        finish?(.failure(NSError(domain: "test", code: 1)))
        reads.run(key: "account-a", start: start, completion: receive)
        XCTAssertEqual(calls, 3)
    }

    func testWriteInvalidationAndSeparateAccountsKeepTheirCallbacks() {
        let reads = PendingRead<Int>()
        var finishes: [(Int) -> Void] = []
        var values: [Int] = []
        let start: (@escaping (Int) -> Void) -> Void = { finishes.append($0) }
        reads.run(key: "a", start: start) { values.append($0) }
        reads.run(key: "b", start: start) { values.append($0) }
        reads.invalidate()
        reads.run(key: "a", start: start) { values.append($0) }
        XCTAssertEqual(finishes.count, 3)
        finishes[0](1)
        reads.run(key: "a", start: start) { values.append($0) }
        XCTAssertEqual(finishes.count, 3, "Old completion must not evict the replacement request")
        finishes[2](3)
        finishes[1](2)
        XCTAssertEqual(values, [1, 3, 3, 2])
    }
}

final class MealCountFocusTests: XCTestCase {
    func testCorrectionFocusRoundTripAndLegacyState() throws {
        let encoder = JSONEncoder()
        let decoder = JSONDecoder()
        var state = MealAssistantState()
        let legacy = try encoder.encode(state)
        XCTAssertNil(try decoder.decode(MealAssistantState.self, from: legacy).countFocus)

        state.countFocus = MealCountFocus(mealId: "pending", version: 4, index: 1, name: "Toast")
        let encoded = try encoder.encode(state)
        let decoded = try decoder.decode(MealAssistantState.self, from: encoded)
        XCTAssertEqual(decoded.countFocus, state.countFocus)
    }
}

final class MealReviewEditingTests: XCTestCase {
    private func food(_ name: String, quantity: Double = 1, unit: String = "serving", calories: Double = 100,
                      type: String? = "USDA", source: String? = "USDA FoodData Central") -> MealRequestItem {
        MealRequestItem(food_name: name, quantity: quantity, unit: unit, calories: calories, protein: 10, carbs: 10, fat: 2,
                        fiber: 0, sugar: 0, sodium: 0, notes: nil, source_type: type, source_name: source, confidence_label: nil)
    }

    private func milk(quantity: Double = 1, unit: String = "cup") -> MealItem {
        let nutrition = MealNutritionValues(calories: 150, protein: 8, carbs: 12, fat: 8, fiber: 0, sugar: 12, sodium: 100)
        var item = food("Milk", quantity: quantity, unit: unit, calories: 150)
        item.nutrition_basis = MealNutritionBasis(type: "serving", provider_quantity: 1, provider_unit: "cup",
                                                  provider_weight_grams: 244, scale_factor: 1, base_nutrition: nutrition)
        return MealItem(from: item)
    }

    func testFoodToolsAddToTheMealUnderReviewAndReplaceOnlyTheirTarget() {
        let toast = MealItem(from: food("Toast")), eggs = MealItem(from: food("Eggs")), coffee = MealItem(from: food("Coffee"))
        XCTAssertEqual(MealReviewMerge.merge([coffee], into: [toast, eggs], replacing: nil), [toast, eggs, coffee])
        XCTAssertEqual(MealReviewMerge.merge([coffee], into: [toast, eggs], replacing: toast.id), [coffee, eggs])
        // The food being replaced was removed meanwhile: keep both, lose nothing.
        XCTAssertEqual(MealReviewMerge.merge([coffee], into: [eggs], replacing: toast.id), [eggs, coffee])
        XCTAssertEqual(MealReviewMerge.merge([], into: [eggs], replacing: eggs.id), [eggs])
    }

    func testTypingAnotherFoodKeepsTheMealUnderReview() {
        let toast = [food("Toast")]
        for message in ["and a banana", "a coffee too", "one banana", "2 eggs", "chicken bowl", "with butter", "and yogurt for lunch"] {
            XCTAssertFalse(MealAssistantClientLogic.shouldStartNewMealDraft(message: message, activeItems: toast), message)
        }
        for message in ["for dinner i had steak", "new meal: pizza", "tonight i had pizza"] {
            XCTAssertTrue(MealAssistantClientLogic.shouldStartNewMealDraft(message: message, activeItems: toast), message)
        }
    }

    func testAnAnswerWithOnlyTheNewFoodDoesNotDropTheOldOnes() {
        func names(_ intent: String?, _ message: String, _ response: [MealRequestItem]) -> [String] {
            MealAssistantClientLogic.itemsKeepingActiveMeal(
                intent: intent, message: message, currentItems: [food("Toast")], responseItems: response).map(\.food_name)
        }
        XCTAssertEqual(names("new_food_item", "chicken bowl", [food("Chicken bowl")]), ["Toast", "Chicken bowl"])
        XCTAssertEqual(names("new_food_item", "chicken bowl", [food("Toast"), food("Chicken bowl")]), ["Toast", "Chicken bowl"])
        XCTAssertEqual(names("new_food_item", "actually it was a bagel", [food("Bagel")]), ["Bagel"])
        XCTAssertEqual(names("replace_item", "bagel", [food("Bagel")]), ["Bagel"])
        XCTAssertEqual(names("new_food_item", "chicken bowl", []), [])
    }

    func testLogAgainKeepsPortionsAndNumbersThePersonTyped() {
        let saved = [food("Rice", quantity: 2, unit: "cups", calories: 410), food("Chicken", quantity: 150, unit: "g", calories: 240),
                     food("Latte", unit: "entry", calories: 190, type: "AI_ESTIMATE", source: "Manual entry")]
        let checked = [food("Rice", quantity: 2, unit: "cup", calories: 412), food("Chicken", quantity: 1, unit: "breast", calories: 300),
                       food("Latte", unit: "entry", calories: 120)]
        XCTAssertEqual(RepeatedMeal.items(saved: saved, checked: checked).map(\.calories), [412, 240, 190])
        XCTAssertEqual(RepeatedMeal.items(saved: saved, checked: []), saved)
    }

    func testServingStepsSuitTheUnit() {
        XCTAssertEqual(MealItem(from: food("Rice", quantity: 150, unit: "g")).servingStep, 10)
        XCTAssertEqual(MealItem(from: food("Oil", quantity: 5, unit: "g")).servingStep, 1)
        XCTAssertEqual(MealItem(from: food("Rice", quantity: 1, unit: "cup")).servingStep, 0.5)
        XCTAssertEqual(MealItem(from: food("Rice", quantity: 0.5, unit: "cup")).servingStep, 0.25)
    }

    func testChangingTheUnitKeepsTheSameAmountOfFood() {
        var item = milk()
        XCTAssertEqual(item.availableUnits, ["cup", "g", "oz"])
        item.changeUnit(to: "g")
        XCTAssertEqual(item.unit, "g")
        XCTAssertEqual(item.quantity, 244)
        XCTAssertEqual(item.calories, 150, accuracy: 0.5)
        item.changeUnit(to: "cup")
        XCTAssertEqual(item.quantity, 1)
        XCTAssertEqual(item.calories, 150, accuracy: 0.5)

        var unknown = MealItem(from: food("Soup", unit: "bowl"))
        XCTAssertEqual(unknown.availableUnits, ["bowl"])
        unknown.changeUnit(to: "g")
        XCTAssertEqual(unknown.unit, "bowl", "Never relabel a serving when the conversion can't be proven")
    }

    func testNumbersThePersonEnteredSaySo() throws {
        let item = try XCTUnwrap(ManualQuickAddBuilder.build(name: " Latte ", calories: 190, protein: 0, carbs: 0, fat: 0, barcode: nil))
        XCTAssertEqual(item.food_name, "Latte")
        let trust = MealItem(from: item).trust
        XCTAssertEqual(trust.badge, "Estimated")
        XCTAssertEqual(trust.explanation, FoodTrustPresentation.userEnteredExplanation)
    }

    func testDecimalInputReadsCommasAndRejectsJunk() {
        let us = Locale(identifier: "en_US"), german = Locale(identifier: "de_DE")
        XCTAssertEqual(DecimalInput.parse("150.8", locale: us), 150.8)
        XCTAssertEqual(DecimalInput.parse("150,8", locale: german), 150.8)
        XCTAssertEqual(DecimalInput.parse("1,250", locale: us), 1250)
        XCTAssertEqual(DecimalInput.parse("1,250", locale: german), 1.25)
        XCTAssertEqual(DecimalInput.parse("0,125", locale: us), 0.125)
        XCTAssertEqual(DecimalInput.parse("1.", locale: us), 1)
        for junk in ["", ".", "abc", "1.2.3", "-4"] { XCTAssertNil(DecimalInput.parse(junk, locale: us), junk) }
        XCTAssertEqual(DecimalInput.text(150.8, places: 1, locale: us), "150.8")
        XCTAssertEqual(DecimalInput.text(1250, locale: us), "1250")
    }

    func testMealDraftAddsAndReplacesOnlyTheChosenFood() {
        var draft = MealDraft(meal: MealResponse(
            id: "m", mealType: "lunch", rawText: "Toast and eggs", date: nil, createdAt: nil, confidenceScore: 0.9,
            totalCalories: 200, totalProtein: 20, totalCarbs: 20, totalFat: 4, itemCount: 2, trustedCount: 2, estimatedCount: 0,
            coverageSummary: nil, items: [food("Toast"), food("Eggs")]))
        draft.replace(at: 0, with: [food("Bagel", calories: 250)])
        draft.add([food("Coffee", calories: 5)])
        XCTAssertEqual(draft.items.map(\.food_name), ["Bagel", "Eggs", "Coffee"])
        XCTAssertEqual(draft.items[1], food("Eggs"))
        XCTAssertEqual(draft.totalCalories, 355)
        draft.replace(at: 9, with: [food("Nothing")])
        XCTAssertEqual(draft.items.count, 3)
    }

    @MainActor
    func testRequestsForLogWaitUntilTakenOnce() {
        LogHandoff.shared.send(.tool(.quickAdd))
        XCTAssertEqual(LogHandoff.shared.take(), .tool(.quickAdd))
        XCTAssertNil(LogHandoff.shared.take())
    }
}

final class UnsavedMealTests: XCTestCase {
    private let file = FileManager.default.temporaryDirectory.appendingPathComponent("unsaved-\(UUID().uuidString)/meals.json")

    override func tearDown() {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        super.tearDown()
    }

    private func meal(attempt: MealSaveAttempt? = nil) -> UnsavedMeal {
        let item = MealRequestItem(food_name: "Latte", quantity: 1, unit: "serving", calories: 250, protein: 8, carbs: 20, fat: 9, fiber: 0, sugar: 0, sodium: 0, notes: nil, source_type: nil, source_name: nil, confidence_label: nil)
        return UnsavedMeal(id: UUID(), items: [MealItem(from: item)], mealType: "breakfast", mealTypePickedByUser: true,
                           state: MealAssistantState(currentMealItems: [item], mealType: "breakfast"), source: .quickAdd,
                           initialItems: [item], saveAttempt: attempt, startedAt: Date(timeIntervalSinceReferenceDate: 800_000_000))
    }

    func testAMealInReviewSurvivesClosingTheApp() {
        // Closed mid-save: the same key goes out again, so the server can tell it is the same meal.
        let saved = [meal(), meal(attempt: MealSaveAttempt(signature: "latte", key: "key-1"))]
        UnsavedMealStore(file: file).save(saved, owner: "me")
        XCTAssertEqual(UnsavedMealStore(file: file).load(owner: "me"), saved)
    }

    func testAnUnsavedMealNeverReachesAnotherAccount() {
        let store = UnsavedMealStore(file: file)
        store.save([meal()], owner: "me")
        XCTAssertEqual(store.load(owner: "someone-else"), [])
        XCTAssertEqual(store.load(owner: "me"), [])
    }

    func testSigningInBringsTheGuestsUnsavedMeals() {
        let store = UnsavedMealStore(file: file)
        let meals = [meal(), meal(attempt: MealSaveAttempt(signature: "latte", key: "key-1"))]
        store.save(meals, owner: "guest")
        store.handOver(fromGuest: "guest", to: "account")
        // The guest's Log screen finishing late can't take the meals back or erase them.
        store.save([], owner: "guest")
        store.save([meal()], owner: "guest")
        XCTAssertEqual(store.load(owner: "account"), meals)
        XCTAssertEqual(UnsavedMealStore(file: file).load(owner: "account"), meals)
    }

    func testSigningInNeverBringsAnotherPersonsMeals() {
        let store = UnsavedMealStore(file: file)
        store.save([meal()], owner: "someone-else")
        store.handOver(fromGuest: "guest", to: "account")
        XCTAssertEqual(store.load(owner: "account"), [])

        store.save([meal()], owner: "guest")
        store.handOver(fromGuest: "guest", to: "account")
        XCTAssertEqual(store.load(owner: "another-account"), [])
    }

    func testStartingWithoutConnectionKeepsTheOwner() {
        let store = UnsavedMealStore(file: file)
        store.save([meal()], owner: "me")
        let offline = store.load(owner: nil)
        XCTAssertEqual(offline.count, 1)
        store.save(offline + [meal()], owner: nil)
        XCTAssertEqual(store.load(owner: "me").count, 2)
        store.save([meal()], owner: nil)
        XCTAssertEqual(store.load(owner: "someone-else"), [])
    }

    func testSavingTheLastMealClearsTheFile() {
        let store = UnsavedMealStore(file: file)
        store.save([meal()], owner: "me")
        store.save([], owner: "me")
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testAMealIsSavedToTheDayItWasEntered() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let dinner = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 20)))
        let later = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 23, minute: 50)))
        let morning = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 24, hour: 8)))
        XCTAssertNil(MealSaveDay.date(startedAt: dinner, now: later, calendar: calendar))
        XCTAssertEqual(MealSaveDay.date(startedAt: dinner, now: morning, calendar: calendar), "2026-12-23")
        XCTAssertNil(MealSaveDay.date(startedAt: morning, now: dinner, calendar: calendar))
    }
}

final class BackendRetryPolicyTests: XCTestCase {
    func testLostSaveResponseUsesTheAlreadySavedMealOnRetry() {
        let data = Data(#"{"error":"That meal was already saved.","duplicate":true,"mealId":"existing-meal"}"#.utf8)
        XCTAssertEqual(BackendService.recoveredMealSave(status: 409, data: data, idempotencyKey: "review-id")?.existingMealId, "existing-meal")
        XCTAssertNil(BackendService.recoveredMealSave(status: 409, data: data, idempotencyKey: nil))
        XCTAssertNil(BackendService.recoveredMealSave(status: 503, data: data, idempotencyKey: "review-id"))
    }

    func testRetryOnlyAppliesToReadsAndTransientFailures() {
        XCTAssertTrue(BackendRetryPolicy.shouldRetry(method: "GET", status: 503))
        XCTAssertFalse(BackendRetryPolicy.shouldRetry(method: "GET", status: 429))
        XCTAssertFalse(BackendRetryPolicy.shouldRetry(method: "POST", status: 503))
        XCTAssertTrue(BackendRetryPolicy.shouldRetry(method: "GET", error: URLError(.networkConnectionLost)))
        XCTAssertFalse(BackendRetryPolicy.shouldRetry(method: "POST", error: URLError(.notConnectedToInternet)))
    }
}
final class MealManagementTests: XCTestCase {
    func testMealDraftBuildsBackendPatchPayload() {
        let meal = Self.sampleMeal()
        let draft = MealDraft(meal: meal)

        XCTAssertEqual(draft.request.meal_type, "lunch")
        XCTAssertEqual(draft.request.raw_text, "Chicken bowl")
        XCTAssertEqual(draft.request.items.count, 1)
        XCTAssertEqual(draft.totalCalories, 250)
        XCTAssertTrue(draft.validate().isValid)
    }

    func testMealDraftValidationRejectsBrokenPatchPayloads() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.mealType = "brunch"
        draft.items[0].food_name = " "
        draft.items[0].quantity = 0
        draft.items[0].calories = -1

        let validation = draft.validate()

        XCTAssertFalse(validation.isValid)
        XCTAssertTrue(validation.messages.contains { $0.contains("Choose breakfast") })
        XCTAssertTrue(validation.messages.contains { $0.contains("food name") })
        XCTAssertTrue(validation.messages.contains { $0.contains("quantity above 0") })
        XCTAssertTrue(validation.messages.contains { $0.contains("invalid calories") })
    }

    func testDefaultMealTypeFollowsTimeOfDay() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        func at(_ hour: Int) -> Date {
            calendar.date(from: DateComponents(year: 2026, month: 12, day: 4, hour: hour, minute: 1))!
        }
        XCTAssertEqual(MealAssistantClientLogic.defaultMealType(at: at(7), calendar: calendar), "breakfast")
        XCTAssertEqual(MealAssistantClientLogic.defaultMealType(at: at(12), calendar: calendar), "lunch")
        XCTAssertEqual(MealAssistantClientLogic.defaultMealType(at: at(19), calendar: calendar), "dinner")
        XCTAssertEqual(MealAssistantClientLogic.defaultMealType(at: at(23), calendar: calendar), "snack")
        XCTAssertEqual(MealAssistantClientLogic.defaultMealType(at: at(2), calendar: calendar), "snack")
    }

    func testMealTypeAndDateFallbacksAreSafe() {
        let malformed = MealResponse(id: "meal-2", mealType: "BRUNCH", rawText: " ", date: "not-a-date", createdAt: nil, confidenceScore: nil, totalCalories: nil, totalProtein: nil, totalCarbs: nil, totalFat: nil, itemCount: nil, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: [])

        XCTAssertEqual(malformed.displayTitle, "Saved meal")
        XCTAssertEqual(malformed.displayMealType, "Snack")
        XCTAssertEqual(malformed.displayDate, "Date unavailable")
        XCTAssertEqual(MealDraft(meal: malformed).mealType, "snack")
    }

    func testMealResponseDecodesItemWithMissingNutrients() throws {
        let data = """
        {
          "id": "meal-3",
          "mealType": "snack",
          "rawText": "Apple",
          "date": "2026-05-25T12:00:00.000Z",
          "items": [
            {
              "food_name": "apple",
              "quantity": 1,
              "unit": "medium",
              "calories": 95
            }
          ]
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let meal = try JSONDecoder().decode(MealResponse.self, from: jsonData)

        XCTAssertEqual(meal.items?.first?.food_name, "apple")
        XCTAssertEqual(meal.items?.first?.protein, 0)
        XCTAssertEqual(meal.items?.first?.carbs, 0)
        XCTAssertEqual(meal.items?.first?.fat, 0)
        XCTAssertEqual(meal.safeTotalCalories, 95)
    }

    func testMealDateUsesTheUsersCalendarDayAndSaveTime() throws {
        var newYork = Calendar(identifier: .gregorian)
        newYork.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))

        // Saved at 8:30 PM Eastern on Dec 2, which is already Dec 3 in UTC.
        let date = try XCTUnwrap(DateParser.mealLocalDate(
            date: "2026-12-02T00:00:00.000Z",
            createdAt: "2026-12-03T01:30:00.000Z",
            calendar: newYork
        ))
        let parts = newYork.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        XCTAssertEqual([parts.year, parts.month, parts.day, parts.hour, parts.minute], [2026, 12, 2, 20, 30])
        XCTAssertEqual(DateParser.calendarDayString(from: date, calendar: newYork), "2026-12-02")
    }

    func testCalendarDayStringIsGregorianOnNonGregorianDevices() throws {
        let date = try XCTUnwrap(DateParser.parseMealDate("2026-12-02T17:00:00Z"))
        var buddhist = Calendar(identifier: .buddhist)
        buddhist.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        XCTAssertEqual(buddhist.component(.year, from: date), 2569)
        var gregorianUTC = Calendar(identifier: .gregorian)
        gregorianUTC.timeZone = buddhist.timeZone
        XCTAssertEqual(DateParser.calendarDayString(from: date, calendar: gregorianUTC), "2026-12-02")
        XCTAssertEqual(DateParser.userGregorianCalendar.identifier, .gregorian)
    }

    func testMealDateKeepsRealInstantsAndFallsBackToCreatedAt() throws {
        let instant = try XCTUnwrap(DateParser.parseMealDate("2026-06-03T12:00:00Z"))
        XCTAssertEqual(DateParser.mealLocalDate(date: "2026-06-03T12:00:00Z", createdAt: nil), instant)
        let created = try XCTUnwrap(DateParser.parseMealDate("2026-06-03T09:15:00Z"))
        XCTAssertEqual(DateParser.mealLocalDate(date: nil, createdAt: "2026-06-03T09:15:00Z"), created)
        XCTAssertNil(DateParser.mealLocalDate(date: nil, createdAt: nil))
    }

    func testDateParserAcceptsFractionalAndStandardISO8601() {
        XCTAssertNotNil(DateParser.parseMealDate("2026-05-25T12:00:00.000Z"))
        XCTAssertNotNil(DateParser.parseMealDate("2026-05-25T12:00:00Z"))
        XCTAssertNil(DateParser.parseMealDate("bad-date"))
    }

    func testEmptyItemsRequireDeleteInsteadOfSaving() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.items = []

        let validation = draft.validate()

        XCTAssertFalse(validation.isValid)
        XCTAssertTrue(validation.messages.contains { $0.contains("Delete the meal instead") })
    }

    func testLocalOnlyMealIDsAreRejectedBeforeMutation() {
        let editExpectation = expectation(description: "unsupported edit returns")
        let deleteExpectation = expectation(description: "unsupported delete returns")
        let request = PostMealRequest(meal_type: "snack", confidence_score: 1, raw_text: nil, notes: nil, date: nil, items: [Self.sampleItem()])

        BackendService.updateMeal(id: "local-123", request: request) { result in
            if case .failure(let error) = result {
                XCTAssertTrue(error.localizedDescription.contains("Local-only"))
            } else {
                XCTFail("Expected local-only edit to fail safely")
            }
            editExpectation.fulfill()
        }

        BackendService.deleteMeal(id: "local-123") { result in
            if case .failure(let error) = result {
                XCTAssertTrue(error.localizedDescription.contains("Local-only"))
            } else {
                XCTFail("Expected local-only delete to fail safely")
            }
            deleteExpectation.fulfill()
        }

        waitForExpectations(timeout: 1)
    }

    func testChangingQuantityRescalesNutritionAndKeepsTheSource() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.items[0].source_type = "GENERIC_REFERENCE"
        draft.items[0].source_name = "USDA"
        draft.items[0].confidence_label = "Verified"
        draft.items[0].is_trusted = true
        draft.items[0].normalizedGrams = 100

        draft.setQuantity(2, at: 0)

        XCTAssertEqual(draft.items[0].quantity, 2)
        XCTAssertEqual(draft.items[0].calories, 500, accuracy: 0.001)
        XCTAssertEqual(draft.items[0].protein, 70, accuracy: 0.001)
        XCTAssertEqual(draft.items[0].sodium, 600, accuracy: 0.001)
        XCTAssertEqual(draft.items[0].normalizedGrams ?? 0, 200, accuracy: 0.001)
        XCTAssertEqual(draft.items[0].source_name, "USDA")
        XCTAssertEqual(draft.items[0].confidence_label, "Verified")
        XCTAssertEqual(draft.totalCalories, 500, accuracy: 0.001)
    }

    func testClearingQuantityWhileTypingDoesNotWipeNutrition() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.setQuantity(0, at: 0)
        XCTAssertEqual(draft.items[0].calories, 250)
        draft.setQuantity(1.5, at: 0)
        // From 0 there is no ratio to apply, so the values stay as they were.
        XCTAssertEqual(draft.items[0].calories, 250)
        XCTAssertTrue(draft.validate().isValid)
    }

    func testTypedNutritionIsRelabeledAsTheUsersEstimate() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.items[0].source_type = "OFFICIAL_RESTAURANT"
        draft.items[0].source_name = "Chipotle"
        draft.items[0].confidence_label = "Verified"
        draft.items[0].is_trusted = true
        draft.items[0].catalog_food_id = "catalog-1"

        draft.setNutrient(300, \.calories, at: 0)

        XCTAssertEqual(draft.items[0].calories, 300)
        XCTAssertEqual(draft.items[0].source_name, MealDraft.userEditSourceName)
        XCTAssertEqual(draft.items[0].source_type, "AI_ESTIMATE")
        XCTAssertEqual(draft.items[0].confidence_label, "Estimated")
        XCTAssertEqual(draft.items[0].is_trusted, false)
        XCTAssertNil(draft.items[0].catalog_food_id)
    }

    func testRenamingAFoodRelabelsItButAnUnchangedValueDoesNot() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.items[0].source_name = "USDA"
        draft.setText("chicken", \.food_name, at: 0)
        draft.setNutrient(250, \.calories, at: 0)
        XCTAssertEqual(draft.items[0].source_name, "USDA")

        draft.setText("turkey", \.food_name, at: 0)
        XCTAssertEqual(draft.items[0].source_name, MealDraft.userEditSourceName)
    }

    func testDraftMutationsIgnoreOutOfRangeIndexes() {
        var draft = MealDraft(meal: Self.sampleMeal())
        draft.setQuantity(3, at: 4)
        draft.setNutrient(1, \.fat, at: -1)
        draft.setText("x", \.unit, at: 9)
        XCTAssertEqual(draft, MealDraft(meal: Self.sampleMeal()))
    }

    func testHistoryPagingSkipsMealsAlreadyShownAndReplacesEditsInPlace() {
        let first = Self.sampleMeal()
        var second = Self.sampleMeal()
        second = MealResponse(id: "meal-2", mealType: second.mealType, rawText: "Oats", date: second.date, createdAt: nil, confidenceScore: nil, totalCalories: 300, totalProtein: 10, totalCarbs: 50, totalFat: 6, itemCount: 1, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: second.items)

        let merged = HistoryPaging.appending([first, second], to: [first])
        XCTAssertEqual(merged.compactMap(\.id), ["meal-1", "meal-2"])

        let edited = MealResponse(id: "meal-1", mealType: "dinner", rawText: "Chicken bowl, large", date: first.date, createdAt: nil, confidenceScore: 0.9, totalCalories: 700, totalProtein: 50, totalCarbs: 60, totalFat: 20, itemCount: 1, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: first.items)
        let replaced = HistoryPaging.replacing(edited, in: merged)
        XCTAssertEqual(replaced.first?.rawText, "Chicken bowl, large")
        XCTAssertEqual(replaced.count, 2)
    }

    func testRefreshingHistoryKeepsOlderPagesOnScreen() {
        func meal(_ id: String, calories: Double = 100) -> MealResponse {
            MealResponse(id: id, mealType: "lunch", rawText: id, date: nil, createdAt: nil, confidenceScore: nil, totalCalories: calories, totalProtein: 0, totalCarbs: 0, totalFat: 0, itemCount: 1, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: nil)
        }
        let loaded = ["d", "c", "b", "a"].map { meal($0) }

        let fresh = MealHistoryPage(meals: [meal("e"), meal("d", calories: 200), meal("c")], nextCursor: "c")
        let refreshed = HistoryPaging.refreshing(loaded, with: fresh)
        XCTAssertEqual(refreshed?.compactMap(\.id), ["e", "d", "c", "b", "a"])
        XCTAssertEqual(refreshed?[1].totalCalories, 200)

        // A short list is the whole history, and pages that don't meet would leave a gap.
        XCTAssertNil(HistoryPaging.refreshing(loaded, with: MealHistoryPage(meals: [meal("d")], nextCursor: nil)))
        XCTAssertNil(HistoryPaging.refreshing(loaded, with: MealHistoryPage(meals: [meal("z")], nextCursor: "z")))
    }

    func testDeletingAMealThatIsAlreadyGoneCounts() {
        let gone = Data(#"{"error":"That meal is no longer in your history.","code":"MEAL_NOT_FOUND"}"#.utf8)
        XCTAssertNotNil(BackendService.recoveredMealDelete(status: 404, data: gone))
        XCTAssertNil(BackendService.recoveredMealDelete(status: 404, data: Data("{}".utf8)))
        XCTAssertNil(BackendService.recoveredMealDelete(status: 500, data: gone))
    }

    func testMealsListDecodesWithAndWithoutANextCursor() throws {
        let paged = try JSONDecoder().decode(MealsListResponse.self, from: Data(#"{"meals":[],"nextCursor":"abc"}"#.utf8))
        XCTAssertEqual(paged.nextCursor, "abc")
        let legacy = try JSONDecoder().decode(MealsListResponse.self, from: Data(#"{"meals":[]}"#.utf8))
        XCTAssertNil(legacy.nextCursor)
    }

    private static func sampleMeal() -> MealResponse {
        MealResponse(
            id: "meal-1",
            mealType: "lunch",
            rawText: "Chicken bowl",
            date: "2026-05-25T12:00:00.000Z",
            createdAt: nil,
            confidenceScore: 0.9,
            totalCalories: 520,
            totalProtein: 42,
            totalCarbs: 48,
            totalFat: 18,
            itemCount: 1,
            trustedCount: nil,
            estimatedCount: nil,
            coverageSummary: nil,
            items: [sampleItem()]
        )
    }

    private static func sampleItem() -> MealRequestItem {
        MealRequestItem(food_name: "chicken", quantity: 1, unit: "serving", calories: 250, protein: 35, carbs: 0, fat: 8, fiber: 0, sugar: 0, sodium: 300, notes: nil, source_type: nil, source_name: nil, confidence_label: nil)
    }
}

final class BackendServiceErrorMappingTests: XCTestCase {
    func testUnauthorizedAndForbiddenMapToFriendlySessionErrors() {
        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 401, data: nil), .unauthorized)
        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 403, data: nil), .forbidden)
        XCTAssertTrue(BackendError.unauthorized.localizedDescription.contains("session has expired"))
    }

    func testServerErrorUsesBackendMessageWhenAvailable() {
        let data = #"{"error":"Please try again later."}"#.data(using: .utf8)
        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 500, data: data), .server("Please try again later."))
    }

    func testBlankBackendErrorFallsBackToStatusMessage() {
        let data = #"{"error":"   "}"#.data(using: .utf8)
        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 502, data: data), .server("Request failed with status 502."))
    }

    func testRateLimitAndBadRequestErrorsStayFriendly() {
        let rateLimit = #"{"error":"Too many meal requests. Please wait a minute."}"#.data(using: .utf8)

        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 400, data: nil), .server("Request failed with status 400."))
        XCTAssertEqual(BackendService.mapHTTPError(statusCode: 429, data: rateLimit), .server("Too many meal requests. Please wait a minute."))
    }

    func testNetworkOfflineErrorsMapToOfflineMessage() {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet)
        XCTAssertEqual(BackendService.mapTransportError(error), .offline)
        XCTAssertTrue(BackendError.offline.localizedDescription.contains("offline"))
    }
}

final class MealAssistantParityTests: XCTestCase {
    func testRequestStateCarriesReviewItemsForQuantityCorrections() {
        let salmon = Self.item("salmon", quantity: 1, unit: "fillet")
        let broccoli = Self.item("broccoli", quantity: 1, unit: "cup")
        var state = MealAssistantState()
        state.currentMealText = "salmon with broccoli"

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: state,
            currentMealItems: [salmon, broccoli],
            incomingUserMessage: "8 ounces of salmon"
        )

        XCTAssertEqual(requestState.currentMealItems.map(\.food_name), ["salmon", "broccoli"])
        XCTAssertEqual(requestState.currentMealText, "salmon with broccoli")
        XCTAssertEqual(requestState.previousUserMessage, "8 ounces of salmon")
        XCTAssertFalse(requestState.saved)
    }

    func testSavedStateStartsFreshMealWithoutLeakingOldItems() {
        var state = MealAssistantState()
        state.currentMealItems = [Self.item("old shake")]
        state.currentMealText = "old shake"
        state.saved = true

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: state,
            currentMealItems: [Self.item("old shake")],
            incomingUserMessage: "one banana"
        )

        XCTAssertTrue(requestState.currentMealItems.isEmpty)
        XCTAssertEqual(requestState.currentMealText, "one banana")
        XCTAssertFalse(requestState.saved)
    }

    func testDiscardAndSaveCommandsAreHandledLocallyBeforeFoodLookup() {
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Discard that", hasActiveMeal: true), .discard)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Delete this meal", hasActiveMeal: true), .discard)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Clear everything", hasActiveMeal: true), .discard)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("start over", hasActiveMeal: true), .discard)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("new meal", hasActiveMeal: true), .startNewMeal)
        XCTAssertNil(MealAssistantClientLogic.detectLocalCommand("new meal", hasActiveMeal: false))
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("save it", hasActiveMeal: true), .save)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Save the meal", hasActiveMeal: true), .save)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Okay now save the meal", hasActiveMeal: true), .save)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Save", hasActiveMeal: true), .save)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("nvm", hasActiveMeal: true), .discard)
        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("delete that nvm", hasActiveMeal: true), .discard)
        XCTAssertNil(MealAssistantClientLogic.detectLocalCommand("Discard that", hasActiveMeal: false))
        XCTAssertNil(MealAssistantClientLogic.detectLocalCommand("Save the meal", hasActiveMeal: false))
    }

    func testRecentSavedMealUndoCommandsAreRecognizedWithoutActiveDraft() {
        XCTAssertTrue(MealAssistantClientLogic.isRecentSavedMealUndoCommand("delete that nvm"))
        XCTAssertTrue(MealAssistantClientLogic.isRecentSavedMealUndoCommand("undo that"))
        XCTAssertTrue(MealAssistantClientLogic.isRecentSavedMealUndoCommand("remove last"))
        XCTAssertFalse(MealAssistantClientLogic.isRecentSavedMealUndoCommand("1 can coke zero"))
        XCTAssertFalse(MealAssistantClientLogic.isRecentSavedMealUndoCommand("delete fries"))
    }

    func testRemoveFriesUpdatesActiveMealItemsLocally() {
        let burger = Self.item("turkey sandwich with mayo")
        let fries = Self.item("fries")

        let nextItems = MealAssistantClientLogic.removingItems(matching: "fries", from: [burger, fries])

        XCTAssertEqual(nextItems.map(\.food_name), ["turkey sandwich with mayo"])
    }

    func testRemoveVariantsOnlyRemoveTargetItem() {
        let items = [Self.item("sandwich"), Self.item("chips"), Self.item("Coke Zero")]

        XCTAssertEqual(MealAssistantClientLogic.detectLocalCommand("Remove the chips", hasActiveMeal: true), .removeItem("the chips"))
        XCTAssertEqual(MealAssistantClientLogic.removingItems(matching: "the chips", from: items).map(\.food_name), ["sandwich", "Coke Zero"])
        XCTAssertEqual(MealAssistantClientLogic.removingItems(matching: "Coke Zero", from: items).map(\.food_name), ["sandwich", "chips"])
        XCTAssertEqual(MealAssistantClientLogic.removingItems(matching: "sandwich", from: items).map(\.food_name), ["chips", "Coke Zero"])
    }

    func testRemoveNeverDeletesAFoodThatOnlySharesAWord() {
        func left(_ target: String, _ names: [String]) -> [String] {
            MealAssistantClientLogic.removingItems(matching: target, from: names.map { Self.item($0) }).map(\.food_name)
        }
        XCTAssertEqual(left("the fried chicken", ["Fried rice", "Fried chicken"]), ["Fried rice"])
        XCTAssertEqual(left("the chicken", ["Chicken", "Chicken noodle soup"]), ["Chicken noodle soup"])
        XCTAssertEqual(left("the rice and beans", ["White rice", "Black beans", "Salsa"]), ["Salsa"])
        XCTAssertEqual(left("mac and cheese", ["Mac and cheese", "Cheddar cheese"]), ["Cheddar cheese"])
        // Unclear: nothing is removed here, and the assistant handles the message.
        XCTAssertEqual(left("the pickles from my burger", ["Burger", "Fries"]), ["Burger", "Fries"])
        XCTAssertEqual(left("the mayo", ["Turkey sandwich with mayo", "Fries"]), ["Turkey sandwich with mayo", "Fries"])
        XCTAssertEqual(left("the chicken", ["Chicken breast", "Chicken wings"]), ["Chicken breast", "Chicken wings"])
        XCTAssertEqual(left("the chicken", ["Chicken noodle soup", "Apple"]), ["Chicken noodle soup", "Apple"])
        XCTAssertEqual(left("the soup", ["Chicken noodle soup", "Apple"]), ["Apple"])
    }

    func testWrongTargetCorrectionResolvesNamedItemOnly() {
        let items = [Self.item("salmon"), Self.item("broccoli"), Self.item("mashed potatoes")]

        let resolution = MealAssistantClientLogic.quantityResolution(for: "Make the salmon 8 ounces", items: items)

        XCTAssertEqual(resolution, .target(foodName: "salmon"))
    }

    func testPronounQuantityCorrectionUsesLastItemOrClarifies() {
        let items = [Self.item("salmon"), Self.item("broccoli")]

        let resolution = MealAssistantClientLogic.quantityResolution(for: "Make it 8 ounces", items: items)

        XCTAssertEqual(resolution, .target(foodName: "broccoli"))
        XCTAssertNotEqual(resolution, .target(foodName: "salmon"))
    }

    func testQuantityUpdateVariantsResolveTargetsOrClarify() {
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Actually make that 2", items: [Self.item("Fairlife shake")]), .target(foodName: "Fairlife shake"))
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Double the chicken", items: [Self.item("chicken"), Self.item("rice")]), .target(foodName: "chicken"))
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Half the rice", items: [Self.item("chicken"), Self.item("rice")]), .target(foodName: "rice"))
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Make the fries large", items: [Self.item("burger"), Self.item("fries")]), .target(foodName: "fries"))
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Make it large", items: [Self.item("burger"), Self.item("fries")]), .target(foodName: "fries"))
    }

    func testBrandCorrectionUpdatesPreviousBrandItem() {
        let fairlife = Self.item("Fairlife shake")

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: MealAssistantState(),
            currentMealItems: [fairlife],
            incomingUserMessage: "Actually make that 2"
        )

        XCTAssertEqual(requestState.currentMealItems.map(\.food_name), ["Fairlife shake"])
        XCTAssertEqual(MealAssistantClientLogic.quantityResolution(for: "Actually make that 2", items: requestState.currentMealItems), .target(foodName: "Fairlife shake"))
    }

    func testBadFoodMatchWarningsCatchBananaPowderAndMissingSandwich() {
        XCTAssertNotNil(MealAssistantClientLogic.foodMatchWarning(for: "One banana", items: [Self.item("banana powder")]))
        XCTAssertNotNil(MealAssistantClientLogic.foodMatchWarning(for: "One banana", items: [Self.item("dehydrated banana")]))
        XCTAssertNil(MealAssistantClientLogic.foodMatchWarning(for: "One banana", items: [Self.item("banana")]))

        XCTAssertNotNil(MealAssistantClientLogic.foodMatchWarning(for: "Turkey sandwich with mayo and chips", items: [Self.item("Sun Chips")]))
        XCTAssertNil(MealAssistantClientLogic.foodMatchWarning(for: "Turkey sandwich with mayo and chips", items: [Self.item("turkey sandwich with mayo"), Self.item("chips")]))
    }

    func testBrandedFoodsDoNotTriggerGenericBadMatchGuards() {
        let brands = [
            "Quest BBQ Protein Chips",
            "Fairlife Core Power",
            "Premier Protein shake",
            "David Sunflower Seeds",
            "McDonald's Big Mac",
            "Chick-fil-A Nuggets",
            "Starbucks Iced Latte",
            "Chipotle Chicken Bowl",
            "Chobani Greek Yogurt",
            "Coke Zero"
        ]

        for brand in brands {
            XCTAssertNil(MealAssistantClientLogic.foodMatchWarning(for: brand, items: [Self.trustedItem(brand)]), brand)
        }
    }

    func testOffTopicEmptyAssistantResponsePreservesActiveMealState() {
        let currentItems = [Self.item("chicken breast"), Self.item("rice")]

        XCTAssertTrue(MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: currentItems, responseItems: [], responseSaved: false, incomingUserMessage: "thanks"))
        XCTAssertFalse(MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: currentItems, responseItems: [Self.item("broccoli")], responseSaved: false, incomingUserMessage: "thanks"))
        XCTAssertFalse(MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: currentItems, responseItems: [], responseSaved: true, incomingUserMessage: "thanks"))
    }

    func testReplacementClarificationDoesNotPreserveStaleReviewCard() {
        let currentItems = [Self.item("Candies, MARS SNACKFOOD US, SNICKERS Bar")]

        XCTAssertFalse(MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: currentItems, responseItems: [], responseSaved: false, incomingUserMessage: "A skittles pack I meant"))
        XCTAssertFalse(MealAssistantClientLogic.shouldPreserveActiveMeal(currentItems: currentItems, responseItems: [], responseSaved: false, incomingUserMessage: "actually Quest BBQ protein chips"))
    }

    func testChatShortensRecapsButPreservesQuestionsAndWarnings() {
        let recap = "Eggs and toast, about 310 calories total. Mixed sources: USDA match and Estimated."
        XCTAssertEqual(LogReplyCopy.preview(recap, intent: "new_food_item"), "That’s about 310 calories.")
        XCTAssertEqual(LogReplyCopy.preview("Got you, I added toast.", intent: "add_to_current_meal"), "Added toast.")
        let pending = "Ready to review Eggs and toast for lunch: 310 calories, P18g C33g F12g. 1 of 2 estimated. Save when ready."
        XCTAssertEqual(LogReplyCopy.preview(pending, intent: "new_food_item"), "About 310 calories. 1 of 2 estimated.")
        XCTAssertNil(LogReplyCopy.preview(pending + " Check the portion.", intent: "new_food_item"))
        XCTAssertNil(LogReplyCopy.preview(recap, intent: "nutrition_question"))
        XCTAssertNil(LogReplyCopy.preview(recap + " Was that one slice?", intent: "new_food_item"))
        XCTAssertNil(LogReplyCopy.preview(recap + " Check the serving size.", intent: "new_food_item"))
    }

    func testMealReviewTitleUsesShortNonTruncatedCopy() {
        XCTAssertEqual(MealReviewCard.reviewTitle, "Review meal")
        XCTAssertLessThanOrEqual(MealReviewCard.reviewTitle.count, 16)
    }

    func testEstimatedItemsUseDistinctSourceAndConfidenceLabels() {
        XCTAssertEqual(ConfidenceBadge.label(label: "Estimated", isTrusted: false), "Review")
        XCTAssertEqual(SourceBadge.label(sourceType: "AI_ESTIMATE", sourceName: "AI estimate"), "AI estimate")
        XCTAssertNotEqual(ConfidenceBadge.label(label: "Estimated", isTrusted: false), SourceBadge.label(sourceType: "AI_ESTIMATE", sourceName: "AI estimate"))
    }

    func testTrustPresentationExplainsSourceWithoutProviderIdentifiersOrNumericConfidence() {
        let restaurant = FoodTrustPresentation.build(
            sourceType: "OFFICIAL_RESTAURANT",
            sourceName: "Cava official nutrition",
            providerUsed: "internal-provider-id",
            isTrusted: true
        )
        let barcode = FoodTrustPresentation.build(
            sourceType: "GENERIC_REFERENCE",
            sourceName: "Product database",
            providerUsed: "commercial-database",
            matchType: "exact_barcode",
            isTrusted: true
        )
        let estimated = FoodTrustPresentation.build(
            sourceType: "AI_ESTIMATE",
            sourceName: "AI estimate",
            usedAiFallback: true,
            isTrusted: false
        )

        XCTAssertEqual(restaurant.badge, "Restaurant Match")
        XCTAssertTrue(restaurant.explanation.localizedCaseInsensitiveContains("official restaurant"))
        XCTAssertEqual(barcode.badge, "Barcode Match")
        XCTAssertEqual(estimated.badge, "Estimated")
        XCTAssertFalse("\(restaurant.badge) \(restaurant.explanation)".contains("internal-provider-id"))
        XCTAssertFalse(restaurant.explanation.contains("0."))
    }

    func testLearnedSuggestionUsesConfirmedCoOccurrenceAndNeverSuggestsEstimatedItems() {
        let chicken = Self.trustedItem("Grilled chicken breast")
        let asparagus = Self.trustedItem("Asparagus")
        var estimated = Self.trustedItem("Mystery sauce")
        estimated.source_type = "AI_ESTIMATE"
        estimated.is_trusted = false
        let recent = ReusableMealSummary(
            id: "recent-1",
            title: "Chicken and asparagus",
            rawText: "Chicken and asparagus",
            mealType: "dinner",
            lastUsedAt: "2026-07-15T12:00:00Z",
            totalCalories: 400,
            totalProtein: 45,
            itemCount: 3,
            trustedCount: 2,
            confidenceScore: 0.9,
            items: [chicken, asparagus, estimated]
        )

        let suggestion = LearnedMealSuggestionBuilder.build(
            currentItems: [MealItem(from: chicken)],
            favoriteMeals: [],
            recentMeals: [recent]
        )

        XCTAssertEqual(suggestion?.item.food_name, "Asparagus")
        XCTAssertNotEqual(suggestion?.item.food_name, "Mystery sauce")
        XCTAssertTrue(suggestion?.detail.localizedCaseInsensitiveContains("logged") == true)
    }

    func testOfficialBaseNutritionWithUnresolvedModifierRequiresReview() {
        XCTAssertEqual(ConfidenceBadge.label(label: "Verified", isTrusted: true, reviewStatus: "required"), "Review")
        XCTAssertEqual(
            SourceBadge.label(
                sourceType: "OFFICIAL_RESTAURANT",
                sourceName: "Official nutrition",
                modifierResolution: "unresolved"
            ),
            "Official base nutrition"
        )
    }

    func testMealItemServingScalingPreservesSourceMetadata() {
        var item = MealItem(from: Self.trustedItem("Greek yogurt"))

        item.applyServing(quantity: 2, unit: "servings")

        XCTAssertEqual(item.quantity, 2)
        XCTAssertEqual(item.unit, "serving")
        XCTAssertEqual(item.calories, 200)
        XCTAssertEqual(item.protein, 20)
        XCTAssertEqual(item.source, "Nutrition catalog")
        XCTAssertEqual(item.catalogFoodID, "brand-greek-yogurt")
    }

    func testStructuredServingEditUsesImmutableBaseNutritionAndPreservesIdentity() {
        let basis = MealNutritionBasis(
            type: "per_serving",
            provider_quantity: 28,
            provider_unit: "g",
            provider_weight_grams: 28,
            scale_factor: 1,
            base_nutrition: MealNutritionValues(
                calories: 170,
                protein: 2,
                carbs: 15,
                fat: 11,
                fiber: 1,
                sugar: 0,
                sodium: 250
            )
        )
        let structured = MealRequestItem(
            food_name: "Cheetos Crunchy Flamin' Hot",
            quantity: 28,
            unit: "g",
            calories: 170,
            protein: 2,
            carbs: 15,
            fat: 11,
            fiber: 1,
            sugar: 0,
            sodium: 250,
            notes: nil,
            source_type: "GENERIC_REFERENCE",
            source_name: "Frito-Lay nutrition reference",
            confidence_label: "Matched",
            is_trusted: true,
            provider_used: "fatsecret",
            used_ai_fallback: false,
            providerCandidateId: "fatsecret:cheetos-flamin-hot",
            nutrition_basis: basis
        )
        var item = MealItem(from: structured)

        item.applyServing(quantity: 1, unit: "oz")
        item.applyServing(quantity: 2, unit: "oz")
        let roundTripped = item.asMealRequestItem()

        XCTAssertEqual(item.quantity, 2)
        XCTAssertEqual(item.unit, "oz")
        XCTAssertEqual(item.calories, 344.24, accuracy: 0.02)
        XCTAssertEqual(item.protein, 4.05, accuracy: 0.02)
        XCTAssertEqual(roundTripped.providerCandidateId, "fatsecret:cheetos-flamin-hot")
        XCTAssertEqual(roundTripped.provider_used, "fatsecret")
        XCTAssertEqual(roundTripped.used_ai_fallback, false)
        XCTAssertEqual(roundTripped.nutrition_basis?.base_nutrition.calories, 170)
    }

    func testUnknownServingConversionDoesNotRelabelNutrition() {
        var item = MealItem(from: Self.trustedItem("Greek yogurt"))

        item.applyServing(quantity: 1, unit: "bottle")

        XCTAssertEqual(item.unit, "serving")
        XCTAssertEqual(item.calories, 100)
    }

    func testServingUnitFormatterCleansMalformedUnits() {
        XCTAssertEqual(ServingUnitFormatter.clean("28.4 1 onz"), "oz")
        XCTAssertEqual(ServingUnitFormatter.clean("ounces"), "oz")
        XCTAssertEqual(ServingUnitFormatter.clean("grams"), "g")
    }

    func testSearchAndBarcodeResponsesDecodeReviewItems() throws {
        let data = """
        {
          "query": "egg",
          "results": [
            {
              "id": "catalog:egg",
              "name": "Large egg",
              "brand": null,
              "sourceLabel": "Verified",
              "servingQuantity": 1,
              "servingUnit": "egg",
              "calories": 70,
              "protein": 6,
              "carbs": 0,
              "fat": 5,
              "barcode": null,
              "mealType": "snack",
              "confidenceScore": 1,
              "sourceReusableMealId": null,
              "items": [
                {
                  "food_name": "Large egg",
                  "quantity": 1,
                  "unit": "egg",
                  "calories": 70,
                  "protein": 6,
                  "carbs": 0,
                  "fat": 5,
                  "fiber": 0,
                  "sugar": 0,
                  "sodium": 70,
                  "source_type": "GENERIC_REFERENCE",
                  "source_name": "Generic nutrition reference",
                  "confidence_label": "High",
                  "is_trusted": true,
                  "catalog_food_id": "generic_large_egg"
                }
              ]
            }
          ]
        }
        """.data(using: .utf8)
        let barcodeData = """
        {
          "barcode": "012345678905",
          "found": true,
          "result": {
            "id": "custom-1",
            "name": "Turkey Chili",
            "brand": "Home",
            "sourceLabel": "Custom",
            "servingQuantity": 1,
            "servingUnit": "bowl",
            "calories": 410,
            "protein": 36,
            "carbs": 32,
            "fat": 14,
            "barcode": "012345678905",
            "mealType": "snack",
            "confidenceScore": 1,
            "sourceReusableMealId": null,
            "items": [
              {
                "food_name": "Turkey Chili",
                "quantity": 1,
                "unit": "bowl",
                "calories": 410,
                "protein": 36,
                "carbs": 32,
                "fat": 14,
                "fiber": 8,
                "sugar": 6,
                "sodium": 720,
                "source_type": "GENERIC_REFERENCE",
                "source_name": "Custom food: Home",
                "confidence_label": "Verified",
                "is_trusted": true
              }
            ]
          }
        }
        """.data(using: .utf8)

        let search = try JSONDecoder().decode(FoodSearchResponse.self, from: try XCTUnwrap(data))
        let barcode = try JSONDecoder().decode(BarcodeLookupResponse.self, from: try XCTUnwrap(barcodeData))

        XCTAssertEqual(search.results.first?.reviewItems.first?.food_name, "Large egg")
        XCTAssertEqual(barcode.result?.barcode, "012345678905")
        XCTAssertEqual(barcode.result?.reviewItems.first?.food_name, "Turkey Chili")
    }

    func testFoodIntelligenceReviewResponseDecodesWithoutSaving() throws {
        let jsonData = Data("""
        {
          "origin": "history",
          "mealType": "snack",
          "items": [{
            "food_name": "KitKat Milk Chocolate",
            "quantity": 1,
            "unit": "bar",
            "calories": 210,
            "protein": 3,
            "carbs": 27,
            "fat": 11,
            "fiber": 1,
            "sugar": 21,
            "sodium": 30,
            "source_type": "GENERIC_REFERENCE",
            "source_name": "Nutrition database",
            "confidence_label": "Matched"
          }],
          "confidenceScore": 0.86,
          "needsReview": false,
          "unresolvedItems": []
        }
        """.utf8)

        let response = try JSONDecoder().decode(FoodIntelligenceReviewResponse.self, from: jsonData)

        XCTAssertEqual(response.origin, "history")
        XCTAssertEqual(response.mealType, "snack")
        XCTAssertEqual(response.items.count, 1)
        XCTAssertEqual(response.items.first?.food_name, "KitKat Milk Chocolate")
        XCTAssertEqual(response.items.first?.quantity, 1)
        XCTAssertFalse(response.needsReview)
        XCTAssertTrue(response.unresolvedItems.isEmpty)
    }

    func testFoodSearchResponseDecodesTrustAndReviewMetadata() throws {
        let data = """
        {
          "query": "1 can coke zero",
          "normalizedQuery": "Coke Zero",
          "clarificationQuestion": null,
          "usedResolver": true,
          "usedRanking": false,
          "cache": {
            "resolverHit": false,
            "rankingHit": false,
            "selectedResultHit": false
          },
          "results": [
            {
              "id": "provider:coke-zero",
              "name": "Coke Zero",
              "brand": "Coca-Cola",
              "restaurant": null,
              "sourceLabel": "Brand verified",
              "sourceType": "GENERIC_REFERENCE",
              "sourceName": "Coca-Cola nutrition reference",
              "providerId": "brand-provider",
              "servingQuantity": 1,
              "servingUnit": "can",
              "calories": 0,
              "protein": 0,
              "carbs": 0,
              "fat": 0,
              "confidenceScore": 0.96,
              "estimated": false,
              "needsReview": false,
              "reason": "Matched branded zero-calorie soda.",
              "barcode": null,
              "mealType": "snack",
              "sourceReusableMealId": null,
              "items": [
                {
                  "food_name": "Coke Zero",
                  "quantity": 1,
                  "unit": "can",
                  "calories": 0,
                  "protein": 0,
                  "carbs": 0,
                  "fat": 0,
                  "fiber": 0,
                  "sugar": 0,
                  "sodium": 40,
                  "source_type": "GENERIC_REFERENCE",
                  "source_name": "Coca-Cola nutrition reference",
                  "confidence_label": "Matched",
                  "is_trusted": true
                }
              ]
            }
          ]
        }
        """.data(using: .utf8)

        let response = try JSONDecoder().decode(FoodSearchResponse.self, from: try XCTUnwrap(data))
        let result = try XCTUnwrap(response.results.first)

        XCTAssertEqual(response.normalizedQuery, "Coke Zero")
        XCTAssertEqual(response.cache?.resolverHit, false)
        XCTAssertEqual(result.sourceLabel, "Brand verified")
        XCTAssertEqual(result.sourceType, "GENERIC_REFERENCE")
        XCTAssertEqual(result.sourceName, "Coca-Cola nutrition reference")
        XCTAssertEqual(result.providerId, "brand-provider")
        XCTAssertEqual(result.estimated, false)
        XCTAssertEqual(result.needsReview, false)
        XCTAssertEqual(result.reason, "Matched branded zero-calorie soda.")
        XCTAssertEqual(result.reviewItems.first?.source_name, "Coca-Cola nutrition reference")
    }

    @MainActor
    func testQuickAddOnlyDefaultsBlankOptionalFieldsToZero() {
        XCTAssertNil(QuickAddSheet.parseValue(" "))
        XCTAssertEqual(QuickAddSheet.parseValue(" ", optional: true), 0)
        XCTAssertEqual(QuickAddSheet.parseValue(" 12.5 "), 12.5)
        for invalid in ["12..5", "-1", "nan", "1e999", "1,2,3"] {
            XCTAssertNil(QuickAddSheet.parseValue(invalid, optional: true))
        }
    }

    func testManualQuickAddRejectsInvalidValuesAndBuildsReviewItem() {
        XCTAssertNil(ManualQuickAddBuilder.build(calories: -1, protein: 0, carbs: 0, fat: 0, barcode: nil))

        let item = ManualQuickAddBuilder.build(calories: 250, protein: 20, carbs: 25, fat: 7, barcode: "012345678905")

        XCTAssertEqual(item?.food_name, "Manual Quick Add")
        XCTAssertEqual(item?.calories, 250)
        XCTAssertEqual(item?.protein, 20)
        XCTAssertEqual(item?.notes, "Manual barcode: 012345678905")
        XCTAssertEqual(item?.confidence_label, "Estimated")
    }

    func testBarcodeCameraPermissionStateMapsDeniedAndUnavailable() {
        XCTAssertEqual(BarcodeCameraPermissionState.from(status: .authorized, hasCamera: true), .authorized)
        XCTAssertEqual(BarcodeCameraPermissionState.from(status: .denied, hasCamera: true), .denied)
        XCTAssertEqual(BarcodeCameraPermissionState.from(status: .authorized, hasCamera: false), .unavailable)
        XCTAssertFalse(BarcodeCameraPermissionState.denied.allowsScanning)
        XCTAssertTrue(BarcodeCameraPermissionState.authorized.permissionCopy.contains("read barcodes"))
    }

    func testBarcodeFallbackModelKeepsReviewBeforeSaveOptions() {
        let model = BarcodeLookupFallbackModel(barcode: " 01234-5678905 ")

        XCTAssertEqual(model.normalizedBarcode, "012345678905")
        XCTAssertTrue(model.canLookup)
    }

    func testBarcodeDigitsHandleOtherKeyboardsAndMistypedNumbers() {
        XCTAssertEqual(BarcodeDigits.only(in: "٠١٢٣ 45678905½"), "012345678905")
        XCTAssertFalse(BarcodeDigits.looksMistyped("012345678905"))
        XCTAssertFalse(BarcodeDigits.looksMistyped("0012345678905"))
        XCTAssertFalse(BarcodeDigits.looksMistyped("3017620422003"))
        XCTAssertFalse(BarcodeDigits.looksMistyped("96385074"))
        XCTAssertFalse(BarcodeDigits.looksMistyped("04252614"))
        XCTAssertTrue(BarcodeDigits.looksMistyped("012345678906"))
        XCTAssertTrue(BarcodeDigits.looksMistyped("3017620422013"))
    }

    func testLogToolCatalogShowsMFPAndCameraFoundationActionsTogether() {
        XCTAssertEqual(LogToolCatalog.foodToolTitles, ["Food Search", "Enter Barcode", "Quick Add", "Custom Food"])
        XCTAssertEqual(LogToolCatalog.cameraToolTitles, ["Scan Barcode", "Scan Label", "Scan Menu"])
        XCTAssertTrue(LogToolCatalog.allTitles.contains("Food Search"))
        XCTAssertTrue(LogToolCatalog.allTitles.contains("Scan Barcode"))
    }

    func testMenuScanResponseDecodesAndNeverShowsFalsePrecision() throws {
        let json = """
        {"restaurant":"Luigi's","matchedChain":null,"remaining":{"calories":700,"protein":60,"carbs":80,"fat":25},
         "notice":"These are AI estimates.",
         "dishes":[{"id":"1-grilled-chicken","name":"Grilled Chicken Plate","description":null,"section":"Mains",
           "calories":520,"protein":48,"carbs":40,"fat":16,"caloriesLow":420,"caloriesHigh":620,
           "source":"estimate","sourceLabel":"AI estimate","confidence":"medium","confidenceLabel":"Estimated",
           "portion":"with rice","rank":1,"score":0.91,"fit":"great","fitLabel":"Great fit","reason":"Leaves about 180 cal",
           "reviewItem":{"food_name":"Grilled Chicken Plate","quantity":1,"unit":"serving","calories":520,"protein":48,
             "carbs":40,"fat":16,"fiber":0,"sugar":0,"sodium":0,"source_type":"AI_ESTIMATE","confidence_label":"Estimated",
             "is_trusted":false,"review_status":"recommended"}}]}
        """
        let response = try JSONDecoder().decode(MenuScanResponse.self, from: Data(json.utf8))
        let dish = try XCTUnwrap(response.dishes.first)
        XCTAssertEqual(dish.calorieText, "420–620 cal")
        XCTAssertEqual(dish.macroText, "~48 g protein, ~40 g carbs, ~16 g fat")
        XCTAssertFalse(dish.isOfficial)
        XCTAssertEqual(dish.reviewItem.source_type, "AI_ESTIMATE")
        XCTAssertEqual(MealUsageSource.restaurantMenu.rawValue, "restaurant_menu")
    }

    func testMenuPhotoEncoderDownsizesLargePhotos() throws {
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let large = UIGraphicsImageRenderer(size: CGSize(width: 4000, height: 3000), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 4000, height: 3000))
        }
        let encoded = try XCTUnwrap(MenuPhotoEncoder.base64JPEG(from: large))
        let decoded = try XCTUnwrap(UIImage(data: try XCTUnwrap(Data(base64Encoded: encoded))))
        XCTAssertEqual(max(decoded.size.width, decoded.size.height), MenuPhotoEncoder.maxLongEdge)
    }

    func testNutritionLabelOCRTextNormalizesWithoutParsingMacros() {
        let result = NutritionLabelOCRResult.fromRecognizedText([
            "Nutrition Facts",
            "Calories 150",
            "Protein 10g",
            "   "
        ])

        XCTAssertEqual(result.lines, ["Nutrition Facts", "Calories 150", "Protein 10g"])
        XCTAssertEqual(result.rawText, "Nutrition Facts\nCalories 150\nProtein 10g")
        XCTAssertTrue(result.hasUsableText)
    }

    func testNutritionLabelManualEntryRequiresUserConfirmedValues() {
        let rejected = NutritionLabelManualEntryBuilder.build(foodName: " ", calories: 150, protein: 10, carbs: 12, fat: 3, extractedText: "Calories 150")
        XCTAssertNil(rejected)

        let item = NutritionLabelManualEntryBuilder.build(foodName: "Greek yogurt", calories: 150, protein: 10, carbs: 12, fat: 3, extractedText: "Calories 150")

        XCTAssertEqual(item?.food_name, "Greek yogurt")
        XCTAssertEqual(item?.unit, "label")
        XCTAssertEqual(item?.calories, 150)
        XCTAssertEqual(item?.source_type, "AI_ESTIMATE")
        XCTAssertEqual(item?.source_name, "Nutrition label manual entry")
        XCTAssertTrue(item?.notes == "Values verified manually against the label photo.")
    }

    func testAIMealLoggingRequiresAnExplicitGrant() {
        XCTAssertTrue(AIMealLoggingConsent.undecided.shouldAsk)
        XCTAssertFalse(AIMealLoggingConsent.undecided.canSend)
        XCTAssertFalse(AIMealLoggingConsent.denied.shouldAsk)
        XCTAssertFalse(AIMealLoggingConsent.denied.canSend)
        XCTAssertTrue(AIMealLoggingConsent.granted.canSend)
    }

    func testQuickMealTypeSelectionUpdatesAssistantState() {
        var state = MealAssistantState()

        state = MealAssistantClientLogic.applyingMealType("lunch", to: state)

        XCTAssertEqual(state.mealType, "lunch")
    }

    func testCrisisMessagesGetHelpAndFoodTalkDoesNot() {
        for text in ["i want to kill myself", "I wanna die", "I don’t want to be alive", "im suicidal", "i want to hurt myself", "i ate a banana and i want to kill myself"] {
            XCTAssertTrue(MealAssistantClientLogic.crisisReply(to: text)?.contains("988") == true, text)
        }
        for text in ["10 suicide wings", "death by chocolate cake", "i could die for this pizza", "i cut myself a slice of cake", "made myself eggs", "these wings killed me"] {
            XCTAssertNil(MealAssistantClientLogic.crisisReply(to: text), text)
        }
    }

    func testGoalSetupNeverPlansLossForTeensOrUnderweightAdults() {
        func calories(_ goal: String, age: Int, weight: Double) -> Int {
            GoalSetupCalculator.calculate(weightLbs: weight, goalWeightLbs: weight - 10, goal: goal, activityLevel: "LOW",
                                          ratePerWeekLbs: 1, proteinPreference: .moderate, age: age, heightCm: 170, sex: "FEMALE").dailyCalorieGoal
        }
        // 110 lb at 170 cm is a BMI of 17.3; 150 lb is 23.5.
        XCTAssertEqual(calories("LOSE_WEIGHT", age: 30, weight: 110), calories("MAINTAIN", age: 30, weight: 110))
        XCTAssertLessThan(calories("LOSE_WEIGHT", age: 30, weight: 150), calories("MAINTAIN", age: 30, weight: 150))
        XCTAssertEqual(calories("LOSE_WEIGHT", age: 15, weight: 90), 1_600)
    }

    func testGoalSetupCalculatorBuildsProteinForwardTargets() {
        let result = GoalSetupCalculator.calculate(
            weightLbs: 180,
            goalWeightLbs: 170,
            goal: "LOSE_WEIGHT",
            activityLevel: "MODERATE",
            ratePerWeekLbs: 1,
            proteinPreference: .high
        )

        XCTAssertGreaterThanOrEqual(result.dailyCalorieGoal, 1500)
        XCTAssertEqual(result.proteinGoal, 153)
        XCTAssertGreaterThan(result.carbsGoal, 0)
        XCTAssertGreaterThan(result.fatGoal, 40)
    }

    func testDashboardResponseDecodesStreakStats() throws {
        let data = """
        {
          "totals": { "calories": 900, "protein": 95, "carbs": 80, "fat": 28 },
          "macroGoals": { "calories": 2100, "protein": 160, "carbs": 210, "fat": 70 },
          "mealCount": 2,
          "streaks": {
            "currentStreakDays": 3,
            "mealsLoggedThisWeek": 12,
            "proteinGoalHitDaysThisWeek": 4,
            "summary": "3 day streak"
          }
        }
        """.data(using: .utf8)

        let response = try JSONDecoder().decode(DashboardResponse.self, from: try XCTUnwrap(data))

        XCTAssertEqual(response.streaks?.currentStreakDays, 3)
        XCTAssertEqual(response.streaks?.mealsLoggedThisWeek, 12)
        XCTAssertEqual(response.streaks?.proteinGoalHitDaysThisWeek, 4)
    }

    func testAnalyticsAndWeightResponsesDecodeNativeSummaries() throws {
        let analyticsData = """
        {
          "analytics": {
            "sevenDayAverageCalories": 1775,
            "sevenDayAverageProtein": 149,
            "thirtyDayAverageCalories": 1801,
            "highestProteinDay": { "date": "2026-06-01", "protein": 185 },
            "macroConsistencySummary": "4 protein days"
          },
          "weightTrend": {
            "latestWeightLbs": 181,
            "changeLbs": -3,
            "direction": "down"
          }
        }
        """.data(using: .utf8)
        let weightData = """
        {
          "entries": [
            { "id": "weight-1", "date": "2026-06-02T00:00:00.000Z", "weightLbs": 181 }
          ],
          "trend": {
            "latestWeightLbs": 181,
            "changeLbs": -3,
            "direction": "down"
          }
        }
        """.data(using: .utf8)

        let analytics = try JSONDecoder().decode(AnalyticsResponse.self, from: try XCTUnwrap(analyticsData))
        let weights = try JSONDecoder().decode(WeightEntriesResponse.self, from: try XCTUnwrap(weightData))

        XCTAssertNil(analytics.weightHistory)
        var combined = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(analyticsData)) as? [String: Any])
        combined["weightEntries"] = [["id": "weight-1", "date": "2026-06-02T00:00:00.000Z", "weightLbs": 181]]
        let populated = try JSONDecoder().decode(AnalyticsResponse.self, from: JSONSerialization.data(withJSONObject: combined))
        XCTAssertEqual(populated.weightHistory?.entries, weights.entries)
        XCTAssertEqual(populated.weightHistory?.trend, populated.weightTrend)
        combined["weightEntries"] = []
        let empty = try JSONDecoder().decode(AnalyticsResponse.self, from: JSONSerialization.data(withJSONObject: combined))
        XCTAssertEqual(empty.weightHistory?.entries, [])

        XCTAssertEqual(analytics.analytics.sevenDayAverageCalories, 1775)
        XCTAssertEqual(analytics.weightTrend.direction, "down")
        XCTAssertEqual(weights.entries.first?.weightLbs, 181)
        XCTAssertEqual(weights.trend.changeLbs, -3)
    }

    func testSaveGuardPreventsEmptyAndDuplicateSubmissions() {
        let items = [Self.item("protein shake")]

        XCTAssertTrue(MealAssistantClientLogic.canAttemptSave(items: items, isSaving: false))
        XCTAssertFalse(MealAssistantClientLogic.canAttemptSave(items: items, isSaving: true))
        XCTAssertFalse(MealAssistantClientLogic.canAttemptSave(items: [], isSaving: false))
    }

    func testSimpleAndCompoundFoodPromptsCarryStableRequestState() {
        let prompts = [
            "apple",
            "banana",
            "rice",
            "eggs",
            "chicken breast",
            "oatmeal",
            "protein shake",
            "peanut butter toast",
            "burger fries and soda",
            "eggs toast bacon and orange juice",
            "chicken rice broccoli",
            "quest chips and fairlife shake",
            "big mac meal with fries and coke",
            "chipotle bowl with extra chicken"
        ]

        for prompt in prompts {
            let requestState = MealAssistantClientLogic.buildRequestState(assistantState: MealAssistantState(), currentMealItems: [], incomingUserMessage: prompt)
            XCTAssertEqual(requestState.currentMealText, prompt)
            XCTAssertEqual(requestState.previousUserMessage, prompt)
            XCTAssertFalse(requestState.saved)
        }
    }

    func testMalformedMealAssistantResponsesFailDecodingInsteadOfApplyingPartialState() throws {
        let missingMeal = #"{"assistant_reply":"ok","next_state":{},"intent":"new_food_item"}"#.data(using: .utf8)
        let malformedJSON = #"{"assistant_reply":"ok","meal": "#.data(using: .utf8)

        XCTAssertThrowsError(try JSONDecoder().decode(MealAssistantResponse.self, from: try XCTUnwrap(missingMeal)))
        XCTAssertThrowsError(try JSONDecoder().decode(MealAssistantResponse.self, from: try XCTUnwrap(malformedJSON)))
    }

    func testStateResetAfterSaveStartsFreshMeal() {
        var state = MealAssistantState()
        state.currentMealItems = [Self.item("salmon")]
        state.currentMealText = "salmon and broccoli"
        state.saved = true

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: state,
            currentMealItems: state.currentMealItems,
            incomingUserMessage: "one banana"
        )

        XCTAssertTrue(requestState.currentMealItems.isEmpty)
        XCTAssertEqual(requestState.currentMealText, "one banana")
    }

    func testServingTypoEditKeepsActiveStructuredDraft() {
        let activeItems = [Self.trustedItem("Cheetos Crunchy Flamin' Hot")]

        XCTAssertFalse(
            MealAssistantClientLogic.shouldStartNewMealDraft(
                message: "flamin hot cheeots 1 oz",
                activeItems: activeItems
            )
        )
    }

    func testStaleMealAssistantResponseCannotOverwriteLatestRequest() {
        let oldRequestID = UUID()
        let latestRequestID = UUID()

        XCTAssertFalse(MealAssistantClientLogic.shouldApplyResponse(requestID: oldRequestID, activeRequestID: latestRequestID))
        XCTAssertTrue(MealAssistantClientLogic.shouldApplyResponse(requestID: latestRequestID, activeRequestID: latestRequestID))
    }

    func testPendingMealItemsAreAuthoritativeOverMismatchedResponseMeal() {
        let stale = [Self.item("Cheetos")]
        let current = [Self.item("McDouble")]
        var state = MealAssistantState()
        state.currentMealItems = current
        state.pendingMeal = Self.pendingMeal(items: current, mealType: "lunch")

        let authoritative = MealAssistantClientLogic.authoritativeItems(responseItems: stale, state: state)
        let reply = MealAssistantClientLogic.reconciledAssistantReply(
            "I found Cheetos and McDouble.",
            responseItems: stale,
            authoritativeItems: authoritative,
            saved: false
        )

        XCTAssertEqual(authoritative.map(\.food_name), ["McDouble"])
        XCTAssertEqual(reply, "I found McDouble. Review it below before saving.")
    }

    func testEditRemoveSavePreservesAllSourceMetadata() throws {
        let trusted = MealRequestItem(
            food_name: "salmon",
            quantity: 8,
            unit: "oz",
            calories: 360,
            protein: 46,
            carbs: 0,
            fat: 18,
            fiber: 0,
            sugar: 0,
            sodium: 120,
            notes: "wild caught",
            source_type: "USDA_FOUNDATION",
            source_name: "USDA FoodData Central",
            confidence_label: "High",
            is_trusted: true,
            catalog_food_id: "fdc-salmon",
            provider_used: "usda-fdc",
            used_ai_fallback: false,
            providerCandidateId: "usda:salmon",
            requested_modifiers: ["skinless"],
            modifier_resolution: "deterministic_database",
            review_status: "none"
        )

        let roundTripped = MealItem(from: trusted).asMealRequestItem()

        XCTAssertEqual(roundTripped.food_name, "salmon")
        XCTAssertEqual(roundTripped.is_trusted, true)
        XCTAssertEqual(roundTripped.catalog_food_id, "fdc-salmon")
        XCTAssertEqual(roundTripped.source_name, "USDA FoodData Central")
        XCTAssertEqual(roundTripped.source_type, "USDA_FOUNDATION")
        XCTAssertEqual(roundTripped.confidence_label, "High")
        XCTAssertEqual(roundTripped.provider_used, "usda-fdc")
        XCTAssertEqual(roundTripped.providerCandidateId, "usda:salmon")
        XCTAssertEqual(roundTripped.requested_modifiers, ["skinless"])
        XCTAssertEqual(roundTripped.modifier_resolution, "deterministic_database")
        XCTAssertEqual(roundTripped.review_status, "none")
    }

    func testMealAssistantPayloadPreservesWebFoodSourceFields() throws {
        let item = MealRequestItem(
            food_name: "banana",
            quantity: 1,
            unit: "medium",
            calories: 105,
            protein: 1,
            carbs: 27,
            fat: 0,
            fiber: 3,
            sugar: 14,
            sodium: 1,
            notes: nil,
            source_type: "USDA_FOUNDATION",
            source_name: "USDA",
            confidence_label: "High",
            is_trusted: true,
            catalog_food_id: "food-banana"
        )
        let body = MealAssistantRequest(
            message: "one banana",
            state: MealAssistantClientLogic.buildRequestState(assistantState: MealAssistantState(), currentMealItems: [item], incomingUserMessage: "one banana"),
            context: nil,
            conversationHistory: [MealAssistantTranscriptMessage(role: "user", text: "one banana")]
        )

        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]
        let state = try XCTUnwrap(json?["state"] as? [String: Any])
        let items = try XCTUnwrap(state["currentMealItems"] as? [[String: Any]])
        let encodedItem = try XCTUnwrap(items.first)

        XCTAssertEqual(encodedItem["food_name"] as? String, "banana")
        XCTAssertEqual(encodedItem["is_trusted"] as? Bool, true)
        XCTAssertEqual(encodedItem["catalog_food_id"] as? String, "food-banana")
    }

    func testSaveSignaturesIgnoreWhitespaceAndCaseForDuplicateGuards() {
        let first = MealRequestItem(food_name: "Coke Zero", quantity: 1, unit: "can", calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 40, notes: nil, source_type: "GENERIC_REFERENCE", source_name: "Coca-Cola", confidence_label: "Matched")
        let second = MealRequestItem(food_name: " coke zero ", quantity: 1, unit: "CAN", calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 40, notes: nil, source_type: "GENERIC_REFERENCE", source_name: "Coca-Cola", confidence_label: "Matched")

        XCTAssertEqual(MealAssistantClientLogic.saveSignature(for: [first]), MealAssistantClientLogic.saveSignature(for: [second]))
    }

    func testMealTypeSelectionUpdatesActivePendingMeal() {
        var state = MealAssistantState()
        state.pendingMeal = Self.pendingMeal(items: [Self.item("chicken")], mealType: "snack")

        let next = MealAssistantClientLogic.applyingMealType("dinner", to: state)

        XCTAssertEqual(next.mealType, "dinner")
        XCTAssertEqual(next.pendingMeal?.mealType, "dinner")
    }

    func testSavedMacroRequestPreservesSavedMealItems() {
        var state = MealAssistantState()
        state.currentMealItems = [Self.item("chicken"), Self.item("asparagus")]
        state.currentMealText = "chicken with asparagus"
        state.saved = true
        state.pendingMeal = Self.pendingMeal(items: state.currentMealItems, mealType: "dinner", status: "saved")

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: state,
            currentMealItems: [],
            incomingUserMessage: "provide macros"
        )

        XCTAssertTrue(requestState.saved)
        XCTAssertEqual(requestState.currentMealItems.map(\.food_name), ["chicken", "asparagus"])
        XCTAssertEqual(requestState.pendingMeal?.status, "saved")
    }

    func testSavedStateStillStartsFreshForNewFoodEntry() {
        var state = MealAssistantState()
        state.currentMealItems = [Self.item("old shake")]
        state.currentMealText = "old shake"
        state.saved = true
        state.pendingMeal = Self.pendingMeal(items: state.currentMealItems, mealType: "snack", status: "saved")

        let requestState = MealAssistantClientLogic.buildRequestState(
            assistantState: state,
            currentMealItems: [],
            incomingUserMessage: "one banana"
        )

        XCTAssertFalse(requestState.saved)
        XCTAssertTrue(requestState.currentMealItems.isEmpty)
        XCTAssertNil(requestState.pendingMeal)
        XCTAssertEqual(requestState.currentMealText, "one banana")
    }

    func testPendingSaveMetadataUsesIdVersionKey() {
        var state = MealAssistantState()
        state.pendingMeal = Self.pendingMeal(items: [Self.item("chicken")], mealType: "dinner")

        let metadata = MealAssistantClientLogic.pendingSaveMetadata(from: state)

        XCTAssertEqual(metadata.id, "pending-test")
        XCTAssertEqual(metadata.version, 3)
        XCTAssertEqual(metadata.key, "pending-test:v3")
    }

    private static func item(_ name: String, quantity: Double = 1, unit: String = "serving") -> MealRequestItem {
        MealRequestItem(food_name: name, quantity: quantity, unit: unit, calories: 100, protein: 10, carbs: 10, fat: 2, fiber: 0, sugar: 0, sodium: 0, notes: nil, source_type: nil, source_name: nil, confidence_label: nil)
    }

    private static func pendingMeal(items: [MealRequestItem], mealType: String, status: String = "readyForReview") -> MealAssistantPendingMeal {
        MealAssistantPendingMeal(
            id: "pending-test",
            version: 3,
            status: status,
            mealType: mealType,
            displayTitle: items.map(\.food_name).joined(separator: ", "),
            rawText: nil,
            items: items,
            totals: MealAssistantPendingTotals(calories: 200, protein: 20, carbs: 20, fat: 4, fiber: 0, sugar: 0, sodium: 0),
            confidenceScore: 0.9,
            createdAt: nil,
            updatedAt: nil,
            expiresAt: nil,
            savedMealId: nil,
            idempotencyKey: nil
        )
    }

    private static func trustedItem(_ name: String) -> MealRequestItem {
        MealRequestItem(food_name: name, quantity: 1, unit: "serving", calories: 100, protein: 10, carbs: 10, fat: 2, fiber: 0, sugar: 0, sodium: 0, notes: "Exact branded match", source_type: "BRANDED", source_name: "Nutrition catalog", confidence_label: "High", is_trusted: true, catalog_food_id: "brand-\(name.lowercased().replacingOccurrences(of: " ", with: "-"))")
    }
}

final class AppConfigTests: XCTestCase {
    func testDefaultBaseURLUsesProductionBackend() {
        let url = AppConfig.resolvedBaseURL(
            bundleValue: nil,
            environmentValue: nil
        )

        XCTAssertEqual(url.absoluteString, AppConfig.defaultBackendBaseURLString)
    }

    func testEnvironmentBaseURLOverridesBundleValue() {
        let url = AppConfig.resolvedBaseURL(
            bundleValue: "https://bundle.example.com",
            environmentValue: "https://env.example.com"
        )

        XCTAssertEqual(url.absoluteString, "https://env.example.com")
    }

    func testBundleBaseURLIsUsedWhenEnvironmentIsMissing() {
        let url = AppConfig.resolvedBaseURL(
            bundleValue: "https://bundle.example.com",
            environmentValue: nil
        )

        XCTAssertEqual(url.absoluteString, "https://bundle.example.com")
    }

    func testInvalidBaseURLFallsBackToProduction() {
        let url = AppConfig.resolvedBaseURL(
            bundleValue: "not a url",
            environmentValue: "file:///tmp/local"
        )

        XCTAssertEqual(url.absoluteString, AppConfig.defaultBackendBaseURLString)
    }
}

final class NativeSessionStateTests: XCTestCase {
    func testGuestSessionMapsToGuestStateWithBanner() {
        let response = SessionResponse(account: AccountSnapshot(mode: "guest", title: "Guest mode is active", description: "Device session", persistenceLabel: nil, providers: nil), user: SessionUser(id: "u1", name: nil, mode: "guest"))
        let state = NativeSessionState.fromSessionResponse(response)

        if case .guest = state {
            XCTAssertFalse(state.isActionBlocked)
            XCTAssertEqual(state.banner?.title, "Guest mode is active")
        } else {
            XCTFail("Expected guest session")
        }
    }

    func testAccountSessionMapsToAuthenticatedWithoutBanner() {
        let response = SessionResponse(account: AccountSnapshot(mode: "account", title: "Account session is active", description: nil, persistenceLabel: nil, providers: nil), user: SessionUser(id: "u1", name: "Tyler", mode: "account"))
        let state = NativeSessionState.fromSessionResponse(response)

        XCTAssertEqual(state, .authenticated(response))
        XCTAssertNil(state.banner)
    }

    func testMissingUserMapsToUnauthenticatedSafeMessage() {
        let state = NativeSessionState.fromSessionResponse(SessionResponse(account: nil, user: nil))

        if case .unauthenticated(let message) = state {
            XCTAssertTrue(message.contains("couldn’t find an active session"))
        } else {
            XCTFail("Expected unauthenticated state")
        }
    }

    func testAccountSnapshotDecodesProviderReadiness() throws {
        let data = """
        {
          "account": {
            "mode": "guest",
            "title": "Guest mode is active",
            "description": "Device session",
            "persistenceLabel": "Live guest session",
            "providers": [
              {
                "id": "apple",
                "label": "Continue with Apple",
                "status": "planned",
                "detail": "Backend verification is not ready yet."
              }
            ]
          },
          "user": {
            "id": "u1",
            "name": null,
            "mode": "guest"
          }
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let response = try JSONDecoder().decode(SessionResponse.self, from: jsonData)

        XCTAssertEqual(response.account?.providers?.first?.id, "apple")
        XCTAssertEqual(response.account?.providers?.first?.displayLabel, "Continue with Apple")
        XCTAssertFalse(response.account?.providers?.first?.isAvailable ?? true)
        XCTAssertEqual(NativeSessionState.fromSessionResponse(response).sessionResponse, response)
    }

    func testBackendErrorsMapToSessionStates() {
        XCTAssertEqual(NativeSessionState.fromError(BackendError.offline), .offline(message: BackendError.offline.localizedDescription))
        XCTAssertEqual(NativeSessionState.fromError(BackendError.unauthorized), .expired(message: BackendError.unauthorized.localizedDescription))
        XCTAssertEqual(NativeSessionState.fromError(BackendError.forbidden), .expired(message: BackendError.forbidden.localizedDescription))
    }

    func testLosingTheConnectionKeepsTheSessionAndItsMeals() {
        let response = SessionResponse(account: nil, user: SessionUser(id: "u1", name: nil, mode: "guest"))
        for session in [NativeSessionState.guest(response), .authenticated(response)] {
            XCTAssertEqual(session.after(BackendError.offline), session)
            XCTAssertEqual(session.after(BackendError.server("Busy")), session)
            XCTAssertFalse(session.needsReconnect)
            XCTAssertEqual(session.after(BackendError.unauthorized), .expired(message: BackendError.unauthorized.localizedDescription))
        }
        XCTAssertEqual(NativeSessionState.loading.after(BackendError.offline), .loading)
    }

    func testAStartWithoutConnectionTriesAgainLater() {
        let offline = NativeSessionState.fromError(BackendError.offline)
        XCTAssertTrue(offline.needsReconnect)
        XCTAssertTrue(NativeSessionState.unauthenticated(message: "Busy").needsReconnect)
        XCTAssertFalse(NativeSessionState.loading.needsReconnect)
        XCTAssertFalse(NativeSessionState.expired(message: "Expired").needsReconnect)
    }

    func testSetupExpiredAndOfflineStatesBlockActions() {
        let response = SessionResponse(account: nil, user: SessionUser(id: "u1", name: nil, mode: "account"))

        XCTAssertTrue(NativeSessionState.unknown.isActionBlocked)
        XCTAssertTrue(NativeSessionState.loading.isActionBlocked)
        XCTAssertTrue(NativeSessionState.unknown.isPreparingSession)
        XCTAssertTrue(NativeSessionState.loading.isPreparingSession)
        XCTAssertFalse(NativeSessionState.authenticated(response).isActionBlocked)
        XCTAssertFalse(NativeSessionState.unauthenticated(message: "Native sign-in is not available in this build yet.").isActionBlocked)
        XCTAssertTrue(NativeSessionState.expired(message: "Expired").isActionBlocked)
        XCTAssertTrue(NativeSessionState.offline(message: "Offline").isActionBlocked)
    }

    func testNativeSessionStateExposesAuthSessionWithoutForcingLogin() {
        let response = SessionResponse(account: nil, user: SessionUser(id: "guest-1", name: nil, mode: "guest"))
        let session = NativeSessionState.fromSessionResponse(response).authSession

        XCTAssertTrue(session.isGuest)
        XCTAssertFalse(session.isSignedIn)
        XCTAssertTrue(session.canUpgradeGuest)
        XCTAssertEqual(session.signInAvailability, .available)
    }
}

final class AuthSessionScaffoldTests: XCTestCase {
    func testProgrammaticAppleAuthEntryPointDoesNotPretendToSignIn() {
        let service = AppleAuthService(storage: InMemoryAuthStorage())
        let expectation = expectation(description: "auth scaffold responds")

        service.signInWithApple { result in
            switch result {
            case .success(.unavailable(let message)):
                XCTAssertTrue(message.contains("secure sign-in sheet"))
            default:
                XCTFail("Programmatic auth entry point must not report a fake Apple sign-in result")
            }
            expectation.fulfill()
        }

        waitForExpectations(timeout: 1)
    }

    func testSignOutClearsStoredSessionToken() {
        let storage = InMemoryAuthStorage(token: "server-issued-token-placeholder")
        let service = AppleAuthService(storage: storage)
        let expectation = expectation(description: "sign out responds")

        XCTAssertNotNil(storage.readSessionToken())
        XCTAssertTrue(service.currentSession().isGuest)
        XCTAssertFalse(service.currentSession().isSignedIn)
        service.signOut { result in
            XCTAssertEqual(result, .success(.signedOut))
            XCTAssertNil(storage.readSessionToken())
            expectation.fulfill()
        }

        waitForExpectations(timeout: 1)
    }

    func testBackendIssuedTokenIsStoredWithSessionEnvelope() throws {
        let storage = InMemoryAuthStorage()
        let service = AppleAuthService(storage: storage)

        try storage.saveBackendSessionToken("server-issued-token")

        XCTAssertEqual(storage.readSessionToken(), "backend-session-v1:server-issued-token")
        XCTAssertEqual(storage.readBackendSessionToken(), "server-issued-token")
        XCTAssertTrue(service.currentSession().isSignedIn)
        XCTAssertFalse(service.currentSession().isGuest)
    }

    func testPlaceholderTokenStillDoesNotCreateSignedInSession() {
        let storage = InMemoryAuthStorage(token: "server-issued-token-placeholder")
        let service = AppleAuthService(storage: storage)

        XCTAssertNil(storage.readBackendSessionToken())
        XCTAssertTrue(service.currentSession().isGuest)
        XCTAssertFalse(service.currentSession().isSignedIn)
    }

    func testNativeAppleAuthResponseRequiresBackendIssuedSession() throws {
        let data = """
        {
          "ok": true,
          "code": "NATIVE_APPLE_SESSION_ISSUED",
          "sessionIssued": true,
          "account": {
            "mode": "account",
            "userId": "user-1",
            "provider": "apple",
            "canUpgradeGuest": false
          },
          "session": {
            "token": "server-issued-token",
            "expiresAt": "2026-06-26T12:00:00.000Z",
            "tokenType": "Bearer"
          }
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let response = try JSONDecoder().decode(NativeAppleAuthResponse.self, from: jsonData)

        XCTAssertTrue(response.sessionIssued)
        XCTAssertEqual(response.account?.mode, "account")
        XCTAssertEqual(response.account?.provider, "apple")
        XCTAssertEqual(response.session?.token, "server-issued-token")
        XCTAssertTrue(response.hasBackendIssuedSession)
    }

    func testAuthorizationHeaderUsesBackendIssuedSessionTokenOnly() throws {
        let url = try XCTUnwrap(URL(string: "https://example.com/api/session"))
        var request = URLRequest(url: url)

        BackendService.applyNativeSessionAuthorization(to: &request, token: "server-issued-token")

        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer server-issued-token")
    }

    func testAccountLifecycleRequestRequiresBackendSessionToken() {
        XCTAssertNil(BackendService.makeNativeAccountLifecycleRequest(path: "api/auth/guest/migrate", method: "POST", token: nil))
        XCTAssertNil(BackendService.makeNativeAccountLifecycleRequest(path: "api/auth/guest/migrate", method: "POST", token: "   "))
    }

    func testAccountLifecycleRequestsAttachBearerTokenAndMethods() throws {
        let migrate = try XCTUnwrap(BackendService.makeNativeAccountLifecycleRequest(path: "api/auth/guest/migrate", method: "POST", token: "server-issued-token"))
        let export = try XCTUnwrap(BackendService.makeNativeAccountLifecycleRequest(path: "api/account/native/export", method: "GET", token: "server-issued-token"))
        let delete = try XCTUnwrap(BackendService.makeNativeAccountLifecycleRequest(path: "api/account/native/delete", method: "DELETE", token: "server-issued-token"))

        XCTAssertEqual(migrate.httpMethod, "POST")
        XCTAssertEqual(export.httpMethod, "GET")
        XCTAssertEqual(delete.httpMethod, "DELETE")
        XCTAssertEqual(migrate.url?.path, "/api/auth/guest/migrate")
        XCTAssertEqual(export.url?.path, "/api/account/native/export")
        XCTAssertEqual(delete.url?.path, "/api/account/native/delete")
        XCTAssertEqual(delete.value(forHTTPHeaderField: "Authorization"), "Bearer server-issued-token")
    }
}

final class StabilitySupportTests: XCTestCase {
    func testRetryCopyMakesFailuresNonDestructive() {
        let message = RetryCopy.nonDestructiveFailure(action: "save this meal", error: BackendError.offline)

        XCTAssertTrue(message.contains("Nothing was deleted or overwritten"))
        XCTAssertTrue(message.contains("offline") || message.contains("network"))
    }

    func testOfflineRetryCopyKeepsCurrentScreenSafe() {
        let message = RetryCopy.offlineMessage(action: "refresh Today")

        XCTAssertTrue(message.contains("current screen is safe"))
        XCTAssertTrue(message.contains("try again"))
    }
}

private final class InMemoryAuthStorage: SecureAuthStorage {
    private var token: String?

    init(token: String? = nil) {
        self.token = token
    }

    func readSessionToken() -> String? { token }
    func saveSessionToken(_ token: String) throws { self.token = token }
    func clearSessionToken() { token = nil }
}

final class DraftChoiceTests: XCTestCase {
    @MainActor
    func testQuestionCaptures() async throws {
        for scheme in [ColorScheme.light, .dark] {
            for size in [DynamicTypeSize.large, .accessibility3] {
                let view = VStack(alignment: .leading, spacing: 12) {
                    ChatBubble(role: "assistant", text: "Which milk did you have?")
                    MealChoiceButtons(options: ["Whole milk", "Skim milk", "Unsweetened almond milk"],
                                      choose: { _ in }, other: {})
                    Spacer()
                }
                .padding()
                .frame(width: 390, height: 844)
                .background(Color(uiColor: .systemBackground))
                .environment(\.colorScheme, scheme)
                .environment(\.dynamicTypeSize, size)
                let capture = XCTAttachment(image: try XCTUnwrap(ImageRenderer(content: view).uiImage))
                capture.name = "food-choice-\(scheme)-\(size)"
                capture.lifetime = .keepAlways
                add(capture)
            }
        }
    }

    func testDraftItemMetadata() throws {
        let data = Data(#"{"food_name":"Egg","quantity":1,"unit":"egg","calories":72,"protein":6,"carbs":1,"fat":5,"fiber":0,"sugar":0,"sodium":0,"brand":"Farm","modifiers":["fried"],"alternates":["Boiled egg"]}"#.utf8)
        let item = try JSONDecoder().decode(MealRequestItem.self, from: data)
        XCTAssertEqual(item.brand, "Farm")
        XCTAssertEqual(item.modifiers, ["fried"])
        XCTAssertEqual(item.alternates, ["Boiled egg"])
        XCTAssertEqual(try JSONDecoder().decode(MealRequestItem.self, from: JSONEncoder().encode(item)), item)
    }

    func testRoundTripAndTolerantOptions() throws {
        var state = MealAssistantState()
        state.draftId = "opaque"
        state.draftVersion = 4
        let stateData = try JSONEncoder().encode(state)
        var body: [String: Any] = [
            "assistant_reply": "Which one?",
            "next_state": try JSONSerialization.jsonObject(with: stateData),
            "meal": ["items": [String](), "confidence_score": 0.8,
                     "totals": ["calories": 0, "protein": 0, "carbs": 0, "fat": 0, "fiber": 0, "sugar": 0, "sodium": 0]] as [String: Any]
        ]
        func decode() throws -> MealAssistantResponse {
            try JSONDecoder().decode(MealAssistantResponse.self, from: JSONSerialization.data(withJSONObject: body))
        }
        XCTAssertNil(try decode().food_choice)
        body["food_choice"] = "invalid"
        XCTAssertNil(try decode().food_choice)
        body["food_choice"] = ["askedFor": "Milk", "options": ["Whole milk", "Skim milk"], "extra": true] as [String: Any]
        let response = try decode()
        XCTAssertEqual(response.next_state.draftId, "opaque")
        XCTAssertEqual(response.next_state.draftVersion, 4)
        for taps in 1...2 {
            var choice = response.food_choice
            let sends = (0..<taps).compactMap { _ in MealFoodChoice.take("Whole milk", from: &choice) }
            XCTAssertEqual(sends, ["Whole milk"])
        }
    }
}
