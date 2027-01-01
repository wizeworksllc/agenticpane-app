import XCTest

/// Start it with: node apps/ios/test/e2e.mjs watch. The iPhone is let in already.
final class WatchUITests: XCTestCase {
  @MainActor private var env: [String: String] { ProcessInfo.processInfo.environment }
  @MainActor private func tell(_ path: String, _ body: String) async throws {
    var r = URLRequest(url: URL(string: env["AP_HELPER"]! + path)!)
    r.httpMethod = "POST"
    r.httpBody = Data(body.utf8)
    let (data, res) = try await URLSession.shared.data(for: r)
    XCTAssertEqual((res as? HTTPURLResponse)?.statusCode, 200, String(data: data, encoding: .utf8) ?? "")
  }
  @MainActor private func picture(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(screenshot: app.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }
  @MainActor private func answer(_ app: XCUIApplication, _ word: String, _ title: String) {
    let b = app.buttons["\(word), \(title)"]
    XCTAssertTrue(b.waitForExistence(timeout: 40))
    for _ in 0..<8 where !b.isHittable { app.swipeUp(velocity: .slow) }
    picture(app, "\(word)")
    for _ in 0..<8 where b.exists {
      if b.isEnabled, b.isHittable { b.tap() }
      if b.waitForNonExistence(timeout: 3) { break }
    }
    XCTAssertFalse(b.exists)
  }

  @MainActor func testAnswerFromTheWrist() async throws {
    continueAfterFailure = false
    guard let title = env["AP_AGENT"] else { throw XCTSkip("Start it with node apps/ios/test/e2e.mjs watch") }
    let app = XCUIApplication()
    app.launchEnvironment = ["AP_RELAY": env["AP_HELPER"]!]
    app.launch()
    XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 40))
    picture(app, "board")
    answer(app, "Yes", title)
    try await tell("/got", "\(title)|Yes")
    // A question that comes while the Watch looks.
    try await tell("/start", "\(title) again")
    answer(app, "No", "\(title) again")
    try await tell("/got", "\(title) again|No")
    XCTAssertTrue(app.staticTexts["Nothing needs you"].waitForExistence(timeout: 15))
    picture(app, "nothing")
  }
}
