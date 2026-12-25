import XCTest

/// Keeps a picture of the screen at the moment a check fails.
class ScreenTestCase: XCTestCase {
    override func record(_ issue: XCTIssue) {
        let name = "FAILED \(self.name)"
        MainActor.assumeIsolated {
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        super.record(issue)
    }
}

extension XCUIApplication {
    /// The app's window in screen points. On an iPad the iPhone-only app is scaled up, while
    /// frame stays in iPhone points, so element frames must be compared with the window.
    @MainActor
    var screenFrame: CGRect {
        let window = windows.firstMatch
        return window.exists ? window.frame : frame
    }

    /// The tab with this name. The folding iPhone shows the tabs down the side, outside any tab bar.
    @MainActor
    func tab(_ name: String) -> XCUIElement {
        tabBars.firstMatch.exists ? tabBars.buttons[name] : buttons[name].firstMatch
    }

    /// A point on the app's window. Measured from the app itself, a drag on an iPad starts too high and too far left.
    @MainActor
    func screenPoint(_ offset: CGVector) -> XCUICoordinate {
        let window = windows.firstMatch
        let surface: XCUIElement = window.exists ? window : self
        return surface.coordinate(withNormalizedOffset: offset)
    }

    /// In the design tour, has the system check the screen for cut-off text, weak contrast, small buttons and
    /// missing names, and writes each finding to the log as one "SCREEN CHECK" line.
    @MainActor
    func checkScreen(_ name: String) {
        guard ProcessInfo.processInfo.environment["MACROMESH_SCREEN_CHECK"] == "1" else { return }
        let kinds: [(XCUIAccessibilityAuditType, String)] = [
            (.textClipped, "clipped"), (.contrast, "contrast"), (.hitRegion, "small"),
            (.sufficientElementDescription, "unnamed")
        ]
        var types: XCUIAccessibilityAuditType = []
        for (type, _) in kinds { types.insert(type) }
        do {
            try performAccessibilityAudit(for: types) { issue in
                let kind = kinds.first { $0.0 == issue.auditType }?.1 ?? "other"
                let element = issue.element.map { "\"\($0.label)\" \($0.frame)" } ?? issue.detailedDescription.replacingOccurrences(of: "\n", with: " ")
                print("SCREEN CHECK | \(name) | \(kind) | \(element) | \(issue.compactDescription)")
                return true
            }
            print("SCREEN CHECK | \(name) | done")
        } catch {
            print("SCREEN CHECK | \(name) | failed | \(error)")
        }
    }
}

final class DesignTourUITests: ScreenTestCase {
    @MainActor
    func testStoreScreens() {
        continueAfterFailure = false
        let app = XCUIApplication()
        // Its own copy of the filled day, so a meal saved earlier in the tour does not change the store shots.
        launch(app, scenario: "store")
        waitForTarget(app, calories: "1450")
        capture(app, "store-01-today")
        app.tab("Log").tap()
        XCTAssertTrue(app.textFields["Meal description"].waitForExistence(timeout: 10))
        capture(app, "store-02-log")
        app.tab("History").tap()
        XCTAssertTrue(app.scrollViews["Meal history"].waitForExistence(timeout: 10))
        capture(app, "store-03-history")
        app.tab("Progress").tap()
        XCTAssertTrue(app.staticTexts["Weight"].firstMatch.waitForExistence(timeout: 10))
        capture(app, "store-04-progress")
    }

    @MainActor
    func testDesignTour() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "filled")
        waitForTarget(app, calories: "1450")
        capture(app, "01-today-filled")

        app.tab("Log").tap()
        XCTAssertTrue(app.navigationBars["Log"].waitForExistence(timeout: 10))
        capture(app, "03-log-idle")
        app.textFields["Meal description"].tap()
        let done = app.navigationBars["Log"].buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(app.tab("Log").waitForNonExistence(timeout: 5))
        capture(app, "19-log-typing")
        done.tap()
        XCTAssertTrue(app.tab("Log").waitForExistence(timeout: 5))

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
        let window = app.screenFrame
        XCTAssertTrue(window.contains(save.frame), "Save meal \(save.frame) is outside the window \(window)")
        let send = app.buttons["Send meal description"]
        XCTAssertTrue(window.contains(send.frame), "Send \(send.frame) is outside the window \(window)")
        save.tap()
        XCTAssertTrue(app.staticTexts["Meal saved"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.tab("Today").isSelected)
        capture(app, "06-save-confirmation")
        waitForTarget(app, calories: "2010")

        app.tab("History").tap()
        XCTAssertTrue(app.scrollViews["Meal history"].waitForExistence(timeout: 10))
        capture(app, "07-history")
        app.tab("Progress").tap()
        XCTAssertTrue(app.staticTexts["Weight"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Weigh-ins"].firstMatch.waitForExistence(timeout: 10))
        revealProgressContent("progress-weigh-ins-chart", in: app)
        capture(app, "08-progress")

        revealProgressContent("progress-calorie-comparison", in: app)
        capture(app, "18-progress-calorie-goal")
        app.tab("Profile").tap()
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
        app.tab("Log").tap()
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
    func testProfileSheets() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "filled")
        app.tab("Profile").tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 10))
        for (row, title, dismissal, name) in [
            ("Update goals", "Update goals", "Cancel", "21-profile-goals"),
            ("Goal weight", "Goal weight", "Cancel", "22-profile-pace"),
            ("Log weight", "Log weight", "Cancel", "23-profile-weight"),
            ("Edit profile", "Edit profile", "Cancel", "24-profile-edit"),
            ("Reminders", "Reminders", "Done", "25-profile-reminders"),
            ("Privacy & About", "Privacy & About", "Done", "26-profile-privacy")
        ] {
            let button = app.buttons[row].firstMatch
            // A row behind the title bar or the floating tab bar still counts as hittable, but the tap lands on the bar.
            let screen = app.screenFrame
            let clear = (screen.minY + screen.height * 0.15)...(screen.minY + screen.height * 0.82)
            func reachable() -> Bool { button.isHittable && clear.contains(button.frame.midY) }
            let upper = app.screenPoint(CGVector(dx: 0.5, dy: 0.3)), lower = app.screenPoint(CGVector(dx: 0.5, dy: 0.6))
            for _ in 0..<24 where !reachable() {
                let isAbove = button.exists && button.frame.midY < screen.midY
                (isAbove ? upper : lower).press(forDuration: 0.05, thenDragTo: isAbove ? lower : upper,
                                                withVelocity: .slow, thenHoldForDuration: 0.15)
            }
            if !reachable() { print(app.debugDescription) }
            XCTAssertTrue(reachable(), "\(row) can't be reached")
            if row == "Goal weight" { capture(app, "27-profile-calorie-target") }
            button.tap()
            let bar = app.navigationBars[title]
            XCTAssertTrue(bar.waitForExistence(timeout: 10), "\(row) didn't open")
            capture(app, name)
            bar.buttons[dismissal].tap()
            XCTAssertTrue(bar.waitForNonExistence(timeout: 10))
        }
    }

    @MainActor
    func testAIConsentCanBeAnswered() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "empty", arguments: ["-macroMesh.aiMealLoggingConsent", "undecided"])
        app.tab("Log").tap()
        let field = app.textFields["Meal description"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("2 eggs")
        app.buttons["Send meal description"].tap()
        let allow = app.buttons["Allow AI logging"]
        XCTAssertTrue(allow.waitForExistence(timeout: 10))
        capture(app, "28-ai-consent")
        for _ in 0..<6 where !allow.isHittable { app.swipeUp() }
        XCTAssertTrue(allow.isHittable)
        let later = app.buttons["Not now"]
        for _ in 0..<6 where !later.isHittable { app.swipeUp() }
        XCTAssertTrue(later.isHittable)
    }

    @MainActor
    func testGuestCanOpenAccountExportShareSheet() {
        continueAfterFailure = false
        let app = XCUIApplication()
        launch(app, scenario: "export")
        app.tab("Profile").tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 10))
        let export = app.buttons["Export account data"]
        let profile = app.descendants(matching: .any).matching(identifier: "profile-settings").firstMatch
        XCTAssertTrue(profile.waitForExistence(timeout: 10))
        func reachExport() {
            for _ in 0..<12 where !export.isHittable {
                if export.exists, export.frame.midY < app.screenFrame.minY + app.screenFrame.height * 0.15 {
                    profile.swipeDown()
                } else {
                    profile.swipeUp(velocity: .fast)
                }
            }
        }
        reachExport()
        XCTAssertTrue(export.isHittable)
        XCTAssertTrue(app.staticTexts["Sign in with Apple to use your meals on another device."].firstMatch.exists)
        let deletion = app.buttons["Delete my data"]
        if deletion.isHittable {
            deletion.tap()
            XCTAssertTrue(app.buttons["Delete all guest data"].waitForExistence(timeout: 5))
            capture(app, "20-delete-confirmation")
            app.buttons["Cancel"].tap()
            XCTAssertTrue(app.buttons["Delete all guest data"].waitForNonExistence(timeout: 5))
            // Checking the dialog changes the text size for a moment, which can scroll the list behind it.
            reachExport()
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
    private func launch(_ app: XCUIApplication, scenario: String, arguments: [String] = []) {
        if app.state != .notRunning { app.terminate() }
        switch scenario {
        case "setup": app.launchArguments = ["--macromesh-onboarding-testing"]
        case "export": app.launchArguments = ["--macromesh-skip-onboarding"]
        default: app.launchArguments = ["--macromesh-ui-testing", "--macromesh-skip-onboarding"]
        }
        app.launchArguments += ["-AppleLocale", "en_US"] + arguments
        if let size = ProcessInfo.processInfo.environment["MACROMESH_TOUR_CONTENT_SIZE"] {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
        }
        app.launchEnvironment["CALORIE_COMPASS_BASE_URL"] = "http://127.0.0.1:8765/tour/\(scenario)"
        app.launch()
        if scenario == "export" {
            let eligibility = app.buttons["Yes, I’m 13 or older"]
            if eligibility.exists { eligibility.tap() }
            XCTAssertTrue(app.tab("Profile").waitForExistence(timeout: 10))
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
        let screen = app.screenFrame
        let needsComposerClearance = screen.width < 420
        let safeTop = screen.minY + screen.height * 0.16
        let safeBottom = screen.minY + screen.height * 0.58
        let upper = app.screenPoint(CGVector(dx: 0.52, dy: 0.24))
        let lower = app.screenPoint(CGVector(dx: 0.52, dy: 0.56))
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
        let screen = app.screenFrame
        let viewport = screen.insetBy(dx: 0, dy: screen.height * 0.16)
        let upper = app.screenPoint(CGVector(dx: 0.5, dy: 0.43))
        let lower = app.screenPoint(CGVector(dx: 0.5, dy: 0.70))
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
        app.checkScreen(name)
    }
}

/// The flows a person repeats every day, checked end to end against a fixture shaped like the real API.
final class CoreFlowUITests: ScreenTestCase {
    @MainActor
    func testFoodToolsBuildOneMealAndReplaceOnlyTheChosenFood() {
        let app = launch("flow-build")
        waitForToday(app, calories: "1450")

        // The first thing the person does, before the Log tab has ever been opened.
        app.buttons["Logging tools"].tap()
        app.buttons["Quick Add"].tap()
        quickAdd(app, calories: "250", name: "Latte")
        let latte = app.buttons["Review food Latte"]
        XCTAssertTrue(latte.waitForExistence(timeout: 5))
        let mealType = app.buttons["Meal type"].value as? String

        app.buttons["More food tools"].tap()
        app.buttons["Food Search"].tap()
        let query = app.textFields["Search foods"]
        XCTAssertTrue(query.waitForExistence(timeout: 5))
        query.tap()
        query.typeText("chicken")
        let result = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Review Chicken bowl and yogurt,")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 10))
        result.tap()
        XCTAssertTrue(app.buttons["Review food Chicken bowl"].waitForExistence(timeout: 5))
        XCTAssertTrue(latte.exists, "Searching for more food must not drop the food already in review")
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 810 calories.")
        XCTAssertEqual(app.buttons["Meal type"].value as? String, mealType, "A search result must not change the meal type")
        capture(app, "flow-01-added-to-review")

        show(latte, in: app)
        latte.tap()
        let replace = app.buttons["Pick a different food"]
        XCTAssertTrue(replace.waitForExistence(timeout: 5))
        show(replace, in: app)
        replace.tap()
        let quickAddInstead = app.buttons["Quick add"]
        XCTAssertTrue(quickAddInstead.waitForExistence(timeout: 10))
        capture(app, "flow-02-replace-no-match")
        quickAddInstead.tap()
        quickAdd(app, calories: "100", name: "Cappuccino")
        let cappuccino = app.buttons["Review food Cappuccino"]
        XCTAssertTrue(cappuccino.waitForExistence(timeout: 5))
        XCTAssertFalse(latte.exists)
        XCTAssertTrue(app.buttons["Review food Chicken bowl"].exists)
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 660 calories.")

        show(cappuccino, in: app)
        cappuccino.tap()
        let amount = app.textFields["Amount of Cappuccino"]
        XCTAssertTrue(amount.waitForExistence(timeout: 5))
        replaceText(in: amount, with: "2")
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 760 calories.")
        capture(app, "flow-03-typed-amount")
        app.buttons["Done"].firstMatch.tap()

        let save = app.buttons["Save meal"]
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        save.tap()
        XCTAssertTrue(app.staticTexts["Meal saved"].waitForExistence(timeout: 10))
        waitForToday(app, calories: "2210")
        capture(app, "flow-04-today-after-save")
        app.tab("Log").tap()
        XCTAssertTrue(app.textFields["Meal description"].waitForExistence(timeout: 5))
        capture(app, "flow-05-log-after-save")
    }

    @MainActor
    func testStartingAnotherMealKeepsTheUnsavedOne() {
        let app = launch("flow-second", arguments: ["-macroMesh.aiMealLoggingConsent", "granted"])
        waitForToday(app, calories: "1450")
        app.buttons["Logging tools"].tap()
        app.buttons["Quick Add"].tap()
        quickAdd(app, calories: "250", name: "Latte")
        let latte = app.buttons["Review food Latte"], steak = app.buttons["Review food Grilled steak"]
        XCTAssertTrue(latte.waitForExistence(timeout: 5))

        // A question about a meal is not a meal.
        send(app, "any ideas for dinner")
        XCTAssertTrue(app.staticTexts["MacroMesh: Something with protein would fit."].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(latte.waitForExistence(timeout: 5))

        send(app, "for dinner i had a steak")
        XCTAssertTrue(steak.waitForExistence(timeout: 10))
        XCTAssertFalse(latte.exists)
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 300 calories.")
        let goBack = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Go back to your unsaved ")).firstMatch
        XCTAssertTrue(goBack.waitForExistence(timeout: 5))
        show(goBack, in: app)
        capture(app, "flow-10-unsaved-meal")

        // Moving between the two keeps both.
        goBack.tap()
        XCTAssertTrue(latte.waitForExistence(timeout: 5))
        XCTAssertFalse(steak.exists)
        show(goBack, in: app)
        goBack.tap()
        XCTAssertTrue(steak.waitForExistence(timeout: 5))

        // Saving one brings back the other instead of leaving for Today.
        app.buttons["Save meal"].tap()
        XCTAssertTrue(latte.waitForExistence(timeout: 10))
        XCTAssertFalse(goBack.exists)
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 250 calories.")
        capture(app, "flow-11-back-to-unsaved")
        app.buttons["Save meal"].tap()
        waitForToday(app, calories: "2000")
    }

    @MainActor
    func testClosingTheAppBeforeSavingKeepsTheMeal() {
        let app = launch("flow-closed", arguments: ["--test-unsaved-meals"])
        waitForToday(app, calories: "1450")
        app.buttons["Logging tools"].tap()
        app.buttons["Quick Add"].tap()
        quickAdd(app, calories: "250", name: "Latte")
        let latte = app.buttons["Review food Latte"]
        XCTAssertTrue(latte.waitForExistence(timeout: 5))

        app.terminate()
        app.launch()
        waitForToday(app, calories: "1450")
        app.tab("Log").tap()
        let goBack = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Go back to your unsaved ")).firstMatch
        XCTAssertTrue(goBack.waitForExistence(timeout: 5))
        capture(app, "flow-12-meal-after-closing")
        goBack.tap()
        XCTAssertTrue(latte.waitForExistence(timeout: 5))
        app.buttons["Save meal"].tap()
        waitForToday(app, calories: "1700")

        // Once saved it must not come back.
        app.terminate()
        app.launch()
        waitForToday(app, calories: "1700")
        app.tab("Log").tap()
        XCTAssertTrue(app.textFields["Meal description"].waitForExistence(timeout: 5))
        XCTAssertFalse(goBack.exists)
    }

    @MainActor
    func testLogAgainOpensTheSameFoodsForReview() {
        let app = launch("flow-again")
        waitForToday(app, calories: "1450")
        let oatmeal = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Oatmeal with berries,")).firstMatch
        XCTAssertTrue(oatmeal.waitForExistence(timeout: 5))
        show(oatmeal, in: app)
        oatmeal.tap()
        let again = app.buttons["Log again"].firstMatch
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        again.tap()
        XCTAssertTrue(app.buttons["Review food Oatmeal with berries"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["Review meal"].label, "About 320 calories.")
        XCTAssertTrue(app.buttons["Save meal"].isEnabled)
        capture(app, "flow-06-log-again")
    }

    @MainActor
    func testEditingFromTodayShowsFoodsAndSurvivesAFailedSave() {
        let app = launch("flow-edit")
        waitForToday(app, calories: "1450")
        let oatmeal = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Oatmeal with berries,")).firstMatch
        XCTAssertTrue(oatmeal.waitForExistence(timeout: 5))
        show(oatmeal, in: app)
        oatmeal.tap()
        let edit = app.navigationBars["Meal"].buttons["Edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 10))
        capture(app, "flow-07-meal")
        edit.tap()
        let amount = app.textFields["Amount of Oatmeal with berries"]
        for _ in 0..<4 where !amount.isHittable { app.swipeUp() }
        replaceText(in: amount, with: "2")
        capture(app, "flow-08-meal-edit")

        // Tapping Save with the number pad still open must keep what was typed, and a failed save must keep the edit.
        let save = app.navigationBars["Edit meal"].buttons["Save"]
        save.tap()
        for _ in 0..<4 where !app.staticTexts["Needs attention"].exists { app.swipeDown() }
        XCTAssertTrue(app.staticTexts["Needs attention"].waitForExistence(timeout: 10))
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        capture(app, "flow-09-meal-edit-failed")
        save.tap()
        XCTAssertTrue(app.navigationBars["Meal"].buttons["Edit"].waitForExistence(timeout: 10))
        app.navigationBars["Meal"].buttons["Done"].tap()
        waitForToday(app, calories: "1770")
    }

    @MainActor
    private func send(_ app: XCUIApplication, _ message: String) {
        let field = app.textFields["Meal description"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(message)
        app.buttons["Send meal description"].tap()
    }

    @MainActor
    private func launch(_ scenario: String, arguments: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--macromesh-ui-testing", "--macromesh-skip-onboarding", "-AppleLocale", "en_US"] + arguments
        // A new day for every run, or a repeated test finds the meals its first try saved.
        let run = String((0..<8).map { _ in "abcdefghijklmnopqrstuvwxyz".randomElement()! })
        app.launchEnvironment["CALORIE_COMPASS_BASE_URL"] = "http://127.0.0.1:8765/tour/\(scenario)\(run)"
        app.launch()
        return app
    }

    @MainActor
    private func quickAdd(_ app: XCUIApplication, calories: String, name: String) {
        let field = app.textFields["Calories"]
        XCTAssertTrue(field.waitForExistence(timeout: 15))
        field.tap()
        field.typeText(calories)
        let nameField = app.textFields["Name"]
        for _ in 0..<3 where !nameField.isHittable { app.swipeUp() }
        nameField.tap()
        nameField.typeText(name)
        app.navigationBars["Quick Add"].buttons["Review"].tap()
    }

    @MainActor
    private func replaceText(in field: XCUIElement, with text: String) {
        field.tap()
        // No deletes: tapping an amount selects it, so typing replaces it.
        field.typeText(text)
        XCTAssertEqual(field.value as? String, text)
    }

    /// Scrolls until the element's middle is clear of the bars at the top and bottom.
    @MainActor
    private func show(_ element: XCUIElement, in app: XCUIApplication) {
        // Above the middle: on an iPhone SE the save bar starts at 0.58, and a drag there doesn't scroll.
        let upper = app.screenPoint(CGVector(dx: 0.5, dy: 0.25))
        let lower = app.screenPoint(CGVector(dx: 0.5, dy: 0.5))
        let screen = app.screenFrame
        // iOS 17 calls a button hittable while the save bar covers it.
        let safe = (screen.minY + screen.height * 0.15)...(screen.minY + screen.height * 0.55)
        var last = CGRect.null
        for _ in 0..<10 {
            if element.exists, element.isHittable, safe.contains(element.frame.midY) { return }
            // The list has reached its end.
            if element.exists, element.isHittable, element.frame == last { return }
            last = element.exists ? element.frame : .null
            let (start, end) = element.exists && element.frame.midY < safe.lowerBound ? (upper, lower) : (lower, upper)
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        XCTAssertTrue(element.isHittable, "Could not scroll to \(element)")
    }

    @MainActor
    private func waitForToday(_ app: XCUIApplication, calories: String) {
        let target = app.descendants(matching: .any).matching(identifier: "today-calorie-target").firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 10))
        let match = NSPredicate { _, _ in
            (target.value as? String)?.replacingOccurrences(of: ",", with: "").hasPrefix("\(calories) of ") == true
        }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: match, object: target)], timeout: 10), .completed,
                       "Expected Today to show \(calories), got \(String(describing: target.value))")
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = name
        capture.lifetime = .keepAlways
        add(capture)
        app.checkScreen(name)
    }
}
