import XCTest

/// Plays the App Store video while the script records the screen. Start it with: node apps/ios/film/film.mjs
final class FilmUITests: XCTestCase {
  @MainActor private var env: [String: String] { ProcessInfo.processInfo.environment }

  @MainActor private func tell(_ path: String, _ body: String = "") async throws {
    var r = URLRequest(url: URL(string: env["AP_HELPER"]! + path)!)
    r.httpMethod = "POST"
    r.httpBody = Data(body.utf8)
    r.timeoutInterval = 240
    let (data, res) = try await URLSession.shared.data(for: r)
    XCTAssertEqual((res as? HTTPURLResponse)?.statusCode, 200, String(data: data, encoding: .utf8) ?? "")
  }
  @MainActor private func hold(_ seconds: Double) async throws { try await Task.sleep(for: .seconds(seconds)) }

  /// A tap, and its place on the screen (0 to 1), so that the edit can show a finger there.
  @MainActor private func tap(_ app: XCUIApplication, _ b: XCUIElement, _ name: String) async throws {
    XCTAssertTrue(b.waitForExistence(timeout: 120), name)
    let (f, all) = (b.frame, app.frame)
    try await tell("/mark", "tap \(name) \(f.midX / all.width) \(f.midY / all.height)")
    b.tap()
    try await tell("/mark", "tapped \(name)")
  }

  @MainActor func testFilm() async throws {
    continueAfterFailure = false
    guard let server = env["AP_SERVER"], env["AP_FILM"] != nil else { throw XCTSkip("Only for the video") }
    let app = XCUIApplication()
    app.launchEnvironment = ["AP_SERVER": server, "AP_TEST": UUID().uuidString]
    app.launch()
    try await letIn(app)
    if env["AP_FILM"] == "wide" { XCUIDevice.shared.orientation = .landscapeLeft }

    let fix = "Fix the due date on invoices"
    let card = app.otherElements["card \(fix)"]
    XCTAssertTrue(card.waitForExistence(timeout: 120))
    try await hold(3)
    try await tell("/action")

    try await tell("/mark", "fleet")
    try await hold(4)
    try await tell("/cue", "search-asks")
    try await tell("/mark", "needs")
    try await hold(3)

    // No button works for a moment after something moved.
    let yes = app.buttons["Yes, \(fix)"]
    XCTAssertTrue(yes.exists)
    for _ in 0..<5 where yes.exists {
      try await tap(app, yes, "yes")
      if yes.waitForNonExistence(timeout: 1.5) { break }
    }
    XCTAssertFalse(yes.exists)
    try await hold(2.5)

    try await tap(app, app.buttons["Open \(fix)"], "open")
    // On a slow Mac the page of the terminal needs some seconds before it draws.
    try await hold(14)
    try await tap(app, app.buttons["Changes"], "changes")
    try await hold(4)
    try await tap(app, app.buttons["Close"], "close")
    try await hold(1)

    try await tap(app, app.buttons["New agent"], "new")
    let task = app.descendants(matching: .any).matching(
      NSPredicate(format: "label == 'Task' AND (elementType == 49 OR elementType == 52)")
    ).firstMatch
    for _ in 0..<4 where !(task.exists && task.isHittable) { app.swipeUp(velocity: .slow) }
    try await tap(app, task, "task")
    try await tell("/mark", "type")
    for word in ["Add ", "dark ", "mode ", "to ", "the ", "settings"] { app.typeText(word) }
    try await hold(1)
    try await tap(app, app.buttons["Start"], "start")
    let close = app.buttons["Close"]
    XCTAssertTrue(close.waitForExistence(timeout: 120))
    try await hold(14)
    try await tap(app, close, "close2")
    try await tell("/mark", "end")
    try await hold(5)
    try await tell("/cut")
  }

  /// Before the camera runs: sign in, and both computers let this iPhone in.
  @MainActor private func letIn(_ app: XCUIApplication) async throws {
    let email = app.textFields["Email"]
    XCTAssertTrue(email.waitForExistence(timeout: 120))
    // On a busy Mac the first tap can come before the field listens.
    for _ in 0..<5 {
      email.tap()
      if app.keyboards.firstMatch.waitForExistence(timeout: 3) { break }
    }
    email.typeText(env["AP_EMAIL"]!)
    app.secureTextFields["Password"].tap()
    app.secureTextFields["Password"].typeText(env["AP_PASSWORD"]! + "\n")
    let ask = app.buttons["Ask for access"]
    XCTAssertTrue(ask.waitForExistence(timeout: 120))
    // iOS offers to save the password.
    let later = app.buttons["Not Now"]
    if later.waitForExistence(timeout: 25) {
      for _ in 0..<4 where later.exists {
        later.tap()
        _ = later.waitForNonExistence(timeout: 4)
      }
    }
    ask.tap()
    let codes = app.staticTexts.matching(identifier: "code")
    XCTAssertTrue(codes.element(boundBy: 1).waitForExistence(timeout: 120))
    for code in codes.allElementsBoundByIndex.map(\.label) { try await tell("/allow", code) }
    let mine = app.buttons["Yes, it is mine"]
    // One question for each computer. A tap can miss while a card moves, so go on until both computers show their agents.
    let both = [app.otherElements["card Fix the due date on invoices"], app.otherElements["card Move the docs to the new layout"]]
    for _ in 0..<12 where mine.firstMatch.exists || !both[0].exists || !both[1].exists {
      if mine.firstMatch.waitForExistence(timeout: 20) { mine.firstMatch.tap() }
      try await hold(3)
    }
    XCTAssertTrue(both[0].exists && both[1].exists)
    XCTAssertFalse(mine.firstMatch.exists)
    // The card that offers notifications is not in the story.
    let quiet = app.buttons["Not now"]
    for _ in 0..<4 {
      guard quiet.waitForExistence(timeout: 10) else { break }
      quiet.tap()
      try await hold(2)
    }
    XCTAssertFalse(quiet.exists)
  }
}
