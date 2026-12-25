import XCTest

final class FoodIntelligenceUITests: ScreenTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        executionTimeAllowance = 240
        app = XCUIApplication()
        app.launchArguments.append("--macromesh-ui-testing")
        app.launchEnvironment["CALORIE_COMPASS_BASE_URL"] = ProcessInfo.processInfo.environment["MACROMESH_UI_TEST_BASE_URL"]
            ?? "http://127.0.0.1:8765"
        app.launch()
    }

    private func attachScreenshot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    override func tearDownWithError() throws {
        if app.state != .notRunning {
            app.terminate()
        }
        app = nil
    }

    @MainActor
    func testLiveSearchReviewSaveAndHistoryUseOneNormalizedFood() throws {
        app.tab("Log").tap()
        let foodSearch = app.buttons["Food Search"]
        XCTAssertTrue(foodSearch.waitForExistence(timeout: 5))
        foodSearch.tap()

        let searchField = app.textFields["Search foods"]
        XCTAssertTrue(searchField.waitForExistence(timeout: 3))
        searchField.tap()
        searchField.typeText("kit")

        let resultsList = app.scrollViews["Food search results"]
        XCTAssertTrue(resultsList.waitForExistence(timeout: 3))
        func reviewButton(_ name: String) -> XCUIElement {
            resultsList.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Review \(name),")).firstMatch
        }
        let milkChocolate = reviewButton("KitKat Milk Chocolate")
        XCTAssertTrue(milkChocolate.waitForExistence(timeout: 5))
        XCTAssertTrue(milkChocolate.label.contains("210 calories"))
        XCTAssertTrue(milkChocolate.label.contains("1 bar"))
        XCTAssertTrue(reviewButton("KitKat King Size").exists)
        XCTAssertTrue(reviewButton("KitKat Mini").exists)
        let macros = resultsList.staticTexts["3 g protein, 27 g carbs, 11 g fat"]
        XCTAssertFalse(macros.exists)
        resultsList.buttons["Show details for KitKat Milk Chocolate"].tap()
        XCTAssertTrue(macros.waitForExistence(timeout: 2))
        XCTAssertFalse(app.staticTexts["Review meal"].exists)
        resultsList.buttons["Hide details for KitKat Milk Chocolate"].tap()
        XCTAssertFalse(macros.exists)
        let whiteCreme = reviewButton("KitKat White Creme")
        for _ in 0..<3 where !whiteCreme.exists {
            resultsList.swipeUp()
        }
        XCTAssertTrue(whiteCreme.waitForExistence(timeout: 3))

        for _ in 0..<3 where !milkChocolate.isHittable {
            resultsList.swipeDown()
        }
        XCTAssertTrue(milkChocolate.isHittable)
        milkChocolate.tap()
        XCTAssertTrue(app.staticTexts["Review meal"].waitForExistence(timeout: 3))
        let food = app.buttons["Review food KitKat Milk Chocolate"]
        XCTAssertTrue(food.waitForExistence(timeout: 3))
        let increase = app.buttons["Increase KitKat Milk Chocolate serving"]
        XCTAssertTrue(increase.exists, "Portion steppers stay on every food")
        let details = app.buttons["Pick a different food"]
        XCTAssertFalse(details.exists)
        food.tap()
        XCTAssertTrue(details.waitForExistence(timeout: 3))
        attachScreenshot("review-expanded-food")
        food.tap()
        XCTAssertTrue(details.waitForNonExistence(timeout: 3))

        let saveButton = app.buttons["Save meal"]
        XCTAssertTrue(saveButton.waitForExistence(timeout: 3))
        let composer = app.textFields["Meal description"]
        // One primary Save sits just above the composer; Cancel stays in the navigation bar.
        XCTAssertTrue(saveButton.isHittable)
        XCTAssertLessThanOrEqual(saveButton.frame.maxY, composer.frame.minY)
        XCTAssertTrue(app.buttons["Cancel meal"].exists)
        attachScreenshot("review-save-bar")
        composer.tap()
        composer.typeText("two")
        XCTAssertTrue(app.buttons["Meal type and food tools"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons["Send meal description"].isHittable)
        XCTAssertFalse(saveButton.exists)
        app.navigationBars["Log"].buttons["Done"].tap()
        XCTAssertTrue(saveButton.waitForExistence(timeout: 3))
        XCTAssertFalse(saveButton.isEnabled)
        composer.tap()
        composer.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
        app.navigationBars["Log"].buttons["Done"].tap()
        XCTAssertTrue(saveButton.waitForExistence(timeout: 3))
        XCTAssertTrue(saveButton.isEnabled)
        saveButton.tap()
        let saveError = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Your meal is still in review.")).firstMatch
        XCTAssertTrue(saveError.waitForExistence(timeout: 30))
        XCTAssertTrue(app.staticTexts["Review meal"].exists)
        let retry = app.buttons["Try again"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 3))
        retry.tap()
        XCTAssertTrue(app.staticTexts["Meal saved"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.tab("Today").isSelected)

        app.tab("History").tap()
        let historyList = app.scrollViews["Meal history"]
        XCTAssertTrue(historyList.waitForExistence(timeout: 5))
        let savedHistoryMeal = app.descendants(matching: .any)
            .matching(NSPredicate(
                format: "label CONTAINS[c] %@ AND label CONTAINS[c] %@",
                "KitKat Milk Chocolate",
                "210 calories"
            ))
            .firstMatch
        for _ in 0..<4 where !savedHistoryMeal.exists {
            historyList.swipeUp()
        }
        let foundSavedHistoryMeal = savedHistoryMeal.waitForExistence(timeout: 10)
        if !foundSavedHistoryMeal {
            print("HISTORY_ACCESSIBILITY_HIERARCHY\n\(app.debugDescription)")
        }
        XCTAssertTrue(foundSavedHistoryMeal)
    }
}

final class OnboardingUITests: ScreenTestCase {
    @MainActor
    func testAgeEligibilityBlocksUnderageBeforeSetup() {
        let app = freshApp(requireAgeEligibility: true).app
        let decline = app.buttons["No, I’m under 13"]
        XCTAssertTrue(decline.waitForExistence(timeout: 5))
        decline.tap()
        XCTAssertTrue(app.staticTexts["You must be at least 13 to use MacroMesh. You can close the app now."].exists)
        XCTAssertFalse(app.buttons["Set up later"].exists)
        XCTAssertFalse(app.tab("Log").exists)
        attach(app, "Age eligibility blocked")
        app.buttons["Back"].tap()
        app.buttons["Yes, I’m 13 or older"].tap()
        XCTAssertTrue(app.buttons["Get started"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testSetupThenFirstMealUpdatesToday() async throws {
        let fixture = freshApp(shareUsageStats: true)
        let app = fixture.app
        finishSetup(app)
        XCTAssertTrue(app.buttons["2 eggs and toast"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.tab("Log").isSelected)

        let tools = app.buttons["More food tools"]
        XCTAssertTrue(tools.waitForExistence(timeout: 5))
        tools.tap()
        let quickAdd = app.buttons["Quick Add"]
        XCTAssertTrue(quickAdd.isHittable)
        quickAdd.tap()
        let calories = app.textFields["Calories"]
        XCTAssertTrue(calories.waitForExistence(timeout: 5))
        calories.tap()
        calories.typeText("250")
        app.buttons["Review"].tap()
        let save = app.buttons["Save meal"]
        for _ in 0..<5 where !save.isHittable { app.swipeUp() }
        XCTAssertTrue(save.exists)
        save.tap()
        XCTAssertTrue(app.staticTexts["Meal saved"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.tab("Today").isSelected)
        app.tab("Today").tap()
        let target = app.descendants(matching: .any).matching(identifier: "today-calorie-target").firstMatch
        let savedTarget = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value MATCHES %@", "250 of 2,?309 calories.*"), object: target)
        await fulfillment(of: [savedTarget], timeout: 10)
        app.tab("Progress").tap()
        let streak = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Current streak, 1 day")).firstMatch
        XCTAssertTrue(streak.waitForExistence(timeout: 10))
        captureProfileSheets(app)

        XCUIDevice.shared.press(.home)
        let eventsURL = URL(string: "\(fixture.baseURL)/api/events")!
        var recorded = [RecordedEvent]()
        for _ in 0..<20 {
            let (data, _) = try await URLSession.shared.data(from: eventsURL)
            recorded = try JSONDecoder().decode(RecordedBatch.self, from: data).events
            if recorded.contains(where: { $0.name == "meal_saved" }) { break }
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTAssertTrue(recorded.contains { $0.name == "onboarding_completed" })
        XCTAssertTrue(recorded.contains { $0.name == "meal_saved" && $0.props?.isFirstMeal == true })
    }

    @MainActor
    func testSkipOffersSetupOnToday() {
        let app = freshApp().app
        XCTAssertTrue(app.buttons["Set up later"].waitForExistence(timeout: 10))
        app.buttons["Set up later"].tap()
        let setup = app.buttons["Start setup"]
        for _ in 0..<5 where !setup.isHittable { app.swipeUp() }
        XCTAssertTrue(setup.waitForExistence(timeout: 5))
        setup.tap()
        XCTAssertTrue(app.buttons["Get started"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testSetupAtLargestDynamicType() {
        let app = freshApp(large: true).app
        finishSetup(app, suffix: " · largest text")
        XCTAssertTrue(app.tab("Log").isSelected || app.buttons["2 eggs and toast"].waitForExistence(timeout: 5))
        captureProfileSheets(app, suffix: " · largest text")
    }

    private struct RecordedBatch: Decodable { let events: [RecordedEvent] }
    private struct RecordedEvent: Decodable {
        struct Properties: Decodable { let isFirstMeal: Bool? }
        let name: String
        let props: Properties?
    }

    @MainActor
    private func freshApp(large: Bool = false, shareUsageStats: Bool = false, requireAgeEligibility: Bool = false) -> (app: XCUIApplication, baseURL: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--macromesh-onboarding-testing", "-AppleLocale", "en_US"]
        if requireAgeEligibility { app.launchArguments.append("--test-age-eligibility") }
        if shareUsageStats { app.launchArguments.append("--test-usage-opt-in") }
        if large {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        let url = "http://127.0.0.1:8766/\(UUID().uuidString)"
        app.launchEnvironment["CALORIE_COMPASS_BASE_URL"] = url
        app.launch()
        return (app, url)
    }

    @MainActor
    private func finishSetup(_ app: XCUIApplication, suffix: String = "") {
        XCTAssertTrue(app.buttons["Get started"].waitForExistence(timeout: 10))
        attach(app, "Welcome" + suffix)
        app.buttons["Get started"].tap()
        attach(app, "About you" + suffix)
        enter("35", in: "setup-age", app: app)
        enter("5", in: "setup-height", app: app)
        enter("7", in: "setup-inches", app: app)
        enter("150", in: "setup-weight", app: app)
        app.buttons["Continue"].tap()
        let target = app.descendants(matching: .any).matching(identifier: "setup-calorie-target").firstMatch
        XCTAssertTrue(app.navigationBars["Your goal"].waitForExistence(timeout: 5))
        // On a short screen at the largest text size the calories are below the visible rows. A swipe can fly past
        // them, and rows off screen don't exist, so this drags a little at a time.
        for _ in 0..<12 where !target.waitForExistence(timeout: 1) { dragUp(app) }
        attach(app, "Goal" + suffix)
        XCTAssertTrue(target.exists)
        let sources = app.buttons["Where the numbers come from"].firstMatch
        for _ in 0..<20 where !sources.isHittable { dragUp(app) }
        sources.tap()
        let sourcesBar = app.navigationBars["Where the numbers come from"]
        XCTAssertTrue(sourcesBar.waitForExistence(timeout: 5))
        attach(app, "Sources" + suffix)
        // The iPhone Duo shows the back button on its side rail, outside the navigation bar.
        let sideBack = app.buttons.matching(NSPredicate(format: "identifier == 'BackButton' OR label == 'Back'")).firstMatch
        let back = sourcesBar.buttons.firstMatch.exists ? sourcesBar.buttons.firstMatch : sideBack
        XCTAssertTrue(back.waitForExistence(timeout: 5),
                      "No back button. Buttons: " + app.buttons.allElementsBoundByIndex.map { "\($0.identifier)/\($0.label)" }.joined(separator: ", "))
        back.tap()
        XCTAssertTrue(sourcesBar.waitForNonExistence(timeout: 5))
        app.buttons["Continue"].tap()
        XCTAssertTrue(app.switches["reminder-lunch"].waitForExistence(timeout: 5))
        attach(app, "Reminders in setup" + suffix)
        app.buttons["Not now"].tap()
        XCTAssertTrue(app.navigationBars["Log"].waitForExistence(timeout: 10))
    }

    @MainActor
    private func captureProfileSheets(_ app: XCUIApplication, suffix: String = "") {
        app.tab("Profile").tap()
        let settings = app.descendants(matching: .any).matching(identifier: "profile-settings").firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        tapProfileSetting("Reminders", in: settings, app: app, maxScrolls: 12)
        XCTAssertTrue(app.navigationBars["Reminders"].waitForExistence(timeout: 5))
        attach(app, "Profile reminders" + suffix)
        app.buttons["Done"].tap()
        tapProfileSetting("Privacy & About", in: settings, app: app, maxScrolls: 8)
        let usage = app.switches["Share usage stats"]
        for _ in 0..<10 where !usage.isHittable { app.swipeUp() }
        XCTAssertTrue(usage.exists)
        attach(app, "Privacy" + suffix)
        app.buttons["Done"].tap()
    }

    @MainActor
    private func tapProfileSetting(_ title: String, in settings: XCUIElement, app: XCUIApplication, maxScrolls: Int) {
        let row = app.buttons[title]
        let navigationBar = app.navigationBars["Profile"]
        XCTAssertTrue(navigationBar.waitForExistence(timeout: 5))
        let top = navigationBar.frame.maxY
        let tabBar = app.tabBars.firstMatch
        let bottom = tabBar.exists ? tabBar.frame.minY : app.screenFrame.maxY
        let upper = settings.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.37))
        let lower = settings.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62))
        // A partially exposed row can be hittable while its center is covered by the tab bar.
        for _ in 0..<maxScrolls {
            guard row.exists else {
                app.swipeUp()
                continue
            }
            let frame = row.frame
            if frame.minY >= top, frame.maxY <= bottom, row.isHittable { break }
            let (start, end) = frame.minY < top ? (upper, lower) : (lower, upper)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        XCTAssertTrue(row.isHittable && row.frame.minY >= top && row.frame.maxY <= bottom,
                      "Expected \(title) fully visible between Profile’s navigation bar and tab bar.")
        row.tap()
    }

    @MainActor
    private func dragUp(_ app: XCUIApplication) {
        app.screenPoint(CGVector(dx: 0.5, dy: 0.59)).press(
            forDuration: 0.05, thenDragTo: app.screenPoint(CGVector(dx: 0.5, dy: 0.35)),
            withVelocity: .slow, thenHoldForDuration: 0.15)
    }

    @MainActor
    private func enter(_ value: String, in field: String, app: XCUIApplication) {
        let textField = app.textFields[field]
        let upper = app.screenPoint(CGVector(dx: 0.5, dy: 0.35))
        let lower = app.screenPoint(CGVector(dx: 0.5, dy: 0.59))
        let window = app.screenFrame
        let formViewport = CGRect(
            x: window.minX,
            y: window.minY + window.height * 0.15,
            width: window.width,
            height: window.height * 0.56
        )
        for _ in 0..<5 {
            let frame = textField.exists ? textField.frame : .null
            if formViewport.contains(frame), textField.isHittable { break }
            let (start, end) = !frame.isNull && frame.midY < formViewport.minY
                ? (upper, lower) : (lower, upper)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        XCTAssertTrue(textField.exists)
        XCTAssertTrue(formViewport.contains(textField.frame), "Expected \(field) above the pinned setup buttons.")
        textField.tap()
        // On iOS 17 the element's frame includes the label, and at the largest text size its center is the label.
        // Tap lower, on the field itself, when the first tap gives no focus.
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: textField)
        if XCTWaiter.wait(for: [focused], timeout: 2) != .completed {
            textField.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.78)).tap()
        }
        textField.typeText(value)
        app.buttons["setup-dismiss-keyboard"].tap()
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
