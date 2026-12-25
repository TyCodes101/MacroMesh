// ProfileViewTests.swift
// MacroMesh iOS
import XCTest
@testable import CalorieCompass
import SwiftUI
import UIKit
import UserNotifications

@MainActor
private final class FakeMealNotificationCenter: MealNotificationCenter {
    var status: UNAuthorizationStatus = .authorized
    var requests = [String: UNNotificationRequest]()
    var removed = [String]()
    var prompts = 0
    func authorization() async -> UNAuthorizationStatus { status }
    func requestPermission() async throws -> Bool { prompts += 1; status = .denied; return false }
    func pendingIDs() async -> [String] { Array(requests.keys) }
    func remove(_ ids: [String]) {
        removed += ids
        for id in ids { requests.removeValue(forKey: id) }
    }
    func add(_ request: UNNotificationRequest) async throws { requests[request.identifier] = request }
}

final class MealReminderTests: XCTestCase {
    @MainActor
    func testSevenDaysEachAndMondayWithoutRepeats() {
        let calendar = self.calendar("UTC")
        let requests = MealReminderScheduler.requests(settings: MealReminderSettings(enabled: Set(ReminderSlot.allCases)),
            meals: [], now: date(2, calendar: calendar), calendar: calendar)
        XCTAssertEqual(requests.count, 22)
        XCTAssertEqual(Set(requests.map(\.identifier)).count, 22)
        XCTAssertTrue(requests.allSatisfy { $0.trigger?.repeats == false })
        XCTAssertTrue(requests.contains { $0.identifier == "macromesh.meal.weighIn.2026-12-07" })
        XCTAssertTrue(MealReminderScheduler.requests(settings: MealReminderSettings(), meals: [],
            now: date(2, calendar: calendar), calendar: calendar).isEmpty)
    }

    @MainActor
    func testPastSlotsAndCoveredSlotsAreSkippedOnlyToday() {
        let calendar = self.calendar("UTC")
        let settings = MealReminderSettings(enabled: Set(ReminderSlot.meals))
        let now = date(9, calendar: calendar)
        let breakfast = ReminderMeal(type: nil, loggedAt: now)
        let lunch = ReminderMeal(type: "lunch", loggedAt: now)
        let snack = ReminderMeal(type: "snack", loggedAt: now)
        func ids(_ meals: [ReminderMeal]) -> [String] {
            MealReminderScheduler.requests(settings: settings, meals: meals, now: now, calendar: calendar).map(\.identifier)
        }
        XCTAssertFalse(ids([]).contains("macromesh.meal.breakfast.2026-12-05"))
        XCTAssertEqual(MealReminderScheduler.coveredSlots(meals: [breakfast, lunch], now: now, calendar: calendar), [.breakfast, .lunch])
        XCTAssertFalse(ids([lunch]).contains("macromesh.meal.lunch.2026-12-05"))
        XCTAssertTrue(ids([lunch]).contains("macromesh.meal.lunch.2026-12-06"))
        XCTAssertEqual(ids([breakfast, lunch, snack]).count, 18)
    }

    @MainActor
    func testTimeZoneRebuildAndDeniedAccess() async {
        let defaults = UserDefaults(suiteName: "reminder-tests-\(UUID())")!
        let center = FakeMealNotificationCenter()
        let scheduler = MealReminderScheduler(center: center, defaults: defaults)
        center.status = .notDetermined
        await scheduler.setEnabled(true, for: .lunch)
        XCTAssertEqual(center.prompts, 1)
        XCTAssertTrue(scheduler.settings.enabled.isEmpty)
        XCTAssertTrue(center.requests.isEmpty)

        let utc = calendar("UTC")
        let west = calendar("America/Los_Angeles")
        let now = date(2, calendar: utc)
        defaults.set(try? JSONEncoder().encode(MealReminderSettings(enabled: [.lunch])), forKey: MealReminderSettings.key)
        center.status = .authorized
        let enabled = MealReminderScheduler(center: center, defaults: defaults)
        await enabled.reschedule(now: now, calendar: utc)
        let initialIDs = Set(center.requests.keys)
        XCTAssertEqual(initialIDs.count, 7)
        await enabled.reschedule(now: now, calendar: west)
        XCTAssertTrue(initialIDs.isSubset(of: Set(center.removed)))
        let trigger = center.requests.values.first?.trigger as? UNCalendarNotificationTrigger
        XCTAssertNil(trigger?.dateComponents.timeZone, "A set time zone would ring lunch at 2 AM after a flight")
        XCTAssertEqual(trigger?.dateComponents.hour, 12)
        XCTAssertNotNil(trigger?.nextTriggerDate())
        center.status = .denied
        await enabled.reschedule(now: now, calendar: west)
        XCTAssertTrue(center.requests.isEmpty)
        XCTAssertTrue(enabled.settings.enabled.isEmpty)
    }

    private func calendar(_ zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }

    private func date(_ hour: Int, calendar: Calendar) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 12, day: 5, hour: hour))!
    }
}

final class UsageEventTests: XCTestCase {
    func testReviewPromptRequiresThreeDistinctDaysAndHonorsCooldown() {
        let today = Date(timeIntervalSince1970: 800_000)
        let days: Set = ["2026-11-25", "2026-11-30", "2026-12-03"]
        let old = today.addingTimeInterval(-3 * 24 * 60 * 60)
        func eligible(_ days: Set<String>, prior: String? = nil, date: Date? = nil,
                      onboarding: Bool = false, recovering: Bool = false, corrected: Bool = false) -> Bool {
            MealRatingPrompt.eligible(days: days, version: "2.0", previousVersion: prior, previousRequest: date,
                                     now: today, onboarding: onboarding, recovering: recovering, corrected: corrected)
        }
        XCTAssertTrue(eligible(days, prior: "1.0", date: old))
        XCTAssertFalse(eligible(["2026-12-03", "2026-12-03"]))
        XCTAssertFalse(eligible(days, prior: "2.0"))
        XCTAssertFalse(eligible(days, prior: "1.0", date: old.addingTimeInterval(1)))
        XCTAssertFalse(eligible(days, onboarding: true))
        XCTAssertFalse(eligible(days, recovering: true))
        XCTAssertFalse(eligible(days, corrected: true))
    }
    func testFoodReportFieldsMatchTheServerShape() {
        XCTAssertEqual(FoodReportFields.foodKey("Chick-fil-A® Spicy  Deluxe!"), "chick fil a spicy deluxe")
        XCTAssertLessThanOrEqual(FoodReportFields.foodKey(String(repeating: "pad thai ", count: 30)).count, 80)
        var item = MealRequestItem(food_name: "Big Mac", quantity: 1, unit: "sandwich", calories: 590, protein: 25, carbs: 46, fat: 34,
                                   fiber: 3, sugar: 9, sodium: 1050, notes: nil, source_type: "OFFICIAL_RESTAURANT", source_name: "McDonald's", confidence_label: "Verified")
        XCTAssertEqual(FoodReportFields.label(item), "verified")
        XCTAssertEqual(FoodReportFields.rung(item), "restaurant_official")
        item.source_type = "AI_ESTIMATE"
        XCTAssertEqual(FoodReportFields.label(item), "estimate")
        XCTAssertEqual(FoodReportFields.rung(item), "ai_estimate")
        XCTAssertEqual(UsageEvent.foodReported.rawValue, "food_reported")
    }
    func testQueueCapsAndBatchesAndDropsOldestInOrder() {
        var queue = UsageEventQueue()
        for index in 0..<210 {
            queue.enqueue(UsageEventPayload(.open, now: Date(timeIntervalSince1970: Double(index))))
        }
        XCTAssertEqual(queue.entries.count, 200)
        XCTAssertEqual(queue.batch.count, 25)
        XCTAssertEqual(queue.batch.first?.payload.occurredAt.timeIntervalSince1970, 10)
        let sent = queue.beginBatch()
        XCTAssertEqual(sent.first?.attempts, 1)
        queue.acknowledge(sent, success: true)
        XCTAssertEqual(queue.entries.count, 175)
        XCTAssertEqual(queue.batch.first?.payload.occurredAt.timeIntervalSince1970, 35)
    }

    func testQueueDropsAfterThreeRetries() {
        var queue = UsageEventQueue()
        queue.enqueue(UsageEventPayload(.open))
        for attempt in 1...4 {
            let batch = queue.beginBatch()
            XCTAssertEqual(batch.first?.attempts, attempt)
            queue.acknowledge(batch, success: false)
        }
        XCTAssertTrue(queue.entries.isEmpty)
    }

    @MainActor
    func testOptOutClearsAndDeletionResetsIdentity() {
        let defaults = UserDefaults(suiteName: "usage-tests-\(UUID())")!
        let telemetry = Telemetry(defaults: defaults, send: { _ in true })
        telemetry.record(.setupStarted)
        XCTAssertTrue(telemetry.queue.entries.isEmpty, "Usage stats are opt-in")
        telemetry.setEnabled(true)
        telemetry.record(.setupStarted)
        XCTAssertEqual(telemetry.queue.entries.count, 1)
        XCTAssertNotNil(defaults.string(forKey: Telemetry.installKey))
        telemetry.setEnabled(false)
        telemetry.record(.setupCompleted)
        XCTAssertTrue(telemetry.queue.entries.isEmpty)
        telemetry.setEnabled(true)
        telemetry.record(.open)
        telemetry.dataDeleted(isGuest: true)
        XCTAssertTrue(telemetry.queue.entries.isEmpty)
        XCTAssertNil(defaults.string(forKey: Telemetry.installKey))
    }

    func testMealSizesAreBucketed() {
        XCTAssertEqual([1, 2, 3, 4, 12].map(MealUsageSource.bucket), ["1", "2-3", "2-3", "4+", "4+"])
    }
}

final class ProfileViewTests: XCTestCase {
    func testFirstRunEligibilityAndSkip() {
        let defaults = UserDefaults(suiteName: "setup-tests-\(UUID())")!
        let guest = ProfileData(name: "Guest")
        XCTAssertTrue(OnboardingState.shouldShow(completedVersion: 0, profile: guest, arguments: []))
        XCTAssertFalse(OnboardingState.shouldShow(completedVersion: 0, profile: ProfileData(name: "Guest", dailyCalorieGoal: 2300), arguments: []))
        XCTAssertFalse(OnboardingState.shouldShow(completedVersion: 0, profile: guest, arguments: ["--macromesh-ui-testing"]))
        defaults.set(OnboardingState.version, forKey: OnboardingState.completionKey)
        XCTAssertFalse(OnboardingState.shouldShow(completedVersion: defaults.integer(forKey: OnboardingState.completionKey),
            profile: guest, arguments: []))
        XCTAssertTrue(OnboardingState.needsTargets(profile: guest, arguments: []))
    }

    func testAgeGateTeenGoalsAndAdultFormula() throws {
        var draft = GoalSetupDraft(profile: ProfileData(name: "Guest", age: 12, heightCm: 170, weightLbs: 145),
                                   locale: Locale(identifier: "en_US"), sex: "FEMALE")
        draft.goal = "LOSE_WEIGHT"
        XCTAssertTrue(draft.isUnderage)
        XCTAssertNil(draft.result)
        draft.age = "16"
        XCTAssertEqual(draft.goals.map(\.id), ["MAINTAIN"])
        XCTAssertEqual(draft.result?.goal, "MAINTAIN")
        draft.age = "35"
        let adult = try XCTUnwrap(draft.result)
        XCTAssertEqual(adult.targets, GoalSetupCalculator.calculate(weightLbs: adult.weightLbs, goalWeightLbs: nil,
            goal: "LOSE_WEIGHT", activityLevel: "MODERATE", ratePerWeekLbs: 1, proteinPreference: .high,
            age: 35, heightCm: 170, sex: "FEMALE"))
        XCTAssertEqual(adult.applying(to: nil).age, 35)
    }

    func testMeasurementConversionsRoundTrip() {
        // Every height from 3 to 8 feet, in half inches, comes back as typed after it is saved in whole centimeters.
        for halfInches in 72..<192 {
            let typed = (halfInches / 24, Double(halfInches % 24) / 2)
            let saved = SetupUnits.centimeters(feet: typed.0, inches: typed.1).rounded()
            let shown = SetupUnits.feetAndInches(saved)
            XCTAssertEqual(shown.0, typed.0, "\(typed)")
            XCTAssertEqual(shown.1, typed.1, "\(typed)")
        }
        XCTAssertEqual(SetupUnits.kilograms(SetupUnits.pounds(74.82)), 74.82, accuracy: 0.000_001)
    }

    func testSavedHeightShowsRoundInches() {
        func fields(_ centimeters: Int) -> [String] {
            let draft = GoalSetupDraft(profile: ProfileData(name: "Guest", age: 35, heightCm: centimeters, weightLbs: 145),
                                       locale: Locale(identifier: "en_US"))
            return [draft.height, draft.inches]
        }
        XCTAssertEqual(fields(170), ["5", "7"])
        XCTAssertEqual(fields(169), ["5", "6.5"])
        XCTAssertEqual(fields(183), ["6", "0"])
    }

    func testProfileDataDecodesBackendPayload() throws {
        let data = """
        {
          "name": "Tyler",
          "age": 34,
          "heightCm": 180,
          "weightLbs": 175.5,
          "goal": "maintain",
          "activityLevel": "moderate",
          "dailyCalorieGoal": 2400,
          "proteinGoal": 160,
          "nutritionPreferences": "High protein"
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let profile = try JSONDecoder().decode(ProfileData.self, from: jsonData)

        XCTAssertEqual(profile.name, "Tyler")
        XCTAssertEqual(profile.age, 34)
        XCTAssertEqual(profile.heightCm, 180)
        XCTAssertEqual(profile.weightLbs, 175.5)
        XCTAssertEqual(profile.dailyCalorieGoal, 2400)
        XCTAssertEqual(profile.proteinGoal, 160)
        XCTAssertEqual(profile.nutritionPreferences, "High protein")
    }

    func testProfileDataAllowsMissingOptionalFields() throws {
        let data = #"{"name":"Guest"}"#.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let profile = try JSONDecoder().decode(ProfileData.self, from: jsonData)

        XCTAssertEqual(profile.name, "Guest")
        XCTAssertNil(profile.age)
        XCTAssertNil(profile.heightCm)
        XCTAssertNil(profile.weightLbs)
        XCTAssertNil(profile.dailyCalorieGoal)
        XCTAssertNil(profile.proteinGoal)
        XCTAssertNil(profile.nutritionPreferences)
    }

    func testProfileDataEncodesSavePayload() throws {
        let profile = ProfileData(
            name: "Tyler",
            age: nil,
            heightCm: 180,
            weightLbs: nil,
            goal: "maintain",
            activityLevel: "moderate",
            dailyCalorieGoal: 2400,
            proteinGoal: 160,
            nutritionPreferences: nil
        )

        let encoded = try JSONEncoder().encode(profile)
        let decoded = try JSONDecoder().decode(ProfileData.self, from: encoded)

        XCTAssertEqual(decoded, profile)
    }

    func testAccountManagementVisibilityRequiresBackendAccountSession() {
        let guestContent = AccountManagementContent.visibility(for: .guest)
        XCTAssertFalse(guestContent.canUseAccountActions)
        XCTAssertTrue(guestContent.message?.contains("Sign in with Apple") == true)

        let accountSession = AuthSession(
            mode: .account,
            userId: "user-1",
            displayName: nil,
            provider: .apple,
            canUpgradeGuest: false,
            signInAvailability: .available
        )
        let accountContent = AccountManagementContent.visibility(for: accountSession)

        XCTAssertTrue(accountContent.canUseAccountActions)
        XCTAssertNil(accountContent.message)
    }

    func testDeleteConfirmationCopyIsExplicitAndScoped() {
        XCTAssertEqual(AccountManagementContent.deleteConfirmationTitle, "Delete account?")
        XCTAssertTrue(AccountManagementContent.deleteConfirmationMessage.contains("MacroMesh account"))
        XCTAssertTrue(AccountManagementContent.guestDeleteConfirmationMessage.contains("guest session"))
    }

    func testProfileOptionalCopyHelpersKeepGuestDefaultsPolished() {
        let profile = ProfileData(
            name: " ",
            age: nil,
            heightCm: nil,
            weightLbs: nil,
            goal: nil,
            activityLevel: nil,
            dailyCalorieGoal: nil,
            proteinGoal: nil,
            nutritionPreferences: " "
        )

        XCTAssertNil(profile.name.nilIfBlankForTesting)
        XCTAssertNil(profile.nutritionPreferences?.nilIfBlankForTesting)
    }

    func testMigrationResultSummarizesMovedAndSkippedCounts() throws {
        let data = """
        {
          "ok": true,
          "code": "GUEST_DATA_MIGRATION_COMPLETED",
          "result": {
            "status": "migrated",
            "accountUserId": "account-1",
            "guestUserId": "guest-1",
            "migrated": {
              "profile": 1,
              "meals": 2,
              "reusableMeals": 1,
              "dailyLogs": 1,
              "weightEntries": 1
            },
            "skipped": {
              "profile": 0,
              "meals": 0,
              "reusableMeals": 1,
              "dailyLogs": 0,
              "weightEntries": 0
            }
          }
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let response = try JSONDecoder().decode(NativeGuestMigrationResponse.self, from: jsonData)

        XCTAssertEqual(response.result?.migrated.total, 6)
        XCTAssertEqual(response.result?.skipped.total, 1)
        XCTAssertTrue(response.successMessage.contains("6 items moved"))
        XCTAssertTrue(response.successMessage.contains("1 skipped"))
    }

    func testNativeAccountExportDecodesWithoutTokenHashes() throws {
        let data = """
        {
          "ok": true,
          "code": "NATIVE_ACCOUNT_EXPORT_READY",
          "exportedAt": "2026-05-27T12:00:00.000Z",
          "account": {
            "userId": "user-1",
            "name": "Apple User",
            "email": null,
            "demo": false
          },
          "meals": [
            {
              "id": "meal-1",
              "mealType": "LUNCH",
              "rawText": "Chicken bowl",
              "items": []
            }
          ],
          "nativeSessions": [
            {
              "id": "session-1",
              "expiresAt": "2026-06-27T12:00:00.000Z",
              "revokedAt": null
            }
          ]
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let response = try JSONDecoder().decode(NativeAccountExportResponse.self, from: jsonData)

        XCTAssertEqual(response.account?.userId, "user-1")
        XCTAssertEqual(response.meals?.count, 1)
        XCTAssertEqual(response.nativeSessions?.first?.id, "session-1")
        XCTAssertTrue(response.successMessage.contains("1 meals"))
    }

    func testNativeAccountDeleteDecodesRevokedSessionCount() throws {
        let data = """
        {
          "ok": true,
          "code": "NATIVE_ACCOUNT_DELETED",
          "deleted": {
            "profile": 1,
            "meals": 2,
            "reusableMeals": 1,
            "dailyLogs": 3,
            "weightEntries": 1,
            "authProviders": 1
          },
          "revokedSessions": 2
        }
        """.data(using: .utf8)

        let jsonData = try XCTUnwrap(data)
        let response = try JSONDecoder().decode(NativeAccountDeleteResponse.self, from: jsonData)

        XCTAssertEqual(response.deleted?.totalAccountDataRows, 9)
        XCTAssertEqual(response.revokedSessions, 2)
        XCTAssertTrue(response.successMessage.contains("Account data deleted"))
    }
}

final class FoodReportCaptureTests: XCTestCase {
    @MainActor
    func testPhoneReportSheet() {
        let item = MealRequestItem(food_name: "Big Mac", quantity: 1, unit: "sandwich", calories: 590, protein: 25, carbs: 46, fat: 34,
                                   fiber: 3, sugar: 9, sodium: 1050, notes: nil, source_type: "OFFICIAL_RESTAURANT", source_name: "McDonald's", confidence_label: "Verified")
        let frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        for (name, style, size) in [("light", ColorScheme.light, DynamicTypeSize.large),
                                    ("dark", ColorScheme.dark, DynamicTypeSize.large),
                                    ("large-text", ColorScheme.light, DynamicTypeSize.accessibility3)] {
            let host = UIHostingController(rootView: FoodReportSheet(mealID: "demo", items: [item], onDone: {})
                .environment(\.colorScheme, style).dynamicTypeSize(size))
            let window = UIWindow(frame: frame)
            window.rootViewController = host
            window.isHidden = false
            host.view.frame = frame
            host.view.layoutIfNeeded()
            let image = UIGraphicsImageRenderer(bounds: frame).image { context in
                host.view.layer.render(in: context.cgContext)
            }
            let capture = XCTAttachment(image: image)
            capture.name = "report-" + name
            capture.lifetime = .keepAlways
            add(capture)
            window.isHidden = true
        }
    }
}
