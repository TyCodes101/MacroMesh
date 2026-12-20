import XCTest

final class DesignTourUITests: XCTestCase {
    @MainActor
    func testStoreScreens() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "filled")
        waitForTarget(app, calories: "1450")
        capture(app, "store-01-today")
        app.tabBars.buttons["Log"].tap()
        XCTAssertTrue(app.textFields["Meal description"].waitForExistence(timeout: 10))
        capture(app, "store-02-log")
        app.tabBars.buttons["History"].tap()
        XCTAssertTrue(app.scrollViews["Meal history"].waitForExistence(timeout: 10))
        capture(app, "store-03-history")
        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Weight trend"].firstMatch.waitForExistence(timeout: 10))
        capture(app, "store-04-progress")
    }

    @MainActor
    func testDesignTour() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "filled")
        waitForTarget(app, calories: "1450")
        capture(app, "01-today-filled")

        app.tabBars.buttons["Log"].tap()
        XCTAssertTrue(app.navigationBars["Log"].waitForExistence(timeout: 10))
        capture(app, "03-log-idle")
        app.textFields["Meal description"].tap()
        let done = app.navigationBars["Log"].buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(app.tabBars.buttons["Log"].waitForNonExistence(timeout: 5))
        capture(app, "19-log-typing")
        done.tap()
        XCTAssertTrue(app.tabBars.buttons["Log"].waitForExistence(timeout: 5))

        let search = app.buttons["Food Search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        XCTAssertTrue(search.isHittable)
        search.tap()
        let query = app.textFields["Search foods"]
        XCTAssertTrue(query.waitForExistence(timeout: 10))
        query.tap()
        query.typeText("chicken")
        let result = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Review Chicken bowl and yogurt,")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 10))
        let keyboardTutorial = app.buttons["Continue"].firstMatch
        if keyboardTutorial.isHittable { keyboardTutorial.tap() }
        reveal(result, in: app)
        capture(app, "04-log-search")
        result.tap()

        let review = app.staticTexts["Review meal"]
        // The estimate is a heading directly below the navigation bar, not a scroll target.
        XCTAssertTrue(review.waitForExistence(timeout: 10))
        XCTAssertTrue(review.isHittable)
        XCTAssertGreaterThanOrEqual(review.frame.minY, app.navigationBars.firstMatch.frame.maxY)
        XCTAssertLessThanOrEqual(review.frame.maxY, app.textFields["Meal description"].frame.minY)
        XCTAssertEqual(review.label, "About 560 calories.")
        XCTAssertTrue(app.buttons["Meal type"].exists)
        capture(app, "05-review-mixed-sources")
        let save = app.buttons["Save meal"]
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        XCTAssertTrue(save.isHittable)
        XCTAssertTrue(app.frame.contains(save.frame))
        XCTAssertTrue(app.frame.contains(app.buttons["Send meal description"].frame))
        save.tap()
        XCTAssertTrue(app.staticTexts["Meal saved"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.tabBars.buttons["Today"].isSelected)
        capture(app, "06-save-confirmation")
        waitForTarget(app, calories: "2010")

        app.tabBars.buttons["History"].tap()
        XCTAssertTrue(app.scrollViews["Meal history"].waitForExistence(timeout: 10))
        capture(app, "07-history")
        app.tabBars.buttons["Progress"].tap()
        XCTAssertTrue(app.staticTexts["Weight trend"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Weigh-ins"].firstMatch.waitForExistence(timeout: 10))
        revealProgressContent("progress-weigh-ins-chart", in: app)
        capture(app, "08-progress")

        revealProgressContent("progress-calorie-comparison", in: app)
        capture(app, "18-progress-calorie-goal")
        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 10))
        let settings = app.descendants(matching: .any).matching(identifier: "profile-settings").firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        capture(app, "09-profile")

        launch(app, scenario: "empty")
        waitForTarget(app, calories: "0")
        capture(app, "02-today-empty")
        launch(app, scenario: "error")
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "today-recovery").firstMatch.waitForExistence(timeout: 10))
        capture(app, "11-today-error")
        launch(app, scenario: "setup")
        XCTAssertTrue(app.buttons["Get started"].waitForExistence(timeout: 10))
        capture(app, "10-first-run")
    }

    @MainActor
    func testLogSupportingTools() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "empty")
        app.tabBars.buttons["Log"].tap()
        XCTAssertTrue(app.navigationBars["Log"].waitForExistence(timeout: 10))

        for (tool, title, dismissal, name) in [
            ("Scan Barcode", "Scan Barcode", "Close", "13-log-barcode"),
            ("Scan Label", "Scan Label", "Close", "14-log-nutrition-label"),
            ("Enter Barcode", "Enter Barcode", "Close", "15-log-enter-barcode"),
            ("Quick Add", "Quick Add", "Cancel", "16-log-quick-add"),
            ("Custom Food", "Custom Food", "Cancel", "17-log-custom-food")
        ] {
            app.buttons["More food tools"].tap()
            app.buttons[tool].tap()
            let bar = app.navigationBars[title]
            XCTAssertTrue(bar.waitForExistence(timeout: 10))
            capture(app, name)
            bar.buttons[dismissal].tap()
            XCTAssertTrue(app.navigationBars["Log"].waitForExistence(timeout: 10))
        }
    }

    @MainActor
    func testGuestCanOpenAccountExportShareSheet() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "export")
        app.tabBars.buttons["Profile"].tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 10))
        let export = app.buttons["Export account data"]
        let profile = app.descendants(matching: .any).matching(identifier: "profile-settings").firstMatch
        XCTAssertTrue(profile.waitForExistence(timeout: 10))
        for _ in 0..<12 where !export.isHittable {
            if export.exists, export.frame.midY < app.frame.height * 0.15 {
                profile.swipeDown()
            } else {
                profile.swipeUp(velocity: .fast)
            }
        }
        XCTAssertTrue(export.isHittable)
        XCTAssertTrue(app.staticTexts["Guest mode"].firstMatch.exists)
        let deletion = app.buttons["Delete my data"]
        if deletion.isHittable {
            deletion.tap()
            XCTAssertTrue(app.buttons["Delete all guest data"].waitForExistence(timeout: 5))
            capture(app, "20-delete-confirmation")
            app.buttons["Cancel"].tap()
        }
        export.tap()

        let descendants = app.descendants(matching: .any)
        let saveToFiles = descendants.matching(identifier: "Save to Files").firstMatch
        // At accessibility sizes, iOS can group the file actions under More.
        let fileActions = descendants.matching(NSPredicate(
            format: "identifier == %@ OR label == %@ OR (identifier == %@ AND label == %@)",
            "Save to Files", "Save to Files", "actionGroupCell", "More"
        )).firstMatch
        let deadline = Date().addingTimeInterval(10)
        let actionsAreReady = fileActions.waitForExistence(timeout: 10)
        if !actionsAreReady { capture(app, "account-export-share-failure") }
        XCTAssertTrue(actionsAreReady, "Expected the share sheet to show Save to Files or its More group.")
        if fileActions.identifier == "actionGroupCell" {
            // The largest-text cell includes space to the right of the More control.
            let moreControl = fileActions.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5))
            moreControl.tap()
        }
        let saveActionExists = saveToFiles.waitForExistence(timeout: max(0, deadline.timeIntervalSinceNow))
        if !saveActionExists { capture(app, "account-export-save-action-failure") }
        XCTAssertTrue(saveActionExists)
        capture(app, "12-account-export-share")
    }

    @MainActor
    private func launch(_ app: XCUIApplication, scenario: String) {
        if app.state != .notRunning { app.terminate() }
        switch scenario {
        case "setup": app.launchArguments = ["--macromesh-onboarding-testing"]
        case "export": app.launchArguments = ["--macromesh-skip-onboarding"]
        default: app.launchArguments = ["--macromesh-ui-testing", "--macromesh-skip-onboarding"]
        }
        app.launchArguments += ["-AppleLocale", "en_US"]
        if let size = ProcessInfo.processInfo.environment["MACROMESH_TOUR_CONTENT_SIZE"] {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
        }
        app.launchEnvironment["CALORIE_COMPASS_BASE_URL"] = "http://127.0.0.1:8765/tour/\(scenario)"
        app.launch()
        if scenario == "export" {
            let eligibility = app.buttons["Yes, I’m 13 or older"]
            if eligibility.exists { eligibility.tap() }
            XCTAssertTrue(app.tabBars.buttons["Profile"].waitForExistence(timeout: 10))
        }
    }

    @MainActor
    private func waitForTarget(_ app: XCUIApplication, calories: String) {
        let target = app.descendants(matching: .any).matching(identifier: "today-calorie-target").firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 10))
        let match = NSPredicate { _, _ in
            (target.value as? String)?.replacingOccurrences(of: ",", with: "")
                .hasPrefix("\(calories) of ") == true
        }
        let ready = XCTNSPredicateExpectation(predicate: match, object: target)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
    }

    @MainActor
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        // The larger simulator has space for the standard XCTest hit point.
        // On the compact simulator, the composer may cover an otherwise hittable control.
        let needsComposerClearance = app.frame.width < 420
        let safeTop = app.frame.height * 0.16
        let safeBottom = app.frame.height * 0.58
        let upper = app.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.24))
        let lower = app.coordinate(withNormalizedOffset: CGVector(dx: 0.52, dy: 0.56))
        for _ in 0..<12 {
            if !needsComposerClearance, element.isHittable { return }
            let position = element.exists ? element.frame.midY : safeBottom + 1
            if position >= safeTop, position <= safeBottom, element.isHittable { return }
            if position < safeTop {
                upper.press(forDuration: 0.05, thenDragTo: lower)
            } else {
                lower.press(forDuration: 0.05, thenDragTo: upper)
            }
        }
        print(app.debugDescription)
        XCTFail("Could not bring \(element) into the usable viewport.")
    }

    @MainActor
    private func revealProgressContent(_ identifier: String, in app: XCUIApplication) {
        let element = app.descendants(matching: .any).matching(identifier: identifier).firstMatch
        XCTAssertTrue(element.waitForExistence(timeout: 10))
        let viewport = app.frame.insetBy(dx: 0, dy: app.frame.height * 0.16)
        let upper = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.43))
        let lower = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.70))
        for _ in 0..<12 {
            let frame = element.frame
            if viewport.contains(frame), element.isHittable { return }
            let (start, end) = frame.minY < viewport.minY ? (upper, lower) : (lower, upper)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        print(app.debugDescription)
        XCTFail("Could not show the full \(identifier) inside the Progress viewport.")
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = name
        capture.lifetime = .keepAlways
        add(capture)
    }
}
