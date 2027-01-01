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
      later.tap()
      XCTAssertTrue(later.waitForNonExistence(timeout: 10))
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
    let agent = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@ AND label CONTAINS 'Needs you'", title)
    ).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 10))
    picture(app, "5-agents")

    // The session, the key and "it is mine" stay after the app starts again.
    app.terminate()
    app.launch()
    XCTAssertTrue(agent.waitForExistence(timeout: 15))

    // The lines end when the app leaves the screen, and come back with it.
    XCUIDevice.shared.press(.home)
    try await Task.sleep(for: .seconds(2))
    app.activate()
    XCTAssertTrue(agent.waitForExistence(timeout: 15))

    // A change on the computer shows here by itself.
    try await tell("/answer", title)
    let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: agent)
    await fulfillment(of: [gone], timeout: 10)

    // The person removes this device on the computer: it must ask again, and shows nothing of the agents.
    try await tell("/forget", title)
    XCTAssertTrue(ask.waitForExistence(timeout: 20))
    XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch.exists)
    picture(app, "6-removed")

    app.buttons["Sign out"].firstMatch.tap()
    app.buttons.matching(identifier: "Sign out").allElementsBoundByIndex.last!.tap()
    XCTAssertTrue(email.waitForExistence(timeout: 10))
  }
}
