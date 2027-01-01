/// One line to one computer, through the relay. The same steps as packages/remote/src/client.ts.
import Foundation

public enum LineStatus: Equatable, Sendable {
  case connecting
  /// The computer does not know this device yet. Call `pair`.
  case unpaired
  /// The computer shows the code and waits for its person.
  case asking(code: String)
  case ready
  case refused
  case closed
}

public struct LineNow: Sendable, Equatable {
  public var status: LineStatus = .connecting
  /// Counts only after the person said that this computer is theirs.
  public var computerName: String?
  public var rights: Rights?
  public var reason: String?
  public var signedOut = false
}

/// The part of a WebSocket that a line uses. The tests have one without a network.
protocol LineSocket: Sendable {
  /// Keeps the order. A socket that is closed drops the message, and `receive` tells why.
  func send(_ data: [UInt8])
  func receive() async throws -> [UInt8]
  func close(_ code: Int, _ reason: String)
}
struct SocketClosed: Error {
  let code: Int
  let reason: String
}

actor ComputerLine {
  private let socket: LineSocket
  private let key: DeviceKey
  private let computerKey: [UInt8]
  private let changed: @Sendable (LineNow) -> Void
  private let event: @Sendable (String, Data) -> Void
  private(set) var now = LineNow()
  private var line: SealedLine?
  private var calls: [Int: CheckedContinuation<Data, Error>] = [:]
  private var count = 0
  private var pairing: (mine: [UInt8], theirs: [UInt8]?)?

  init(
    socket: LineSocket, key: DeviceKey, computerKey: [UInt8],
    changed: @escaping @Sendable (LineNow) -> Void = { _ in },
    event: @escaping @Sendable (String, Data) -> Void = { _, _ in }
  ) {
    self.socket = socket
    self.key = key
    self.computerKey = computerKey
    self.changed = changed
    self.event = event
  }

  private func set(_ f: (inout LineNow) -> Void) {
    var next = now
    f(&next)
    if next != now {
      now = next
      changed(next)
    }
  }

  /// Connects, and reads until the line closes. One message at a time, in order.
  func run() async {
    do {
      var i = Initiator(key: key, computer: computerKey)
      socket.send(try i.first())
      let answer = try await socket.receive()
      let shaken: Shaken
      do { shaken = try i.second(answer) } catch {
        // The key from the account did not match. Stop at once.
        return end(1002, "This is not the computer that the account names.")
      }
      guard let hello = try? JSONDecoder().decode(Hello.self, from: Data(shaken.payload)), hello.t == "hello",
        hello.v == 1
      else { return end(1002, "This computer runs another version of AgenticPane.") }
      line = SealedLine(shaken)
      set {
        $0.computerName = hello.computer
        $0.rights = hello.rights
        $0.status = hello.paired ? .ready : .unpaired
      }
      while true {
        let data = try await socket.receive()
        guard line != nil else { return }
        do {
          if let body = try line!.open(data) { try read(body) }
        } catch { return end(1002, "The line broke.") }
      }
    } catch let c as SocketClosed {
      closed(c.code, Self.words(c))
    } catch {
      closed(1006, "The line to the computer closed.")
    }
  }

  private func read(_ body: Data) throws {
    let m = try JSONDecoder().decode(Head.self, from: body)
    switch m.t {
    case "reply":
      guard let id = m.id, let c = calls.removeValue(forKey: id) else { return }
      if m.ok == true { c.resume(returning: body) } else { c.resume(throwing: LineError(m.error ?? "It did not work.")) }
    case "event":
      if let ev = m.ev { event(ev.ev, body) }
    case "rights":
      set { $0.rights = m.rights }
    case "nonce":
      guard let p = pairing, p.theirs == nil, let theirs = m.nonce.flatMap(Hex.bytes),
        theirs.count == Pairing.nonceBytes
      else { throw LineError("The computer said something out of order.") }
      pairing = (p.mine, theirs)
      try say(.object(["t": "reveal", "nonce": .string(Hex.of(p.mine))]))
    case "asking":
      guard let p = pairing, let theirs = p.theirs else {
        throw LineError("The computer said something out of order.")
      }
      pairing = nil
      let code = Pairing.code(
        computer: computerKey, device: key.publicBytes, computerNonce: theirs, deviceNonce: p.mine)
      set { $0.status = .asking(code: code) }
    case "paired":
      // Only an answer to our own question, after both screens had the code.
      guard case .asking = now.status else { throw LineError("The computer said something out of order.") }
      set {
        $0.rights = m.rights
        $0.status = .ready
      }
    case "refused":
      pairing = nil
      set {
        $0.reason = m.reason
        $0.status = .refused
      }
    // A newer computer may say more than this app knows.
    default: break
    }
  }

  private func say(_ m: JSON) throws {
    guard line != nil else { throw LineError("The line to the computer is closed.") }
    for part in try line!.seal([UInt8](JSONEncoder().encode(m))) { socket.send(part) }
  }

  /// Asks the computer for access. Then the status becomes `asking` with the code.
  func pair(name: String) throws {
    guard now.status == .unpaired, pairing == nil else { throw LineError("This device already asked.") }
    let nonce = Pairing.newNonce()
    pairing = (nonce, nil)
    // We promise our number first. The computer sends its own before it sees ours.
    try say(.object(["t": "pair", "name": .string(name), "commit": .string(Hex.of(Pairing.commit(nonce)))]))
  }

  func call<T: Decodable & Sendable>(_ op: String, _ args: [String: JSON] = [:], as: T.Type = T.self) async throws -> T {
    try JSONDecoder().decode(Reply<T>.self, from: try await ask(op, args)).result
  }
  /// The same, for what has no result.
  func tell(_ op: String, _ args: [String: JSON]) async throws { _ = try await ask(op, args) }

  private func ask(_ op: String, _ args: [String: JSON]) async throws -> Data {
    guard now.status == .ready else { throw LineError("The computer is not connected.") }
    count += 1
    let id = count
    return try await withCheckedThrowingContinuation { c in
      calls[id] = c
      do {
        try say(.object(["t": "call", "id": .int(id), "op": .string(op), "args": .object(args)]))
      } catch {
        calls.removeValue(forKey: id)
        c.resume(throwing: error)
      }
    }
  }

  func close() { end(1000, "You closed it.") }

  private func end(_ code: Int, _ why: String) {
    socket.close(code, "bye")
    closed(code, why)
  }
  private func closed(_ code: Int, _ why: String) {
    line = nil
    pairing = nil
    for c in calls.values { c.resume(throwing: LineError(why)) }
    calls = [:]
    set {
      $0.reason = $0.reason ?? why
      $0.signedOut = code == 4401
      if $0.status != .refused { $0.status = .closed }
    }
  }
  private static func words(_ c: SocketClosed) -> String {
    switch c.code {
    case 4401: "You were signed out."
    case 4403: "The computer removed this device."
    case 4404: "The computer is offline."
    case 4408: "The computer did not answer."
    default: "The line to the computer closed."
    }
  }
}
