/// Talks to the iPhone. See Board.swift for why the Watch has no line of its own.
import AgenticPaneKit
import Observation
@preconcurrency import WatchConnectivity
import WatchKit

@MainActor @Observable
final class WatchSide: NSObject {
  private(set) var board: WatchBoard?
  /// Why the list may be old, or nil.
  private(set) var problem: String?
  @ObservationIgnored private var polling: Task<Void, Never>?
  /// Only the answer to the last question counts: an older list must not bring back what was answered.
  @ObservationIgnored private var turn = 0
  @ObservationIgnored private var misses = 0

  override init() {
    super.init()
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  /// While the Watch shows this app.
  func begin() {
    guard polling == nil else { return }
    polling = Task {
      while !Task.isCancelled {
        if !answering { await look() }
        try? await Task.sleep(for: .seconds(board == nil || misses > 0 ? 1 : 4))
      }
    }
  }
  func end() {
    polling?.cancel()
    polling = nil
  }

  private func look() async {
    turn += 1
    let mine = turn
    do {
      let r = try await ask(.board)
      guard mine == turn else { return }
      misses = 0
      take(r)
    } catch {
      guard mine == turn else { return }
      misses += 1
      // In the moment that the app opens, the system has no way to the iPhone yet.
      if misses > 2 { problem = error.localizedDescription }
    }
  }

  private(set) var answering = false
  func answer(_ c: WatchCard, yes: Bool) async throws {
    answering = true
    defer { answering = false }
    turn += 1
    let r = try await ask(.answer(machine: c.machine, agent: c.agent, question: c.question, yes: yes))
    if let b = r.board { board = b }
    if let e = r.error { throw LineError(e) }
    problem = nil
    WKInterfaceDevice.current().play(.success)
  }
  private func take(_ r: WatchReply) {
    if let b = r.board, b != board { board = b }
    problem = r.error
  }

  private func ask(_ a: WatchAsk) async throws -> WatchReply {
    let data = try JSONEncoder().encode(a)
    #if DEBUG
      if let r = try await Self.throughTheTest(data) { return r }
    #endif
    let s = WCSession.default
    for _ in 0..<50 where s.activationState != .activated { try? await Task.sleep(for: .milliseconds(100)) }
    let back: Data = try await withCheckedThrowingContinuation { c in
      let once = Once(c)
      // The system calls these on threads of its own.
      s.sendMessageData(
        data, replyHandler: { @Sendable d in once.end(.success(d)) },
        errorHandler: { @Sendable _ in
          // Right after an install, this is false for a while. So it is never a reason not to ask.
          let there = WCSession.default.isCompanionAppInstalled
          once.end(.failure(LineError(there ? "Your iPhone is not in reach." : "Install AgenticPane on your iPhone.")))
        })
      // The system waits for minutes.
      DispatchQueue.global().asyncAfter(deadline: .now() + 25) { @Sendable in
        once.end(.failure(LineError("Your iPhone did not answer.")))
      }
    }
    return try Self.read(back)
  }
  private static func read(_ back: Data) throws -> WatchReply {
    guard let r = try? JSONDecoder().decode(WatchReply.self, from: back) else {
      throw LineError("Update AgenticPane on your iPhone and Watch.")
    }
    return r
  }
  #if DEBUG
    /// The iOS 27.3 simulator lacks a service (appconduitd) that WatchConnectivity needs. So there the test script
    /// carries the same messages.
    private static func throughTheTest(_ data: Data) async throws -> WatchReply? {
      guard let u = ProcessInfo.processInfo.environment["AP_RELAY"].flatMap(URL.init(string:)) else { return nil }
      var r = URLRequest(url: u.appending(path: "watch-ask"))
      r.httpMethod = "POST"
      r.httpBody = data
      return try read(try await URLSession.shared.data(for: r).0)
    }
  #endif
}

extension WatchSide: WCSessionDelegate {
  nonisolated func session(_ s: WCSession, activationDidCompleteWith a: WCSessionActivationState, error: Error?) {}
}

/// The answer, an error or the end of the time: only the first one counts.
private final class Once: @unchecked Sendable {
  private let lock = NSLock()
  private var c: CheckedContinuation<Data, Error>?
  init(_ c: CheckedContinuation<Data, Error>) { self.c = c }
  func end(_ r: Result<Data, Error>) {
    lock.lock()
    let was = c
    c = nil
    lock.unlock()
    was?.resume(with: r)
  }
}
