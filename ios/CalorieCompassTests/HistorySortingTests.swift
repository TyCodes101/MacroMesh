import XCTest
@testable import CalorieCompass

final class HistorySortingTests: XCTestCase {
    func testGroupsNewestDayFirstAndMealsNewestFirst() {
        let meals: [MealResponse] = [
            MealResponse(id: "1", mealType: "lunch", rawText: "A", date: "2026-06-03T12:00:00Z", createdAt: nil, confidenceScore: nil, totalCalories: 500, totalProtein: 20, totalCarbs: 50, totalFat: 10, itemCount: nil, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: nil),
            MealResponse(id: "2", mealType: "dinner", rawText: "B", date: "2026-06-02T18:00:00Z", createdAt: nil, confidenceScore: nil, totalCalories: 600, totalProtein: 30, totalCarbs: 60, totalFat: 15, itemCount: nil, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: nil),
            MealResponse(id: "3", mealType: "snack", rawText: "C", date: "2026-06-03T08:00:00Z", createdAt: nil, confidenceScore: nil, totalCalories: 200, totalProtein: 10, totalCarbs: 20, totalFat: 5, itemCount: nil, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: nil),
        ]

        let now = ISO8601DateFormatter().date(from: "2026-06-03T20:00:00Z")!
        let groups = HistorySorting.groupMealsByDay(meals, now: now)

        XCTAssertEqual(groups.count, 2)
        XCTAssertEqual(groups[0].meals.map(\.id), ["1", "3"])
        XCTAssertEqual(groups[1].meals.map(\.id), ["2"])
    }

    private func calendar(_ zone: String) throws -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: zone))
        return calendar
    }

    private func meal(_ id: String, day: String, createdAt: String, calories: Double = 500) -> MealResponse {
        MealResponse(id: id, mealType: "lunch", rawText: id, date: "\(day)T00:00:00.000Z", createdAt: createdAt, confidenceScore: nil, totalCalories: calories, totalProtein: 0, totalCarbs: 0, totalFat: 0, itemCount: 1, trustedCount: nil, estimatedCount: nil, coverageSummary: nil, items: nil)
    }

    func testWeekKeepsItsMealsWhenClocksChangeAtMidnight() throws {
        // In Cairo, April 30, 2027 starts at 1 AM.
        let cairo = try calendar("Africa/Cairo")
        let meals = [meal("before", day: "2027-04-29", createdAt: "2027-04-29T10:00:00Z", calories: 700),
                     meal("change", day: "2027-04-30", createdAt: "2027-04-30T09:00:00Z", calories: 900),
                     meal("week", day: "2027-04-23", createdAt: "2027-04-23T10:00:00Z", calories: 400)]
        for now in ["2027-04-30T10:00:00Z", "2027-05-02T10:00:00Z"] {
            let date = try XCTUnwrap(ISO8601DateFormatter().date(from: now))
            let days = HistoryWeek.build(meals: meals, weeksAgo: 0, now: date, calendar: cairo).days
            XCTAssertEqual(days.count, 7)
            XCTAssertEqual(days.map(\.calories).filter { $0 > 0 }, [700, 900], now)
            XCTAssertEqual(HistoryWeek.build(meals: meals, weeksAgo: 1, now: date, calendar: cairo).averageCalories, 400, now)
        }
    }

    func testMealsKeepTheirDayAndOrderAfterAFlight() throws {
        // Breakfast and dinner on December 25 in Tokyo, opened later in Los Angeles.
        let meals = [meal("breakfast", day: "2026-12-25", createdAt: "2026-12-24T23:00:00Z"),
                     meal("dinner", day: "2026-12-25", createdAt: "2026-12-25T10:00:00Z")]
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-26T20:00:00Z"))
        let losAngeles = try calendar("America/Los_Angeles")
        let groups = HistorySorting.groupMealsByDay(meals, now: now, calendar: losAngeles)
        XCTAssertEqual(groups.map(\.day), [try XCTUnwrap(losAngeles.date(from: DateComponents(year: 2026, month: 12, day: 25)))])
        XCTAssertEqual(groups.first?.meals.map(\.id), ["dinner", "breakfast"])
    }

    func testSearchesFoodSourceMealTypeAndMacrosThenAppliesFilters() throws {
        let restaurantItem = MealRequestItem(
            food_name: "Cava Chicken Bowl",
            quantity: 1,
            unit: "bowl",
            calories: 620,
            protein: 45,
            carbs: 58,
            fat: 22,
            fiber: 8,
            sugar: 6,
            sodium: 980,
            notes: nil,
            source_type: "OFFICIAL_RESTAURANT",
            source_name: "Cava official nutrition",
            confidence_label: "Verified",
            is_trusted: true
        )
        let meals: [MealResponse] = [
            MealResponse(id: "1", mealType: "lunch", rawText: "Chicken bowl", date: "2026-06-03T12:00:00Z", createdAt: nil, confidenceScore: 0.96, totalCalories: 620, totalProtein: 45, totalCarbs: 58, totalFat: 22, itemCount: 1, trustedCount: 1, estimatedCount: 0, coverageSummary: nil, items: [restaurantItem]),
            MealResponse(id: "2", mealType: "snack", rawText: "Apple", date: "2026-05-01T12:00:00Z", createdAt: nil, confidenceScore: 0.9, totalCalories: 95, totalProtein: 0, totalCarbs: 25, totalFat: 0, itemCount: 1, trustedCount: 1, estimatedCount: 0, coverageSummary: nil, items: nil),
        ]
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-06-04T12:00:00Z"))

        XCTAssertEqual(HistorySorting.filteredMeals(meals, query: "cava 620 calories", filter: .all, now: now).map(\.id), ["1"])
        XCTAssertEqual(HistorySorting.filteredMeals(meals, query: "", filter: .highProtein, now: now).map(\.id), ["1"])
        XCTAssertEqual(HistorySorting.filteredMeals(meals, query: "", filter: .lunch, now: now).map(\.id), ["1"])
        XCTAssertEqual(HistorySorting.filteredMeals(meals, query: "", filter: .recent, now: now).map(\.id), ["1"])
    }

    func testDisplayedNutritionRoundsLikeTheWebApp() {
        // The web app shows Math.round(value); iOS used to truncate with Int(value).
        XCTAssertEqual(249.7.displayWhole, 250)
        XCTAssertEqual(249.4.displayWhole, 249)
        XCTAssertEqual(102.5.displayWhole, 103)
        XCTAssertEqual(0.0.displayWhole, 0)
        XCTAssertEqual((-2.5).displayWhole, -2)
        XCTAssertEqual(Double.nan.displayWhole, 0)
    }
}
