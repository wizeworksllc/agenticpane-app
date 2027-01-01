/// Answers the Watch, also while this app is not on the screen: the system wakes it for a moment.
import AgenticPaneKit
import SwiftUI
import WatchConnectivity

@MainActor
final class PhoneSide: NSObject {
  static let shared = PhoneSide()
  private var fleet: Fleet?
  private var asked = 0
  private var awake = UIBackgroundTaskIdentifier.invalid
  private var rest: Task<Void, Never>?

  func begin(_ fleet: Fleet) {
    self.fleet = fleet
    // An iPad has no Watch.
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }
  #if DEBUG
    /// See WatchSide: in a simulator, the test script carries the messages.
    func begin(through u: URL) {
      Task {
        while !Task.isCancelled {
          var r = URLRequest(url: u.appending(path: "watch-next"))
          r.httpMethod = "POST"
          guard let (d, _) = try? await URLSession.shared.data(for: r), let (id, body) = Self.split(d) else {
            try? await Task.sleep(for: .milliseconds(200))
            continue
          }
          r.url = u.appending(path: "watch-reply")
          r.httpBody = Data("\(id)\n".utf8) + (await answer(body))
          _ = try? await URLSession.shared.data(for: r)
        }
      }
    }
    private static func split(_ d: Data) -> (String, Data)? {
      guard let i = d.firstIndex(of: 10) else { return nil }
      return (String(decoding: d[..<i], as: UTF8.self), Data(d[(i + 1)...]))
    }
  #endif

  /// The app left the screen. The system cuts the lines soon, so close them, unless the Watch uses them now.
  func left() { if awake == .invalid { fleet?.stop() } }

  private func hold() {
    asked += 1
    rest?.cancel()
    if awake == .invalid {
      // At the end of this time the system would stop the app by force.
      awake = UIApplication.shared.beginBackgroundTask(withName: "Watch") { [weak self] in
        MainActor.assumeIsolated { self?.release() }
      }
    }
    fleet?.start()
  }
  /// The next question of the Watch comes soon, so the lines stay a little.
  private func letGo() {
    asked -= 1
    guard asked == 0 else { return }
    rest = Task {
      try? await Task.sleep(for: .seconds(10))
      if !Task.isCancelled { release() }
    }
  }
  private func release() {
    rest?.cancel()
    if UIApplication.shared.applicationState == .background { fleet?.stop() }
    UIApplication.shared.endBackgroundTask(awake)
    awake = .invalid
  }

  private func answer(_ data: Data) async -> Data {
    guard let ask = try? JSONDecoder().decode(WatchAsk.self, from: data) else {
      return WatchReply(board: nil, error: "Update AgenticPane on your iPhone.").data()
    }
    return await reply(to: ask).data()
  }

  private func reply(to ask: WatchAsk) async -> WatchReply {
    guard let fleet, fleet.signedIn else { return WatchReply(board: WatchBoard(signedIn: false)) }
    hold()
    defer { letGo() }
    await fleet.settle(seconds: 12)
    var problem = fleet.error
    if case .answer(let machine, let agent, let question, let yes) = ask {
      do {
        guard let link = fleet.links.first(where: { $0.id == machine }) else {
          throw LineError("The computer is not connected.")
        }
        // The computer takes it only for this same question.
        try await link.answer(agent, question, yes: yes)
        // The next list must not show it again.
        for _ in 0..<40 {
          guard link.state?.agents.first(where: { $0.id == agent })?.question?.id == question else { break }
          try? await Task.sleep(for: .milliseconds(50))
        }
      } catch { problem = error.localizedDescription }
    }
    guard fleet.signedIn else { return WatchReply(board: WatchBoard(signedIn: false)) }
    return WatchReply(board: WatchBoard(fleet.links.map(\.machine)), error: problem)
  }
}

extension PhoneSide: WCSessionDelegate {
  nonisolated func session(_ s: WCSession, activationDidCompleteWith a: WCSessionActivationState, error: Error?) {}
  nonisolated func sessionDidBecomeInactive(_ s: WCSession) {}
  /// The person changed to another Watch.
  nonisolated func sessionDidDeactivate(_ s: WCSession) { s.activate() }

  nonisolated func session(
    _ s: WCSession, didReceiveMessageData data: Data, replyHandler: @escaping (Data) -> Void
  ) {
    let back = Back(say: replyHandler)
    Task { @MainActor in back.say(await answer(data)) }
  }
}
/// The system lets any thread call it.
private struct Back: @unchecked Sendable { let say: (Data) -> Void }
