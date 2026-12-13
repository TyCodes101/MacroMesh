import Foundation
import Sentry
import XCTest
@testable import CalorieCompass

final class AccountExportTests: XCTestCase {
    func testDiagnosticConsentAndScrubbing() throws {
        XCTAssertFalse(CrashReporting.enabled("", consent: true))
        XCTAssertFalse(CrashReporting.enabled("https://example@invalid.example/1", consent: false))
        let event = Event(level: .error)
        event.message = SentryMessage(formatted: "toast and eggs")
        event.extra = ["meal": "toast and eggs"]
        event.user = User(userId: "person")
        event.tags = ["meal": "toast and eggs"]
        let exception = Exception(value: "Could not log toast and eggs", type: "NSInvalidArgumentException")
        let frame = Frame()
        frame.function = "LogChatView.send()"
        frame.instructionAddress = "0x1000"
        exception.stacktrace = SentryStacktrace(frames: [frame], registers: [:])
        let mechanism = Mechanism(type: "nsexception")
        mechanism.desc = "toast and eggs"
        exception.mechanism = mechanism
        event.exceptions = [exception]
        let thread = SentryThread(threadId: 0)
        thread.crashed = true
        thread.stacktrace = exception.stacktrace
        event.threads = [thread]
        let image = DebugMeta()
        image.debugID = "ABC"
        event.debugMeta = [image]
        event.context = ["os": ["name": "iOS"], "device": ["model": "iPhone16,1"], "meal": ["text": "toast and eggs"]]
        let safe = try XCTUnwrap(CrashReporting.scrub(event))
        XCTAssertEqual(safe.message?.formatted, "Native error")
        XCTAssertNil(safe.extra?["meal"])
        XCTAssertNil(safe.user)
        XCTAssertNil(safe.tags)
        XCTAssertEqual(safe.exceptions?.first?.type, "NSInvalidArgumentException")
        XCTAssertEqual(safe.exceptions?.first?.value, "")
        XCTAssertEqual(safe.exceptions?.first?.mechanism?.type, "nsexception")
        XCTAssertNil(safe.exceptions?.first?.mechanism?.desc)
        XCTAssertEqual(safe.exceptions?.first?.stacktrace?.frames.first?.function, "LogChatView.send()")
        XCTAssertEqual(safe.threads?.first?.crashed?.boolValue, true)
        XCTAssertEqual(safe.debugMeta?.first?.debugID, "ABC")
        XCTAssertEqual(safe.context?["device"]?["model"] as? String, "iPhone16,1")
        XCTAssertNil(safe.context?["meal"])
        let all = String(describing: safe.serialize())
        XCTAssertFalse(all.contains("toast and eggs"))
    }

    func testUsesQuotedAndBareFilenames() {
        XCTAssertEqual(AccountExportFile.filename(from: #"attachment; filename="Meals and goals.json""#), "Mealsandgoals.json")
        XCTAssertEqual(AccountExportFile.filename(from: "attachment; filename=meals-and-goals"), "meals-and-goals.json")
    }

    func testPrefersUTF8FilenameAndFallsBackWhenItIsInvalid() {
        XCTAssertEqual(
            AccountExportFile.filename(from: #"attachment; filename="backup.json"; filename*=UTF-8''my%20meals.json"#),
            "mymeals.json"
        )
        XCTAssertEqual(
            AccountExportFile.filename(from: #"attachment; filename*=UTF-8''bad%ZZ; filename="backup.json""#),
            "backup.json"
        )
    }

    func testStripsTraversalPathComponentsAndControlCharacters() {
        let traversal = #"attachment; filename="../../elsewhere\..\...my..meals.JSON""#
        XCTAssertEqual(AccountExportFile.filename(from: traversal), "mymeals.json")
        let encoded = "attachment; filename*=UTF-8''%2E%2E%2F%00meals%0A.json"
        XCTAssertEqual(AccountExportFile.filename(from: encoded), "meals.json")
    }

    func testFallsBackToLocalDateForEmptyOrMissingFilename() throws {
        let calendar = Calendar(identifier: .gregorian)
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 5, day: 27, hour: 12)))
        for header in [nil, "attachment", "attachment; filename=", #"attachment; filename="..""#] {
            XCTAssertEqual(
                AccountExportFile.filename(from: header, now: now),
                "macromesh-export-2026-05-27.json"
            )
        }
    }

    func testWritesExactBytesWithCompleteProtectionAndRemovesTemporaryFolder() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let bytes = Data("{\n  \"profile\": {\"name\": \"Guest\"},\n  \"meals\": []\n}\n".utf8)
        let export = AccountExportFile(data: bytes, contentDisposition: "attachment; filename=export.json")
        let prepared = try export.writeTemporaryCopy(under: root)
        let folder = prepared.url.deletingLastPathComponent()
        XCTAssertNotNil(UUID(uuidString: folder.lastPathComponent))
        XCTAssertEqual(prepared.url.lastPathComponent, "export.json")
        XCTAssertEqual(try Data(contentsOf: prepared.url), bytes)

        let attributes = try FileManager.default.attributesOfItem(atPath: prepared.url.path)
        let protection = attributes[.protectionKey] as? String
        #if targetEnvironment(simulator)
        if let protection { XCTAssertEqual(protection, FileProtectionType.complete.rawValue) }
        #else
        XCTAssertEqual(protection, FileProtectionType.complete.rawValue)
        #endif

        prepared.remove()
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }
}
