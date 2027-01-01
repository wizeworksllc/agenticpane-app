/// What the Watch shows. watchOS lets an app like this hold no line of its own (Apple, TN3135), so the Watch asks the
/// iPhone, and the iPhone asks the computers. The keys and the rights stay on the iPhone.
import Foundation

public enum WatchAsk: Codable, Equatable, Sendable {
  case board
  case answer(machine: String, agent: String, question: String, yes: Bool)
}

public struct WatchReply: Codable, Equatable, Sendable {
  public var board: WatchBoard?
  public var error: String?
  public init(board: WatchBoard?, error: String? = nil) {
    self.board = board
    self.error = error
  }
  /// Apple refuses a message over 64 KB. The last cards come when the first ones are answered.
  public func data() -> Data {
    var r = self
    while true {
      let d = (try? JSONEncoder().encode(r)) ?? Data()
      guard d.count > 60_000, r.board?.cards.isEmpty == false else { return d }
      r.board?.cards.removeLast()
    }
  }
}

/// One agent that waits for the person.
public struct WatchCard: Codable, Identifiable, Equatable, Sendable {
  public let id, machine, machineName: String
  public let machineKind: MachineKind
  public let agent, name, cli, project: String
  public let look: ProjectLook
  public let question, title, detail: String
  /// Why there is no Yes and No here, or nil.
  public let noAnswer: String?
}

public struct WatchBoard: Codable, Equatable, Sendable {
  public struct Count: Codable, Equatable, Sendable { public let kind: Kind; public let n: Int }
  public var signedIn: Bool
  public var cards: [WatchCard] = []
  public var counts: [Count] = []
  /// Computers that the person must look at, in words.
  public var notes: [String] = []

  /// A longer command is not for a wrist: nobody should say yes to what they cannot read whole.
  static let longest = 600
  /// More is not for a wrist.
  static let most = 20

  public init(signedIn: Bool) { self.signedIn = signedIn }
  public init(_ machines: [Machine]) {
    signedIn = true
    let items = Grid.items(machines, Grid.projects(machines))
    let waiting = items.filter { $0.kind == .needs }
    cards = waiting.prefix(Self.most).map(Self.card)
    counts = Kind.allCases.compactMap { k in
      let n = items.count { $0.kind == k }
      return n == 0 ? nil : Count(kind: k, n: n)
    }
    notes = machines.compactMap { m in
      switch m.status {
      case .ready: nil
      case .unpaired, .asking, .refused, .unverified: "\(m.name) needs access. Open AgenticPane on your iPhone."
      case .connecting, .waiting, .offline: "\(m.name) is offline."
      }
    }
    if waiting.count > Self.most { notes.insert("\(waiting.count - Self.most) more wait. See your iPhone.", at: 0) }
  }

  private static func card(_ i: Item) -> WatchCard {
    let q = i.agent.question
    let detail = q?.detail ?? "", title = q?.title ?? i.words
    let long = detail.count > longest || title.count > longest
    let no: String? =
      q == nil || q?.answerable == false ? "Answer this one on a bigger screen."
      : !i.mayAnswer ? "Your iPhone may not answer on \(i.machineName)."
      : long ? "This is too long for the Watch. Answer it on your iPhone." : nil
    return WatchCard(
      id: i.id, machine: i.machine, machineName: i.machineName, machineKind: i.machineKind, agent: i.agent.id,
      name: i.name, cli: i.agent.cli, project: i.project.name, look: i.project.look, question: q?.id ?? "",
      title: String(title.prefix(longest)), detail: String(detail.prefix(longest)) + (detail.count > longest ? "…" : ""),
      noAnswer: no)
  }
}
