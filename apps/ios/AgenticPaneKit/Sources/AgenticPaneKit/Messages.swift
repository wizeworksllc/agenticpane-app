/// What this device and a computer say to each other inside the encrypted line. See packages/remote/src/messages.ts.
import Foundation

public struct Rights: Codable, Equatable, Sendable {
  public var see, answer, type, start, stop, manage: Bool
}

/// Any JSON, for the arguments of a call.
public enum JSON: Encodable, Equatable, Sendable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral,
  ExpressibleByBooleanLiteral
{
  case string(String), int(Int), bool(Bool), list([JSON]), object([String: JSON]), null
  public init(stringLiteral s: String) { self = .string(s) }
  public init(integerLiteral n: Int) { self = .int(n) }
  public init(booleanLiteral b: Bool) { self = .bool(b) }
  public func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .string(let v): try c.encode(v)
    case .int(let v): try c.encode(v)
    case .bool(let v): try c.encode(v)
    case .list(let v): try c.encode(v)
    case .object(let v): try c.encode(v)
    case .null: try c.encodeNil()
    }
  }
}

/// The first look at a message. Its large part is read later, as the type that the caller wants.
struct Head: Decodable {
  struct Event: Decodable { let ev: String }
  let t: String
  let id: Int?
  let ok: Bool?
  let error: String?
  let reason: String?
  let nonce: String?
  let rights: Rights?
  let ev: Event?
}
struct Hello: Decodable {
  let t: String
  let v: Int
  let computer: String
  let paired: Bool
  let rights: Rights?
}
struct Reply<T: Decodable>: Decodable { let result: T }
struct StateEvent: Decodable {
  struct Body: Decodable { let state: ComputerState }
  let ev: Body
}

public enum AgentStatus: String, Decodable, Sendable {
  case starting, working, needs, done, idle, stopped, failed, unknown
  public init(from decoder: Decoder) throws {
    // A newer AgenticPane may know more states than this app.
    self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
  }
}
public struct Question: Decodable, Equatable, Sendable {
  public let id, title, detail: String
  public let answerable: Bool
}
public struct Agent: Decodable, Identifiable, Equatable, Sendable {
  public let id, workspaceId, cli, title: String
  public let status: AgentStatus
  public let question: Question?
  /// Why it failed or stopped.
  public let note: String?
  /// What it does now, in a few words.
  public let activity: String?
  public let branch: String?
  public let createdAt: Double
  /// When its last work began, and how long that took. In milliseconds.
  public let turnAt, turnMs: Double?
  /// The sub-agents at work. `.some(nil)`: its tool does not tell. `nil`: an older AgenticPane.
  public let helpers: Int??

  private enum Keys: String, CodingKey {
    case id, workspaceId, cli, title, status, question, note, activity, branch, createdAt, turnAt, turnMs, helpers
  }
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    id = try c.decode(String.self, forKey: .id)
    workspaceId = try c.decode(String.self, forKey: .workspaceId)
    cli = try c.decode(String.self, forKey: .cli)
    title = try c.decode(String.self, forKey: .title)
    status = try c.decode(AgentStatus.self, forKey: .status)
    question = try c.decodeIfPresent(Question.self, forKey: .question)
    note = try c.decodeIfPresent(String.self, forKey: .note)
    activity = try c.decodeIfPresent(String.self, forKey: .activity)
    branch = try c.decodeIfPresent(String.self, forKey: .branch)
    createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
    turnAt = try c.decodeIfPresent(Double.self, forKey: .turnAt)
    turnMs = try c.decodeIfPresent(Double.self, forKey: .turnMs)
    helpers = c.contains(.helpers) ? .some(try c.decodeIfPresent(Int.self, forKey: .helpers)) : nil
  }
}
public struct ProjectLook: Decodable, Equatable, Sendable {
  public var color: String
  public var pattern: Int
  /// `letters`, `icon` or `image`.
  public var kind, text, icon: String
  /// Names the picture, so that we ask for it only once.
  public var image: String?
  public init(color: String, pattern: Int, kind: String, text: String, icon: String, image: String?) {
    self.color = color
    self.pattern = pattern
    self.kind = kind
    self.text = text
    self.icon = icon
    self.image = image
  }
}
public struct ProjectImage: Decodable, Sendable {
  public let type, data: String
}
public struct Workspace: Decodable, Identifiable, Equatable, Sendable {
  public let id, name: String
  public let path: String?
  /// Nil when the folder is not in git.
  public let branch: String?
  /// Nil until the person changes it. Then the look comes from the name.
  public let look: ProjectLook?
}
public enum MachineKind: String, Decodable, Sendable {
  case mini, desktop, laptop
  public init(from decoder: Decoder) throws {
    self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .desktop
  }
}
/// The part of the state of a computer that this app shows.
public struct ComputerState: Decodable, Equatable, Sendable {
  public struct Body: Decodable, Equatable, Sendable { public let kind: MachineKind? }
  public let agents: [Agent]
  public let workspaces: [Workspace]
  /// The first one is the computer itself.
  public let machines: [Body]?
  public let clis: [CliInfo]?
}
public struct CliInfo: Decodable, Identifiable, Equatable, Sendable {
  public let id, label: String
  public let found: Bool
  /// Nil when the computer could not find out.
  public let signedIn: Bool?
}

/// What an agent changed in its folder.
public struct Review: Decodable, Sendable {
  public let base: String
  public let files: [ChangedFile]
}
public struct ChangedFile: Decodable, Identifiable, Equatable, Sendable {
  public let path: String
  /// `added`, `changed`, `deleted` or `renamed`.
  public let kind: String
  public let added, removed: Int
  public let binary: Bool
  public var id: String { path }
}
public struct FileDiff: Decodable, Sendable {
  public struct Line: Decodable, Sendable {
    /// `same`, `add` or `del`.
    public let kind: String
    public let old, new: Int?
    public let text: String
  }
  public struct Hunk: Decodable, Sendable {
    public let header: String
    public let lines: [Line]
  }
  public let binary, tooBig: Bool
  public let hunks: [Hunk]
}
/// Where a new project can go, and the git projects that are there already.
public struct ProjectPlaces: Decodable, Sendable { public let places, folders: [String] }

/// What an agent said, from the chat that the computer writes down.
struct Said: Decodable, Sendable {
  let n: Int
  let agentId, kind, text: String
}
struct SaidPage: Decodable, Sendable { let items: [Said] }
struct SaidEvent: Decodable {
  struct Body: Decodable { let item: Said }
  let ev: Body
}
struct TermEvent: Decodable {
  struct Body: Decodable { let id: String }
  let ev: Body
}
