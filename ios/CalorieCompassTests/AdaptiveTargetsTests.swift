import XCTest
import HealthKit
@testable import CalorieCompass

final class AdaptiveTargetsTests: XCTestCase {
    func testCombinedSyncRetainsUpdatesAndDeletions() {
        let first = HealthWeightSyncResponse(inserted: 400, updated: 0, deleted: 0, latestWeightLbs: 179)
        let next = HealthWeightSyncResponse(inserted: 0, updated: 1, deleted: 3, latestWeightLbs: 178)
        let total = first.addingPage(next)
        XCTAssertEqual(total.latestWeightLbs, 178)
        XCTAssertEqual(total.syncSummary, "Apple Health weigh-ins: 400 added, 1 updated, 3 removed.")
    }

    func testCoachingRespectsBothRemainingGoals() throws {
        func meal(trusted: Int) throws -> MealResponse {
            let json = #"{"rawText":"Yogurt","totalCalories":120,"totalProtein":12,"itemCount":1,"trustedCount":\#(trusted)}"#
            return try JSONDecoder().decode(MealResponse.self, from: Data(json.utf8))
        }
        let food = try meal(trusted: 1)
        XCTAssertNil(MealCoach.suggestion(caloriesLeft: 90, proteinLeft: 20, meals: [food]))
        XCTAssertNil(MealCoach.suggestion(caloriesLeft: 200, proteinLeft: 0, meals: [food]))
        XCTAssertTrue(MealCoach.suggestion(caloriesLeft: 200, proteinLeft: 20, meals: [food])?.contains("Yogurt") == true)
        let uncertain = try meal(trusted: 0)
        XCTAssertNil(MealCoach.suggestion(caloriesLeft: 200, proteinLeft: 20, meals: [uncertain]))
    }

    private var newYork: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York")!
        return calendar
    }

    func testWeighInFilesUnderTheLocalDayNotUTC() {
        // 9:30 PM in New York on Dec 3 is already Dec 4 in UTC.
        let evening = ISO8601DateFormatter().date(from: "2026-12-04T02:30:00Z")!
        let sample = HealthWeightMapper.makeSample(id: "AAAAAAAA-1", date: evening, pounds: 181.26, bodyFatPercent: 22.04, calendar: newYork)
        XCTAssertEqual(sample?.day, "2026-12-03")
        XCTAssertEqual(sample?.weightLbs, 181.3)
        XCTAssertEqual(sample?.bodyFatPercent, 22.0)
    }

    func testWeighInKeepsTheDayOfTheZoneItWasTakenIn() {
        let evening = ISO8601DateFormatter().date(from: "2026-12-04T02:30:00Z")!
        var tokyo = Calendar(identifier: .gregorian)
        tokyo.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        func day(_ metadata: [String: Any]?) -> String? {
            let weight = HKQuantitySample(type: HKQuantityType(.bodyMass), quantity: HKQuantity(unit: .pound(), doubleValue: 180),
                                          start: evening, end: evening, metadata: metadata)
            return HealthWeightMapper.sample(from: weight, bodyFat: [], calendar: tokyo)?.day
        }
        XCTAssertEqual(day([HKMetadataKeyTimeZone: "America/New_York"]), "2026-12-03")
        XCTAssertEqual(day(nil), "2026-12-04")
    }

    func testFirstImportIsSplitIntoServerSizedPages() {
        let samples = (0..<905).map {
            HealthWeightSample(externalId: "id-\($0)", day: "2026-12-01", weightLbs: 180, bodyFatPercent: nil, measuredAt: "2026-12-01T07:00:00-05:00")
        }
        let pages = HealthWeightMapper.pages(samples: samples, deleted: ["gone-1"], size: 400)
        XCTAssertEqual(pages.map(\.samples.count), [400, 400, 105])
        XCTAssertEqual(pages[0].deletedExternalIds, ["gone-1"])
        XCTAssertTrue(pages[1].deletedExternalIds.isEmpty)
    }

    func testDeletionOnlySyncStillSendsOnePage() {
        let pages = HealthWeightMapper.pages(samples: [], deleted: ["gone-1"], size: 400)
        XCTAssertEqual(pages.count, 1)
        XCTAssertEqual(pages[0].deletedExternalIds, ["gone-1"])
    }

    func testTodayReloadsWhenTheAppComesBackOnANewDay() {
        let evening = ISO8601DateFormatter().date(from: "2026-12-04T02:30:00Z")! // Dec 3, 9:30 PM in New York
        XCTAssertEqual(DashboardFreshness.onReturn(lastLoadedAt: evening, now: evening.addingTimeInterval(10 * 3600), calendar: newYork), .newDay)
        XCTAssertEqual(DashboardFreshness.onReturn(lastLoadedAt: evening, now: evening.addingTimeInterval(60), calendar: newYork), .refresh)
        XCTAssertEqual(DashboardFreshness.onReturn(lastLoadedAt: evening, now: evening.addingTimeInterval(5), calendar: newYork), .current)
        XCTAssertEqual(DashboardFreshness.onReturn(lastLoadedAt: evening, now: evening.addingTimeInterval(-3600), calendar: newYork), .refresh)
        XCTAssertEqual(DashboardFreshness.onReturn(lastLoadedAt: nil, now: evening, calendar: newYork), .current)
    }

    func testEveryDeletionIsSentWhenThereAreMoreThanOnePage() {
        let deleted = (0..<905).map { "gone-\($0)" }
        let pages = HealthWeightMapper.pages(samples: [], deleted: deleted, size: 400)
        XCTAssertEqual(pages.map(\.deletedExternalIds.count), [400, 400, 105])
        XCTAssertEqual(pages.flatMap(\.deletedExternalIds), deleted)
    }

    func testReadingsTheServerRejectsDoNotBlockTheSync() {
        let now = Date()
        XCTAssertNil(HealthWeightMapper.makeSample(id: "AAAAAAAA-1", date: now, pounds: 12, bodyFatPercent: nil))
        let glitch = HealthWeightMapper.makeSample(id: "AAAAAAAA-2", date: now, pounds: 180, bodyFatPercent: 0)
        XCTAssertEqual(glitch?.weightLbs, 180)
        XCTAssertNil(glitch?.bodyFatPercent)
    }

    func testADayWithNoMealsLeftIsTakenOutOfHealth() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 24, hour: 9)))
        let result = HealthWeightMapper.emptiedDays(
            written: ["2026-12-10", "2026-12-20", "2026-12-21", "2026-12-22"],
            totals: [DailyIntakeTotal(day: "2026-12-20", calories: 1_900), DailyIntakeTotal(day: "2026-12-22", calories: 0)],
            now: now, calendar: calendar
        )
        XCTAssertEqual(result.emptied, ["2026-12-21", "2026-12-22"])
        XCTAssertEqual(result.window.count, 7)
        XCTAssertTrue(result.window.contains("2026-12-17") && result.window.contains("2026-12-23"))
    }

    func testFoodDatabasesThatAskForCreditGetIt() {
        XCTAssertEqual(FoodDataCredit.required(for: ["FatSecret Platform", nil, "USDA FoodData Central"]), [.fatsecret])
        XCTAssertEqual(FoodDataCredit.required(for: ["open-food-facts"]), [.openFoodFacts])
        XCTAssertTrue(FoodDataCredit.required(for: ["Quick Add", nil]).isEmpty)
    }

    @MainActor
    func testAnotherAccountStartsAFreshHealthImport() throws {
        let suite = "health-owner-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let health = HealthSyncStore(defaults: defaults)
        let anchor = Data([1])
        defaults.set(anchor, forKey: HealthSyncStore.Keys.weightAnchor)
        health.prepareOwner("guest-1")
        XCTAssertEqual(defaults.data(forKey: HealthSyncStore.Keys.weightAnchor), anchor)
        health.prepareOwner("guest-1")
        XCTAssertEqual(defaults.data(forKey: HealthSyncStore.Keys.weightAnchor), anchor)
        health.prepareOwner("account-1")
        XCTAssertNil(defaults.data(forKey: HealthSyncStore.Keys.weightAnchor))
    }

    func testSettingsPatchSendsNullToClearAndOmitsUntouchedKeys() throws {
        let clear = AdaptiveSettingsPatch(goalWeightLbs: .some(nil))
        let json = String(data: try JSONEncoder().encode(clear), encoding: .utf8)
        XCTAssertEqual(json, "{\"goalWeightLbs\":null}")
        let enable = String(data: try JSONEncoder().encode(AdaptiveSettingsPatch(enabled: true)), encoding: .utf8)
        XCTAssertEqual(enable, "{\"enabled\":true}")
    }

    func testDecodesServerStateWithThreeNumbers() throws {
        let json = """
        {"settings":{"enabled":true,"goal":"LOSE_WEIGHT","goalWeightLbs":175,"weeklyRateLbs":1,"dailyCalorieGoal":2070,"proteinGoal":160},
         "preview":{"mode":"adaptive","confidence":"high","trendWeightLbs":200.1,"weeklyTrendChangeLbs":-1,"estimatedMaintenance":2570,
           "formulaMaintenance":2860,"measuredMaintenance":2500,
           "options":{"maintain":{"calories":2570,"ratePerWeekLbs":0},"lose":{"calories":2070,"ratePerWeekLbs":1},"gain":{"calories":2820,"ratePerWeekLbs":0.5}},
           "goalCalories":2070,"recommendedCalories":2070,"change":0,"macros":{"protein":160,"carbs":220,"fat":58},"goalReached":false,
           "limits":{"weeklyCapApplied":false,"floorApplied":false,"minorAdjustmentSkipped":false,"teenNoDeficit":false},
           "data":{"weighIns":21,"loggedDays":20,"windowDays":21,"spanDays":20},"needs":[],"summary":"Steady."},
         "lastCheckIn":null,"checkInDue":false,"nextCheckInDay":"2026-12-11","history":[],"recentIntake":[{"day":"2026-12-03","calories":1980}]}
        """
        let state = try JSONDecoder().decode(AdaptiveStateResponse.self, from: Data(json.utf8))
        XCTAssertTrue(state.preview.isMeasured)
        XCTAssertEqual(state.preview.options.maintain.calories, 2570)
        XCTAssertLessThan(state.preview.options.lose.calories, state.preview.options.maintain.calories)
        XCTAssertGreaterThan(state.preview.options.gain.calories, state.preview.options.maintain.calories)
        XCTAssertEqual(AdaptiveTargetsCopy.activeOption(goal: "LOSE_WEIGHT", goalReached: true), "MAINTAIN")
    }

    func testCheckInOnlyCountsAsAChangeWhenApplied() throws {
        let disabled = try JSONDecoder().decode(AdaptiveCheckInResponse.self, from: Data(#"{"status":"disabled"}"#.utf8))
        XCTAssertFalse(disabled.changedTargets)
    }
}
