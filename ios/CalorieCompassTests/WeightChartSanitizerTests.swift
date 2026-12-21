import XCTest
@testable import CalorieCompass

final class WeightChartSanitizerTests: XCTestCase {
    func testFiltersInvalidAndDedupesLatestPerDay() {
        let entries: [WeightEntry] = [
            WeightEntry(id: "a", date: "2026-06-03T08:00:00Z", weightLbs: 200),
            WeightEntry(id: "b", date: "2026-06-03T20:00:00Z", weightLbs: 199), // same day, later
            WeightEntry(id: "c", date: "2026-06-02T10:00:00Z", weightLbs: 0), // invalid
        ]

        let now = ISO8601DateFormatter().date(from: "2026-06-03T21:00:00Z")!
        let sanitized = WeightChartSanitizer.sanitize(entries: entries, now: now)
        XCTAssertEqual(sanitized.map(\.id), ["a", "b"])

        let deduped = WeightChartSanitizer.dedupeLatestPerDay(sanitized)
        XCTAssertEqual(deduped.count, 1)
        XCTAssertEqual(deduped.first?.id, "b")
        XCTAssertEqual(deduped.first?.weight, 199)
    }

    func testWeighInStaysOnItsCalendarDay() throws {
        for zone in ["America/Los_Angeles", "UTC", "Asia/Tokyo"] {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = try XCTUnwrap(TimeZone(identifier: zone))
            let date = try XCTUnwrap(DateParser.weighInDate("2026-12-21T00:00:00.000Z", calendar: calendar))
            XCTAssertEqual(DateParser.calendarDayString(from: date, calendar: calendar), "2026-12-21", zone)
        }
        // A real moment is left alone.
        XCTAssertEqual(DateParser.weighInDate("2026-12-21T15:30:00Z"), DateParser.parseMealDate("2026-12-21T15:30:00Z"))
        XCTAssertNil(DateParser.weighInDate(nil))
    }
}

