import XCTest

/// Runs against a real AgenticPane on this Mac. Start it with: node apps/ios/test/e2e.mjs
/// The script plays the person at the computer: it gets our code, compares it, and clicks Allow.
final class PairingUITests: XCTestCase {
  @MainActor private var env: [String: String] { ProcessInfo.processInfo.environment }

  @MainActor private func tell(_ path: String, _ body: String = "") async throws {
    var r = URLRequest(url: URL(string: env["AP_HELPER"]! + path)!)
    r.httpMethod = "POST"
    r.httpBody = Data(body.utf8)
    r.timeoutInterval = 30
    let (data, res) = try await URLSession.shared.data(for: r)
    XCTAssertEqual((res as? HTTPURLResponse)?.statusCode, 200, String(data: data, encoding: .utf8) ?? "")
  }
  @MainActor private func picture(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }

  @MainActor func testSignInPairAndSeeTheAgents() async throws {
    continueAfterFailure = false
    guard let server = env["AP_SERVER"] else { throw XCTSkip("Start it with node apps/ios/test/e2e.mjs") }
    let app = XCUIApplication()
    let title = env["AP_AGENT"]!
    app.launchEnvironment = ["AP_SERVER": server, "AP_TEST": UUID().uuidString]
    app.launch()

    let email = app.textFields["Email"]
    XCTAssertTrue(email.waitForExistence(timeout: 20))
    picture(app, "1-sign-in")
    email.tap()
    email.typeText(env["AP_EMAIL"]!)
    app.secureTextFields["Password"].tap()
    app.secureTextFields["Password"].typeText("wrong password 123\n")
    XCTAssertTrue(app.staticTexts["Invalid email or password"].waitForExistence(timeout: 10))
    app.secureTextFields["Password"].tap()
    app.secureTextFields["Password"].typeText(env["AP_PASSWORD"]! + "\n")

    let ask = app.buttons["Ask for access"]
    XCTAssertTrue(ask.waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts[title].exists)
    // iOS offers to save the password. That is not our window.
    let later = app.buttons["Not Now"]
    if later.waitForExistence(timeout: 8) {
      // It takes no tap while it still moves in.
      for _ in 0..<4 where later.exists {
        later.tap()
        _ = later.waitForNonExistence(timeout: 4)
      }
      XCTAssertFalse(later.exists)
    }
    picture(app, "2-computers")
    ask.tap()
    let code = app.staticTexts["code"]
    XCTAssertTrue(code.waitForExistence(timeout: 10))
    picture(app, "3-code")
    try await tell("/allow", code.label)

    let mine = app.buttons["Yes, it is mine"]
    XCTAssertTrue(mine.waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch.exists)
    picture(app, "4-is-it-yours")
    mine.tap()
    // Both devices of a test use the same computer, so each looks only at its own agents.
    let first = app.otherElements["card \(title)"]
    XCTAssertTrue(first.waitForExistence(timeout: 10))
    XCTAssertTrue(says(first, "Needs you"))
    picture(app, "5-grid")

    // The session, the key and "it is mine" stay after the app starts again.
    app.terminate()
    app.launch()
    XCTAssertTrue(first.waitForExistence(timeout: 15))

    // The lines end when the app leaves the screen, and come back with it.
    XCUIDevice.shared.press(.home)
    try await Task.sleep(for: .seconds(2))
    app.activate()
    XCTAssertTrue(says(first, "Needs you", 15))

    // Yes, from the card. The computer wrote down what it got.
    try await answer(app, "Yes", title)
    try await tell("/got", "\(title)|Yes")
    XCTAssertTrue(says(first, "Done", 15))

    // A new agent shows here by itself. This time the answer is No.
    let other = "\(title) again"
    try await tell("/start", other)
    let second = app.otherElements["card \(other)"]
    XCTAssertTrue(second.waitForExistence(timeout: 10))
    try await answer(app, "No", other)
    try await tell("/got", "\(other)|No")
    picture(app, "6-answered")

    // Groups, filters and words.
    // An earlier run on this simulator can have left another choice.
    let by = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Group by'")).firstMatch
    for choice in ["No groups", "Computer"] where by.label != "Group by, \(choice)" {
      by.tap()
      app.buttons[choice].tap()
      XCTAssertTrue(app.buttons["Group by, \(choice)"].waitForExistence(timeout: 5))
    }
    let head = app.buttons.matching(NSPredicate(format: "label CONTAINS ' agents'")).firstMatch
    XCTAssertTrue(head.waitForExistence(timeout: 5))
    picture(app, "7-groups")
    head.tap()
    XCTAssertTrue(first.waitForNonExistence(timeout: 5))
    head.tap()
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    let find = app.searchFields["Find an agent"]
    find.tap()
    find.typeText(other)
    XCTAssertTrue(first.waitForNonExistence(timeout: 5))
    XCTAssertTrue(second.exists)
    find.typeText(" nothing\n")
    XCTAssertTrue(app.staticTexts["No agent matches."].waitForExistence(timeout: 5))

    // The person removes this device on the computer: it must ask again, and shows nothing of the agents.
    try await tell("/forget", title)
    XCTAssertTrue(ask.waitForExistence(timeout: 20))
    XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch.exists)
    picture(app, "8-removed")

    let close = app.buttons["Cancel"].exists ? app.buttons["Cancel"] : app.buttons["close"]
    if close.exists { close.tap() }
    app.buttons["Your computers"].tap()
    app.buttons["Sign out"].firstMatch.tap()
    app.buttons.matching(identifier: "Sign out").allElementsBoundByIndex.last!.tap()
    XCTAssertTrue(email.waitForExistence(timeout: 10))
  }

  @MainActor private func says(_ card: XCUIElement, _ word: String, _ timeout: TimeInterval = 5) -> Bool {
    card.descendants(matching: .any).matching(NSPredicate(format: "label == %@", word)).firstMatch
      .waitForExistence(timeout: timeout)
  }
  @MainActor private func answer(_ app: XCUIApplication, _ word: String, _ title: String) async throws {
    let b = app.buttons["\(word), \(title)"]
    XCTAssertTrue(b.waitForExistence(timeout: 10))
    // No button works for a moment after something moved.
    await fulfillment(of: [expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: b)], timeout: 5)
    b.tap()
  }

  /// 120 agents: the grid must still scroll, and the way out must be there.
  @MainActor func testAFullScreen() throws {
    guard env["AP_SERVER"] != nil else { throw XCTSkip("Start it with node apps/ios/test/e2e.mjs") }
    let app = XCUIApplication()
    app.launchEnvironment = ["AP_SAMPLE": "1"]
    app.launch()
    XCTAssertTrue(app.buttons["Needs you, 10"].waitForExistence(timeout: 20))
    picture(app, "a-sample")
    for _ in 0..<4 { app.swipeUp(velocity: .fast) }
    picture(app, "b-scrolled")
    app.buttons["Needs you, 10"].tap()
    XCTAssertTrue(app.staticTexts["Answer this one on the web, or on the computer."].firstMatch.waitForExistence(timeout: 5))
    app.buttons["Your computers"].tap()
    XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 5))
    app.buttons["Done"].tap()
  }
}
