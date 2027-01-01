/// Every agent on every computer, as the grid shows them: which state, which project, which order, which group.
/// The same rules as apps/web/src/agents.ts and looks.tsx.
import Foundation

/// One computer at one moment.
public struct Machine: Identifiable, Equatable, Sendable {
  public let id, name: String
  public let status: LinkStatus
  public let rights: Rights?
  public let state: ComputerState?
  /// The last words of each agent, without Markdown.
  public let words: [String: String]
  public init(
    id: String, name: String, status: LinkStatus, rights: Rights?, state: ComputerState?, words: [String: String] = [:]
  ) {
    self.id = id
    // A Mac adds `.local` to its name, which says nothing here.
    self.name = name.replacing(/(?i)\.(local|lan)$/, with: "")
    self.status = status
    self.rights = rights
    self.state = state
    self.words = words
  }
  public var kind: MachineKind { state?.machines?.first?.kind ?? .desktop }
  /// Why no agent can start there, or nil.
  public var noStart: String? {
    switch status {
    case .unpaired, .asking, .refused: "Needs access"
    case .unverified: "Not checked yet"
    case .ready where state != nil: rights?.start == true ? nil : "Not allowed to start"
    default: "Not connected"
    }
  }
}

/// The state as the grid colors it. `off`: its computer has no line to us now. In the order of the grid: what waits for
/// the person comes first.
public enum Kind: Int, CaseIterable, Codable, Sendable, Comparable {
  case needs, failed, working, done, stopped, off
  public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
  public var words: String {
    switch self {
    case .needs: "Needs you"
    case .failed: "Failed"
    case .working: "Working"
    case .done: "Done"
    case .stopped: "Stopped"
    case .off: "Offline"
    }
  }
}

/// The same project on more computers is one project here. Its name joins them, but never two of one computer.
public struct Project: Identifiable, Equatable, Sendable {
  public struct Place: Equatable, Sendable { public let machine: String; public let workspace: Workspace }
  public let id, name: String
  public var look: ProjectLook
  public var at: [Place]
}

public struct Item: Identifiable, Equatable, Sendable {
  /// Unique over all computers.
  public let id: String
  public let machine, machineName: String
  public let machineKind: MachineKind
  public let agent: Agent
  public let kind: Kind
  public let project: Project
  public let words: String
  /// What this device may do there. Nil without a line.
  public let rights: Rights?
  public var mayAnswer: Bool { rights?.answer == true }
  public var mayType: Bool { rights?.type == true }
  public var running: Bool { ![.stopped, .failed, .unknown].contains(agent.status) }
  /// Why this agent cannot get a message now, or nil.
  public var noMessage: String? {
    if kind == .off { return "\(machineName) is offline." }
    if !mayType { return "This device may not type on \(machineName)." }
    if agent.cli == "shell" { return "\(name) is a plain terminal, not an agent." }
    if kind == .needs { return "\(name) waits for an answer. Answer it first." }
    if !running { return "\(name) is not running." }
    if agent.status == .starting { return "\(name) is still starting." }
    return nil
  }
  public var name: String { agent.title.isEmpty ? toolName(agent.cli) : agent.title }
  /// How many sub-agents work for it: a number, or a dash when nobody knows.
  public var helpers: (n: String, words: String) {
    switch agent.helpers {
    case .some(.some(let n)):
      (String(n), n == 0 ? "No sub-agents at work" : "\(n) sub-agent\(n == 1 ? "" : "s") at work")
    case .some(.none): ("–", "Sub-agents: \(toolName(agent.cli)) does not say")
    case .none: ("–", "Sub-agents: update AgenticPane on that computer to see this")
    }
  }
}

public let toolNames = ["claude": "Claude Code", "codex": "Codex", "copilot": "GitHub Copilot", "shell": "Terminal"]
public func toolName(_ cli: String) -> String { toolNames[cli] ?? cli }

public struct Filter: Equatable, Sendable {
  public var kind: Kind?
  public var tool: String?
  public var words = ""
  public init() {}
  public var isOn: Bool { kind != nil || tool != nil || !words.trimmingCharacters(in: .whitespaces).isEmpty }
}

public enum GroupBy: String, CaseIterable, Sendable {
  case none = "", machine, project, kind, tool
  public var words: String {
    switch self {
    case .none: "No groups"
    case .machine: "Computer"
    case .project: "Project"
    case .kind: "State"
    case .tool: "Tool"
    }
  }
}
public struct Group: Identifiable, Equatable, Sendable {
  /// What the group is about, for its picture.
  public enum Subject: Equatable, Sendable { case machine(Machine), project(Project), kind(Kind), tool(String) }
  public let id, name: String
  public let of: Subject
  public var items: [Item]
}

public enum Grid {
  public static func projects(_ machines: [Machine]) -> [Project] {
    var all: [String: Project] = [:]
    for m in machines {
      for w in m.state?.workspaces ?? [] {
        var key = w.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if all[key]?.at.contains(where: { $0.machine == m.id }) == true { key = "\(key) \(m.id) \(w.id)" }
        var p = all[key] ?? Project(id: key, name: w.name, look: .of(w.name), at: [])
        if let look = w.look, !p.at.contains(where: { $0.workspace.look != nil }) { p.look = look }
        p.at.append(.init(machine: m.id, workspace: w))
        all[key] = p
      }
    }
    return all.values.sorted { byName($0.name, $1.name, $0.id, $1.id) }
  }

  public static func items(_ machines: [Machine], _ projects: [Project]) -> [Item] {
    var at: [String: Project] = [:]
    for p in projects { for x in p.at { at["\(x.machine) \(x.workspace.id)"] = p } }
    var items: [Item] = []
    for m in machines {
      for a in m.state?.agents ?? [] {
        guard let p = at["\(m.id) \(a.workspaceId)"] else { continue }
        let kind = kind(m, a)
        items.append(
          Item(
            id: "\(m.id) \(a.id)", machine: m.id, machineName: m.name, machineKind: m.kind, agent: a, kind: kind,
            project: p, words: words(a, kind, m.words[a.id]), rights: m.status == .ready ? m.rights : nil))
      }
    }
    // Within a state the order never changes by itself, so a card does not jump while you look at it.
    return items.sorted {
      ($0.kind.rawValue, -$0.agent.createdAt, $0.id) < ($1.kind.rawValue, -$1.agent.createdAt, $1.id)
    }
  }

  static func kind(_ m: Machine, _ a: Agent) -> Kind {
    guard m.status == .ready else { return .off }
    return switch a.status {
    case .needs: .needs
    case .failed: .failed
    case .stopped: .stopped
    case .working, .starting: .working
    case .done, .idle, .unknown: .done
    }
  }

  static func words(_ a: Agent, _ kind: Kind, _ said: String?) -> String {
    if kind == .needs { return a.question?.title ?? "It waits for you." }
    if kind == .failed { return a.note ?? "It ended with an error." }
    if a.status == .starting { return "Starting." }
    if kind == .working { return a.activity ?? "Working." }
    if let said, !said.isEmpty { return said }
    return a.note ?? (a.status == .idle ? "Ready for work." : "\(kind.words).")
  }

  public static func filter(_ items: [Item], _ f: Filter) -> [Item] {
    let words = f.words.trimmingCharacters(in: .whitespaces).lowercased()
    return items.filter { i in
      (f.kind == nil || i.kind == f.kind) && (f.tool == nil || i.agent.cli == f.tool)
        && (words.isEmpty
          || ([i.name, i.machineName, i.project.name, toolName(i.agent.cli), i.agent.branch ?? ""]
            + i.project.at.map { $0.workspace.path ?? "" }).joined(separator: " ").lowercased().contains(words))
    }
  }

  /// `all`: also the computers without agents. A free one is good to know.
  public static func groups(_ by: GroupBy, _ items: [Item], _ machines: [Machine], all: Bool) -> [Group] {
    if by == .machine {
      return machines.map { m in
        Group(id: m.id, name: m.name, of: .machine(m), items: items.filter { $0.machine == m.id })
      }.filter { all || !$0.items.isEmpty }
    }
    var groups: [Group] = []
    var place: [String: Int] = [:]
    for i in items {
      let g: Group =
        switch by {
        case .project: Group(id: i.project.id, name: i.project.name, of: .project(i.project), items: [])
        case .kind: Group(id: "\(i.kind)", name: i.kind.words, of: .kind(i.kind), items: [])
        default: Group(id: i.agent.cli, name: toolName(i.agent.cli), of: .tool(i.agent.cli), items: [])
        }
      if place[g.id] == nil {
        place[g.id] = groups.count
        groups.append(g)
      }
      groups[place[g.id]!].items.append(i)
    }
    // The states have their own order, and the items are already in it.
    return by == .kind ? groups : groups.sorted { byName($0.name, $1.name, $0.id, $1.id) }
  }
  private static func byName(_ a: String, _ b: String, _ idA: String, _ idB: String) -> Bool {
    let r = a.localizedStandardCompare(b)
    return r == .orderedSame ? idA < idB : r == .orderedAscending
  }

  /// Agents write Markdown. A card has room for two plain lines.
  public static func plain(_ text: String) -> String {
    let s = String(text.prefix(600))
      .replacing(/(?m)```[^\n]*|[*`#>|]+|^\s*[-=]{3,}\s*$/, with: " ")
      .replacing(/\[([^\]]+)\]\([^)]*\)/, with: { $0.output.1 })
      .replacing(/\s+/, with: " ")
      .replacing(/\ (?=[.,;:!?](?:\s|$))/, with: "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return String(s.prefix(220))
  }

  /// How long ago the last work ended, or began.
  public static func since(_ a: Agent, _ now: Date) -> String {
    guard let at = a.turnAt else { return "" }
    let m = max(0, Int((now.timeIntervalSince1970 * 1000 - at - (a.turnMs ?? 0)) / 60_000))
    return m < 60 ? "\(m)m" : m < 48 * 60 ? "\(m / 60)h" : "\(m / 1440)d"
  }
}

extension ProjectLook {
  public static let hues = [
    "#c2255c", "#6741d9", "#0b7285", "#8a5a2b", "#4a5060", "#9c36b5", "#a33a1c", "#5a7410",
  ]
  /// The look of a project that nobody changed. The same name gives the same look on every device.
  public static func of(_ name: String) -> ProjectLook {
    var h: UInt32 = 2_166_136_261
    for c in name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().unicodeScalars {
      h = (h ^ c.value) &* 16_777_619
    }
    h ^= h >> 15
    return ProjectLook(
      color: hues[Int(h % 8)], pattern: Int((h >> 8) % 8), kind: "letters", text: letters(name), icon: "cart", image: nil)
  }
  public static func letters(_ name: String) -> String {
    let w = name.split(whereSeparator: { $0.isWhitespace || "_.-".contains($0) })
    func first(_ s: some StringProtocol, _ n: Int) -> String {
      var u = String.UnicodeScalarView()
      u.append(contentsOf: s.unicodeScalars.prefix(n))
      return String(u)
    }
    let t = w.count > 1 ? first(w[0], 1) + first(w[1], 1) : first(name.trimmingCharacters(in: .whitespacesAndNewlines), 2)
    return t.uppercased()
  }
}
