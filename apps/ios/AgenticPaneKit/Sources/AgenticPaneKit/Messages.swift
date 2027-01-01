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
}
public struct Workspace: Decodable, Identifiable, Equatable, Sendable {
  public let id, name: String
}
/// The part of the state of a computer that this app shows.
public struct ComputerState: Decodable, Equatable, Sendable {
  public let agents: [Agent]
  public let workspaces: [Workspace]
}
