/// A line to a computer that connects again when it breaks, and holds back what nobody checked.
/// The same rules as apps/web/src/connect.ts.
import Foundation
import Observation

public enum LinkStatus: Equatable, Sendable {
  case connecting, unpaired, ready, refused, offline
  case asking(code: String)
  /// The line is open, but the person did not say yet that this computer is theirs. `changed`: it has another key
  /// than the one that they checked before.
  case unverified(changed: Bool)
  case waiting(until: Date)
}

@MainActor @Observable
public final class Link: Identifiable {
  public private(set) var computer: Computer
  public private(set) var status: LinkStatus = .connecting
  public private(set) var reason: String?
  public private(set) var rights: Rights?
  public private(set) var state: ComputerState?
  /// The state came over the line that is open now. After a break, the old one stays on the screen until then.
  @ObservationIgnored private var fresh = false
  /// Nothing more will come by itself in a moment.
  var settled: Bool {
    switch status {
    case .connecting: false
    case .ready: fresh
    default: true
    }
  }
  /// The last words of each agent, for its card.
  private var words: [String: String] = [:]
  @ObservationIgnored private var saidAt: [String: Int] = [:]
  /// Everything that the grid shows of it.
  public var machine: Machine { Machine(id: id, name: name, status: status, rights: rights, state: state, words: words) }
  /// The last code that this device showed for it, to compare once more.
  public private(set) var code: String?
  /// Its own name counts only after the person said that it is theirs.
  public var name: String { rights == nil ? computer.name : ownName ?? computer.name }
  public nonisolated let id: String

  private var ownName: String?
  private let account: Account
  private let vault: Vault
  private var line: ComputerLine?
  private var now = LineNow()
  private var work: Task<Void, Never>?
  private var wait: TimeInterval = 1
  private let signedOut: () -> Void
  private let alerts: () -> String?
  /// This computer has an AgenticPane that cannot alert this device.
  public private(set) var noAlerts = false
  /// A little longer than the computer waits for its person.
  private static let askSeconds: TimeInterval = 330

  init(_ computer: Computer, account: Account, vault: Vault, alerts: @escaping () -> String?, signedOut: @escaping () -> Void) {
    self.computer = computer
    self.id = computer.id
    self.account = account
    self.vault = vault
    self.signedOut = signedOut
    self.alerts = alerts
    if computer.online { connect() } else { status = .offline }
  }

  private var known: Bool { vault.knownComputers()[computer.id] == computer.publicKey }

  /// The list of the account came again.
  func update(_ c: Computer) {
    let back = c.online && !computer.online
    computer = c
    switch status {
    case .offline where c.online: connect()
    case .waiting where back: connect()
    case .waiting where !c.online:
      work?.cancel()
      status = .offline
    default: break
    }
  }

  private func connect() {
    work?.cancel()
    status = .connecting
    fresh = false
    reason = nil
    now = LineNow()
    guard let theirs = Hex.bytes(computer.publicKey), theirs.count == Noise.keyBytes else {
      reason = "The account has no right key for this computer."
      status = .refused
      return
    }
    work = Task { [weak self, account, vault, id] in
      let key: DeviceKey
      do { key = try vault.deviceKey() } catch {
        self?.reason = error.localizedDescription
        self?.status = .refused
        return
      }
      // One stream for both, so that the order stays as the computer said it.
      let (said, tell) = AsyncStream.makeStream(of: FromLine.self)
      let line = ComputerLine(
        socket: account.socket(to: id), key: key, computerKey: theirs,
        changed: { tell.yield(.now($0)) }, event: { tell.yield(.event($0, $1)) })
      self?.line = line
      let run = Task {
        await line.run()
        tell.finish()
      }
      await withTaskCancellationHandler {
        for await s in said {
          guard !Task.isCancelled, let self else { break }
          switch s {
          case .now(let n): self.show(n)
          case .event(let ev, let body): self.event(ev, body)
          }
        }
        await run.value
      } onCancel: {
        Task { await line.close() }
      }
      guard !Task.isCancelled, let self else { return }
      if self.now.signedOut { return self.signedOut() }
      if self.status != .refused { await self.later() }
    }
  }
  private enum FromLine: Sendable {
    case now(LineNow)
    case event(String, Data)
  }

  private func show(_ n: LineNow) {
    now = n
    ownName = n.computerName
    reason = n.reason
    let known = known
    rights = known ? n.rights : nil
    switch n.status {
    case .connecting: status = .connecting
    case .unpaired:
      // The computer removed this device, or never knew it.
      state = nil
      words = [:]
      saidAt = [:]
      status = .unpaired
    case .asking(let c):
      code = c
      status = .asking(code: c)
    case .refused: status = .refused
    // `later` says what comes next.
    case .closed: break
    case .ready:
      wait = 1
      guard known else {
        status = .unverified(changed: vault.knownComputers()[computer.id] != nil)
        return
      }
      let first = status != .ready
      status = .ready
      if first {
        load()
        if alerts() != nil { tellAlerts() }
      }
    }
  }

  private func event(_ ev: String, _ body: Data) {
    // A computer that nobody checked shows nothing here.
    guard known else { return }
    if ev == "state", let s = try? JSONDecoder().decode(StateEvent.self, from: body) {
      state = s.ev.state
      fresh = true
    }
    if ev.hasPrefix("term."), !terminals.isEmpty, let t = try? JSONDecoder().decode(TermEvent.self, from: body) {
      let text = String(decoding: body, as: UTF8.self)
      for w in terminals.values where w.agent == t.ev.id { w.take(text) }
    }
    if ev == "said", let s = try? JSONDecoder().decode(SaidEvent.self, from: body) { take([s.ev.item]) }
  }

  /// Gets the events of the terminal of one agent, as the JSON that the computer sent.
  @ObservationIgnored private var terminals: [UUID: (agent: String, take: (String) -> Void)] = [:]
  public func watchTerminal(_ agent: String, _ take: @escaping (String) -> Void) -> UUID {
    let id = UUID()
    terminals[id] = (agent, take)
    return id
  }
  public func unwatchTerminal(_ id: UUID) { terminals[id] = nil }

  private func take(_ items: [Said]) {
    var next = words
    for i in items where i.kind == "agent" && i.n >= saidAt[i.agentId] ?? 0 {
      saidAt[i.agentId] = i.n
      next[i.agentId] = Grid.plain(i.text)
    }
    if next != words { words = next }
  }

  private func load() {
    let line = line
    Task {
      if let s = try? await line?.call("state", as: ComputerState.self), line === self.line {
        state = s
        fresh = true
      }
      // An AgenticPane from before 0.2.12 does not know this. Its cards then show only the state.
      if let p = try? await line?.call("room.read", as: SaidPage.self), line === self.line { take(p.items) }
    }
  }

  /// Only a computer that the person checked gets here.
  func tellAlerts() {
    guard status == .ready, let line else { return }
    let to = alerts()
    Task {
      do {
        try await line.tell("alerts.set", ["address": to.map { .string($0) } ?? .null])
        noAlerts = false
      } catch is SocketClosed {
      } catch {
        // Not when the line only broke: the next one tries again.
        if line === self.line, status == .ready { noAlerts = to != nil }
      }
    }
  }

  private func later() async {
    status = computer.online ? .waiting(until: Date().addingTimeInterval(wait)) : .offline
    guard computer.online else { return }
    let w = wait
    wait = min(wait * 2, 30)
    try? await Task.sleep(for: .seconds(w))
    if !Task.isCancelled { connect() }
  }

  /// Asks the computer to let this device in. Both then show the same code.
  public func ask(name: String) async {
    reason = nil
    if status == .refused {
      connect()
      for _ in 0..<100 where status == .connecting { try? await Task.sleep(for: .milliseconds(100)) }
    }
    guard status == .unpaired, let line else { return }
    do { try await line.pair(name: name) } catch {
      reason = error.localizedDescription
      return
    }
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(Self.askSeconds))
      if let self, line === self.line, case .asking = self.status { await line.close() }
    }
  }

  /// The person says that this computer is theirs.
  public func trust() {
    do { try vault.trust(computer) } catch {
      reason = error.localizedDescription
      return
    }
    show(now)
  }

  public func call<T: Decodable & Sendable>(_ op: String, _ args: [String: JSON] = [:], as: T.Type = T.self) async throws -> T {
    guard status == .ready, let line else { throw LineError("The computer is not connected.") }
    return try await line.call(op, args)
  }

  /// The same, for what has no result.
  public func tell(_ op: String, _ args: [String: JSON]) async throws {
    guard status == .ready, let line else { throw LineError("The computer is not connected.") }
    try await line.tell(op, args)
  }

  /// Yes or no to the question that the person saw, and to no other one.
  public func answer(_ agent: String, _ question: String, yes: Bool) async throws {
    guard status == .ready, let line else { throw LineError("The computer is not connected.") }
    try await line.tell("agent.answer", ["id": .string(agent), "questionId": .string(question), "yes": .bool(yes)])
  }

  /// What we know stays on the screen, as offline, until the line is back.
  func stop() {
    work?.cancel()
    work = nil
    line = nil
    status = .offline
    wait = 1
  }
}
