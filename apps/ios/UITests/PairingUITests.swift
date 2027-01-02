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

    try await signInAndPair(app, title)
    let ask = app.buttons["Ask for access"], email = app.textFields["Email"]
    let first = app.otherElements["card \(title)"]
    try await alerts(app, title)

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

    try await useTheTerminal(app, title, other)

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
    // Picking cards can have left the list scrolled, with this head under the filters.
    for _ in 0..<4 where head.frame.midY < app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Needs you'"))
      .firstMatch.frame.maxY + 20 {
      app.swipeDown()
    }
    picture(app, "7-groups")
    // Its words change when the other device of this test starts an agent, so tap its place.
    let at = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 60, dy: head.frame.midY))
    at.tap()
    XCTAssertTrue(first.waitForNonExistence(timeout: 5))
    at.tap()
    XCTAssertTrue(app.otherElements.matching(NSPredicate(format: "identifier BEGINSWITH 'card '")).firstMatch
      .waitForExistence(timeout: 5))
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

  /// The first half of the test of the Watch: an iPhone that is let in, and not on the screen.
  @MainActor func testLeaveItForTheWatch() async throws {
    continueAfterFailure = false
    guard let server = env["AP_SERVER"], env["AP_KEEP"] != nil else { throw XCTSkip("Only for the Watch") }
    let app = XCUIApplication()
    app.launchEnvironment = ["AP_SERVER": server, "AP_TEST": UUID().uuidString, "AP_KEEP": "1", "AP_RELAY": env["AP_HELPER"]!]
    app.launch()
    try await signInAndPair(app, env["AP_AGENT"]!)
    XCUIDevice.shared.press(.home)
  }

  @MainActor private func type(_ text: String, in field: XCUIElement, _ app: XCUIApplication) {
    // On a busy Mac the first tap can come before the field listens.
    for _ in 0..<5 {
      field.tap()
      if app.keyboards.firstMatch.waitForExistence(timeout: 3) { break }
    }
    field.typeText(text)
  }

  @MainActor private func notNow(_ app: XCUIApplication) {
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
  }

  /// The account goes, from the app itself. A wrong password changes nothing.
  @MainActor func testDeleteTheAccount() async throws {
    continueAfterFailure = false
    guard let server = env["AP_SERVER"], env["AP_KEEP"] == nil else { throw XCTSkip("Start it with node apps/ios/test/e2e.mjs") }
    let app = XCUIApplication()
    app.launchEnvironment = ["AP_SERVER": server, "AP_TEST": UUID().uuidString]
    app.launch()
    let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
    let email = app.textFields["Email"], password = app.secureTextFields["Password"]
    func signIn() {
      XCTAssertTrue(email.waitForExistence(timeout: 20))
      type("gone-\(device)@example.com", in: email, app)
      password.tap()
      password.typeText(env["AP_PASSWORD"]! + "\n")
    }
    signIn()
    let computers = app.buttons["Your computers"]
    XCTAssertTrue(computers.waitForExistence(timeout: 15))
    notNow(app)
    computers.tap()
    XCTAssertTrue(app.buttons["Delete account"].waitForExistence(timeout: 5))
    app.buttons["Delete account"].tap()
    let mine = app.secureTextFields["Your password"]
    XCTAssertTrue(mine.waitForExistence(timeout: 5))
    let delete = app.collectionViews.buttons["Delete account"].firstMatch
    XCTAssertFalse(delete.isEnabled)
    type("wrong password 123", in: mine, app)
    delete.tap()
    XCTAssertTrue(app.staticTexts["This password is not right."].waitForExistence(timeout: 10))
    picture(app, "m-delete-account")
    mine.tap()
    mine.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 30) + env["AP_PASSWORD"]!)
    delete.tap()
    signIn()
    XCTAssertTrue(app.staticTexts["Invalid email or password"].waitForExistence(timeout: 10))
  }

  @MainActor private func signInAndPair(_ app: XCUIApplication, _ title: String) async throws {
    let email = app.textFields["Email"]
    XCTAssertTrue(email.waitForExistence(timeout: 20))
    picture(app, "1-sign-in")
    type(env["AP_EMAIL"]!, in: email, app)
    app.secureTextFields["Password"].tap()
    app.secureTextFields["Password"].typeText("wrong password 123\n")
    XCTAssertTrue(app.staticTexts["Invalid email or password"].waitForExistence(timeout: 10))
    app.secureTextFields["Password"].tap()
    app.secureTextFields["Password"].typeText(env["AP_PASSWORD"]! + "\n")

    let ask = app.buttons["Ask for access"]
    XCTAssertTrue(ask.waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts[title].exists)
    notNow(app)
    picture(app, "2-computers")
    ask.tap()
    let code = app.staticTexts["code"]
    XCTAssertTrue(code.waitForExistence(timeout: 10))
    picture(app, "3-code")
    try await tell("/allow", code.label)
    // Only now: its question ends after a while, and the iPad simulator can stand still for minutes at a password.
    if env["AP_KEEP"] == nil { try await tell("/start", title) }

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
  }

  /// Watch, then type, then a project, an agent, and one message for two agents.
  @MainActor private func useTheTerminal(_ app: XCUIApplication, _ title: String, _ other: String) async throws {
    let device = String(title.split(separator: " ")[0])
    let close = app.buttons["Close"]
    // Only the button opens the terminal.
    app.otherElements["card \(title)"].staticTexts[title].tap()
    XCTAssertFalse(close.waitForExistence(timeout: 1.5))
    app.buttons["Open \(title)"].tap()
    XCTAssertTrue(close.waitForExistence(timeout: 5))
    let watch = app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'This device can watch'")).firstMatch
    XCTAssertTrue(watch.waitForExistence(timeout: 5))
    let page = app.webViews.firstMatch
    XCTAssertTrue(page.waitForExistence(timeout: 10))
    try await Task.sleep(for: .seconds(1.5))
    page.tap()
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 1.5))
    picture(app, "c-watch")

    // The right to type comes while the window is open.
    try await tell("/type", device)
    XCTAssertTrue(app.buttons["Esc"].waitForExistence(timeout: 10))
    page.tap()
    let keyboard = app.keyboards.firstMatch.waitForExistence(timeout: 5)
    picture(app, "c-tapped")
    XCTAssertTrue(keyboard)
    // Apple shows its tip about sliding only once.
    let tip = app.buttons["Continue"]
    if tip.waitForExistence(timeout: 1) { tip.tap() }
    // The keys on the screen, as a person taps them. typeText makes the keyboard come and go, and can lose a letter.
    let word = "thequickbrownfoxjumpsoverthelazydog\(device.lowercased())"
    XCTAssertTrue(app.keys["t"].waitForExistence(timeout: 5))
    for k in word { app.keys[String(k)].tap() }
    picture(app, "d-typed")
    app.buttons["Enter"].tap()
    // Every letter, and the key from our own bar, reached this agent.
    try await tell("/said", "\(word)|\(title)")
    app.buttons["Changes"].tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Compared with'")).firstMatch
      .waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["four"].waitForExistence(timeout: 10))
    picture(app, "e-changes")
    close.tap()

    // A new project, and an agent in it. The window of the new agent opens by itself.
    app.buttons["New agent"].tap()
    app.buttons["New project"].tap()
    let name = app.textFields["Name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    name.typeText("made-on-\(device.lowercased())")
    picture(app, "f-project")
    app.buttons["Create"].tap()
    try await tell("/project", "made-on-\(device.lowercased())")
    let task = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Task' AND (elementType == 49 OR elementType == 52)")).firstMatch
    for _ in 0..<4 where !(task.exists && task.isHittable) { app.swipeUp() }
    task.tap()
    task.typeText("ask for the ws package")
    picture(app, "g-agent")
    app.buttons["Start"].tap()
    XCTAssertTrue(app.buttons["Yes"].waitForExistence(timeout: 20))
    picture(app, "h-question")
    press(app.buttons["Yes"])
    close.tap()

    // One message for two.
    app.buttons["Select"].tap()
    for t in [title, other] {
      let b = app.buttons["Pick \(t)"]
      // A card can be below the message box, and the other device can push it away during the tap.
      for _ in 0..<6 where !b.isSelected {
        if b.exists, b.frame.minY + 40 < app.buttons["Pick all shown"].frame.minY {
          b.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
        } else {
          app.scrollViews.firstMatch.swipeUp(velocity: .slow)
        }
      }
      XCTAssertTrue(b.isSelected)
    }
    XCTAssertTrue(app.staticTexts["2 agents picked"].waitForExistence(timeout: 5))
    let box = app.descendants(matching: .any)["Message to the picked agents"].firstMatch
    box.tap()
    let words = "how is it going on \(device)"
    box.typeText(words)
    picture(app, "i-several")
    app.buttons["Send"].tap()
    try await tell("/said", "\(words)|\(title)|\(other)")
    XCTAssertTrue(app.buttons["Select"].waitForExistence(timeout: 10))
  }

  @MainActor private func says(_ card: XCUIElement, _ word: String, _ timeout: TimeInterval = 5) -> Bool {
    card.descendants(matching: .any).matching(NSPredicate(format: "label == %@", word)).firstMatch
      .waitForExistence(timeout: timeout)
  }
  @MainActor private func answer(_ app: XCUIApplication, _ word: String, _ title: String) async throws {
    let b = app.buttons["\(word), \(title)"]
    XCTAssertTrue(b.waitForExistence(timeout: 10))
    press(b)
  }
  /// Turned on from the card on the grid. The question comes while the app is not on the screen.
  @MainActor private func alerts(_ app: XCUIApplication, _ title: String) async throws {
    let device = String(title.prefix(while: { $0 != " " }))
    let on = app.buttons["Turn on notifications"]
    XCTAssertTrue(on.waitForExistence(timeout: 10))
    picture(app, "j-alerts-card")
    on.tap()
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    // Only the first time on a simulator.
    let allow = home.buttons["Allow"]
    if allow.waitForExistence(timeout: 5) { allow.tap() }
    XCTAssertTrue(on.waitForNonExistence(timeout: 5))
    app.buttons["Your computers"].tap()
    let toggle = app.switches["Tell me when an agent needs me"].firstMatch
    XCTAssertTrue(toggle.waitForExistence(timeout: 5))
    XCTAssertEqual(toggle.value as? String, "1")
    try await Task.sleep(for: .seconds(2))
    picture(app, "k-alerts-on")
    XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Apple did not'")).firstMatch.exists)
    app.buttons["Done"].tap()
    XCUIDevice.shared.press(.home)
    try await tell("/start", "\(title) later")
    try await tell("/alert", device)
    let note = home.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'agent needs you' OR label CONTAINS 'agents need you'")).firstMatch
    XCTAssertTrue(note.waitForExistence(timeout: 10))
    let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    a.name = "l-alert"
    a.lifetime = .keepAlways
    add(a)
    note.tap()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
    try await answer(app, "No", "\(title) later")
    // Off again.
    app.buttons["Your computers"].tap()
    toggle.switches.firstMatch.exists ? toggle.switches.firstMatch.tap() : toggle.tap()
    try await Task.sleep(for: .seconds(1))
    XCTAssertEqual(toggle.value as? String, "0")
    try await tell("/no-alerts", device)
    app.buttons["Done"].tap()
  }
  @MainActor private func press(_ b: XCUIElement) {
    // No button works for a moment after something moved, and the other device of this test moves things too.
    for _ in 0..<8 where b.exists {
      if b.isEnabled { b.tap() }
      if b.waitForNonExistence(timeout: 1.5) { break }
    }
    XCTAssertFalse(b.exists)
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
    XCTAssertTrue(app.staticTexts["Open it to pick an answer."].firstMatch.waitForExistence(timeout: 5))
    app.buttons["Your computers"].tap()
    XCTAssertTrue(app.buttons["Sign out"].waitForExistence(timeout: 5))
    app.buttons["Done"].tap()
  }
}
