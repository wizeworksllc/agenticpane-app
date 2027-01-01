import CryptoKit
import Foundation
import Testing

@testable import AgenticPaneKit

/// The computer's side of a line, in memory. It does what a test tells it, also wrong things.
final class FakeComputer: LineSocket, @unchecked Sendable {
  let key = DeviceKey()
  private let paired: Bool
  private let hello: Int
  private let lock = NSLock()
  private var line: SealedLine?
  private var heard: [[String: Any]] = []
  private(set) var closedWith: Int?
  private let out: AsyncThrowingStream<[UInt8], Error>
  private let put: AsyncThrowingStream<[UInt8], Error>.Continuation
  /// The public key of the device, as the handshake proved it.
  private(set) var device: [UInt8] = []

  init(paired: Bool, hello: Int = 1) {
    self.paired = paired
    self.hello = hello
    (out, put) = AsyncThrowingStream.makeStream()
  }
  func send(_ data: [UInt8]) {
    lock.withLock {
      if line != nil {
        if let d = try! line!.open(data) { heard.append(try! JSONSerialization.jsonObject(with: d) as! [String: Any]) }
        return
      }
      // The answering side of Noise IK, written out.
      var r = Responding(key: key)
      device = try! r.first(data)
      let rights = paired ? #"{"see":true,"answer":true,"type":false,"start":false,"stop":false,"manage":false}"# : "null"
      let (m, s) = try! r.second(
        Array(#"{"t":"hello","v":\#(hello),"computer":"Real name","paired":\#(paired),"rights":\#(rights)}"#.utf8))
      line = SealedLine(s)
      put.yield(m)
    }
  }
  func receive() async throws -> [UInt8] {
    // Each new iterator goes on where the last one stopped.
    for try await d in out { return d }
    throw SocketClosed(code: 1006, reason: "")
  }
  func close(_ code: Int, _ reason: String) {
    lock.withLock { closedWith = code }
    put.finish(throwing: SocketClosed(code: code, reason: ""))
  }
  func say(_ json: String) { lock.withLock { for p in try! line!.seal(Array(json.utf8)) { put.yield(p) } } }
  func drop(_ code: Int) { put.finish(throwing: SocketClosed(code: code, reason: "")) }
  func next(_ t: String) async throws -> [String: Any] {
    for _ in 0..<400 {
      if let m = lock.withLock({ heard.firstIndex { $0["t"] as? String == t }.map { heard.remove(at: $0) } }) { return m }
      try await Task.sleep(for: .milliseconds(5))
    }
    throw LineError("The device never said \(t).")
  }
}

/// Only for tests: this app never answers a handshake.
struct Responding {
  private let key: DeviceKey
  private let e = DeviceKey()
  private var h: [UInt8]
  private var ck: [UInt8]
  private var cipher = CipherState()
  private var re: [UInt8] = []
  private var rs: [UInt8] = []
  init(key: DeviceKey) {
    self.key = key
    h = Blake2s.hash(Array(Noise.name.utf8))
    ck = h
    mix([])
    mix(key.publicBytes)
  }
  private mutating func mix(_ d: [UInt8]) { h = Blake2s.hash(h + d) }
  private static func two(_ ck: [UInt8], _ ikm: [UInt8]) -> ([UInt8], [UInt8]) {
    let t = Blake2s.hmac(key: ck, ikm)
    let a = Blake2s.hmac(key: t, [1])
    return (a, Blake2s.hmac(key: t, a + [2]))
  }
  private mutating func mixKey(_ ikm: [UInt8]) {
    let (a, b) = Self.two(ck, ikm)
    ck = a
    cipher = CipherState(b)
  }
  private mutating func read(_ d: [UInt8]) throws -> [UInt8] {
    let p = try cipher.decrypt(d, with: h)
    mix(d)
    return p
  }
  mutating func first(_ m: [UInt8]) throws -> [UInt8] {
    re = Array(m[..<32])
    mix(re)
    mixKey(try Noise.dh(key, re))
    rs = try read(Array(m[32..<80]))
    mixKey(try Noise.dh(key, rs))
    _ = try read(Array(m[80...]))
    return rs
  }
  mutating func second(_ payload: [UInt8]) throws -> ([UInt8], Shaken) {
    mix(e.publicBytes)
    mixKey(try Noise.dh(e, re))
    mixKey(try Noise.dh(e, rs))
    let c = try cipher.encrypt(payload, with: h)
    mix(c)
    let (a, b) = Self.two(ck, [])
    return (e.publicBytes + c, Shaken(send: CipherState(b), receive: CipherState(a), hash: h, payload: []))
  }
}

@Suite(.timeLimit(.minutes(1))) struct LineTests {
  func until(_ line: ComputerLine, _ f: @Sendable (LineNow) -> Bool) async throws {
    for _ in 0..<400 {
      if f(await line.now) { return }
      try await Task.sleep(for: .milliseconds(5))
    }
    Issue.record("never happened: \(await line.now)")
  }
  func open(_ c: FakeComputer, key: DeviceKey = DeviceKey(), theirs: [UInt8]? = nil) -> ComputerLine {
    let l = ComputerLine(socket: c, key: key, computerKey: theirs ?? c.key.publicBytes)
    Task { await l.run() }
    return l
  }

  @Test func bothScreensShowTheSameCode() async throws {
    let c = FakeComputer(paired: false)
    let me = DeviceKey()
    let l = open(c, key: me)
    try await until(l) { $0.status == .unpaired }
    #expect(c.device == me.publicBytes)
    try await l.pair(name: "iPad")
    let ask = try await c.next("pair")
    #expect(ask["name"] as? String == "iPad")
    let nonce = Pairing.newNonce()
    c.say(#"{"t":"nonce","nonce":"\#(Hex.of(nonce))"}"#)
    let mine = bytes(try await c.next("reveal")["nonce"] as! String)
    #expect(Hex.of(Pairing.commit(mine)) == ask["commit"] as? String, "it shows the number that it promised")
    c.say(#"{"t":"asking"}"#)
    let code = Pairing.code(
      computer: c.key.publicBytes, device: me.publicBytes, computerNonce: nonce, deviceNonce: mine)
    try await until(l) { $0.status == .asking(code: code) }
    c.say(#"{"t":"paired","rights":{"see":true,"answer":true,"type":false,"start":false,"stop":false,"manage":false}}"#)
    try await until(l) { $0.status == .ready && $0.rights?.answer == true }
  }

  @Test func aComputerCannotSkipTheCode() async throws {
    for early in [
      #"{"t":"paired","rights":{"see":true,"answer":true,"type":true,"start":true,"stop":true,"manage":true}}"#,
      #"{"t":"asking"}"#, #"{"t":"nonce","nonce":"00"}"#,
    ] {
      let c = FakeComputer(paired: false)
      let l = open(c)
      try await until(l) { $0.status == .unpaired }
      try await l.pair(name: "iPad")
      _ = try await c.next("pair")
      c.say(early)
      try await until(l) { $0.status == .closed }
      #expect(c.closedWith == 1002)
    }
  }

  @Test func anotherKeyThanTheAccountNamesStopsAtOnce() async throws {
    // The server gives the key of one computer, and another one answers.
    let real = FakeComputer(paired: true)
    let w = Vectors.ours.line
    final class Wrong: LineSocket, @unchecked Sendable {
      let answer: [UInt8]
      init(_ a: [UInt8]) { answer = a }
      func send(_ data: [UInt8]) {}
      func receive() async throws -> [UInt8] { answer }
      func close(_ code: Int, _ reason: String) {}
    }
    let l = ComputerLine(socket: Wrong(bytes(w.second)), key: DeviceKey(), computerKey: real.key.publicBytes)
    await l.run()
    #expect(await l.now.status == .closed)
    #expect(await l.now.reason == "This is not the computer that the account names.")
  }

  @Test func callsGetTheirOwnAnswers() async throws {
    let c = FakeComputer(paired: true)
    let l = open(c)
    try await until(l) { $0.status == .ready }
    let a = Task { try await l.call("state", as: ComputerState.self) }
    let first = try await c.next("call")["id"] as! Int
    let b = Task { try await l.call("other", ["n": 1, "x": .list(["a", true])], as: [String].self) }
    let other = try await c.next("call")
    #expect((other["args"] as? [String: Any])?["n"] as? Int == 1)
    c.say(#"{"t":"reply","id":\#(other["id"] as! Int),"ok":false,"error":"This browser is not allowed to do that."}"#)
    await #expect(throws: LineError("This browser is not allowed to do that.")) { try await b.value }
    c.say(
      #"{"t":"reply","id":\#(first),"ok":true,"result":{"agents":[{"id":"1","workspaceId":"w","cli":"claude","title":"T","status":"from the future","question":null,"new":1}],"workspaces":[]}}"#
    )
    #expect(try await a.value.agents.first?.status == .unknown, "a newer computer does not break this app")
    let lost = Task { try await l.call("never", as: [String].self) }
    _ = try await c.next("call")
    c.drop(4403)
    await #expect(throws: LineError("The computer removed this device.")) { try await lost.value }
    #expect(await l.now.status == .closed)
  }

  @Test func anotherVersionIsSaidInWords() async throws {
    let l = open(FakeComputer(paired: true, hello: 2))
    try await until(l) { $0.status == .closed }
    #expect(await l.now.reason == "This computer runs another version of AgenticPane.")
  }
}
