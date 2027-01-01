/// The Noise IK handshake (Noise_IK_25519_ChaChaPoly_BLAKE2s), the same as packages/remote/src/noise.ts.
/// This device starts: it knows the public key of the computer. The other side is here only for the tests.
import CryptoKit
import Foundation

public typealias DeviceKey = Curve25519.KeyAgreement.PrivateKey

public struct LineError: LocalizedError, Equatable {
  public let message: String
  public init(_ message: String) { self.message = message }
  public var errorDescription: String? { message }
}

enum Noise {
  static let name = "Noise_IK_25519_ChaChaPoly_BLAKE2s"
  static let maxMessage = 65535
  static let tag = 16
  static let maxPlain = maxMessage - tag
  static let keyBytes = 32

  static func dh(_ mine: DeviceKey, _ theirs: [UInt8]) throws -> [UInt8] {
    let pub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: theirs)
    let shared = try mine.sharedSecretFromKeyAgreement(with: pub).withUnsafeBytes { [UInt8]($0) }
    // A bad public key gives only zeros. Then the secret is no secret.
    guard shared.contains(where: { $0 != 0 }) else { throw LineError("This key is not right.") }
    return shared
  }
}

extension DeviceKey {
  var publicBytes: [UInt8] { [UInt8](publicKey.rawRepresentation) }
}

/// One direction of an encrypted line. The counter must never repeat, so a lost message ends the line.
struct CipherState {
  private var key: SymmetricKey?
  private var n: UInt64 = 0

  init(_ key: [UInt8]? = nil) { self.key = key.map { SymmetricKey(data: $0) } }

  private mutating func nonce() throws -> ChaChaPoly.Nonce {
    guard n < UInt64.max else { throw LineError("This line used all its numbers. Connect again.") }
    let bytes = [UInt8](repeating: 0, count: 4) + withUnsafeBytes(of: n.littleEndian) { [UInt8]($0) }
    n += 1
    return try ChaChaPoly.Nonce(data: bytes)
  }

  mutating func encrypt(_ plain: [UInt8], with ad: [UInt8] = []) throws -> [UInt8] {
    guard let key else { return plain }
    let box = try ChaChaPoly.seal(plain, using: key, nonce: nonce(), authenticating: ad)
    return [UInt8](box.ciphertext + box.tag)
  }

  mutating func decrypt(_ data: [UInt8], with ad: [UInt8] = []) throws -> [UInt8] {
    guard let key else { return data }
    guard data.count >= Noise.tag else { throw LineError("This message is too short.") }
    let cut = data.count - Noise.tag
    let box = try ChaChaPoly.SealedBox(nonce: nonce(), ciphertext: data[..<cut], tag: data[cut...])
    return [UInt8](try ChaChaPoly.open(box, using: key, authenticating: ad))
  }
}

private struct Symmetric {
  private(set) var h: [UInt8]
  private var ck: [UInt8]
  private var cipher = CipherState()

  init(prologue: [UInt8]) {
    let name = Array(Noise.name.utf8)
    h = name.count <= 32 ? name + [UInt8](repeating: 0, count: 32 - name.count) : Blake2s.hash(name)
    ck = h
    mixHash(prologue)
  }
  private static func hkdf(_ ck: [UInt8], _ ikm: [UInt8]) -> ([UInt8], [UInt8]) {
    let temp = Blake2s.hmac(key: ck, ikm)
    let one = Blake2s.hmac(key: temp, [1])
    return (one, Blake2s.hmac(key: temp, one + [2]))
  }
  mutating func mixHash(_ data: [UInt8]) { h = Blake2s.hash(h + data) }
  mutating func mixKey(_ ikm: [UInt8]) {
    let (next, k) = Self.hkdf(ck, ikm)
    ck = next
    cipher = CipherState(k)
  }
  mutating func encrypt(_ plain: [UInt8]) throws -> [UInt8] {
    let out = try cipher.encrypt(plain, with: h)
    mixHash(out)
    return out
  }
  mutating func decrypt(_ data: [UInt8]) throws -> [UInt8] {
    let out = try cipher.decrypt(data, with: h)
    mixHash(data)
    return out
  }
  func split() -> (CipherState, CipherState) {
    let (a, b) = Self.hkdf(ck, [])
    return (CipherState(a), CipherState(b))
  }
}

struct Shaken {
  var send: CipherState
  var receive: CipherState
  let hash: [UInt8]
  let payload: [UInt8]
}

struct Initiator {
  private var ss: Symmetric
  private let s: DeviceKey
  private let e: DeviceKey
  private let rs: [UInt8]

  init(key: DeviceKey, computer: [UInt8], prologue: [UInt8] = [], ephemeral: DeviceKey = DeviceKey()) {
    s = key
    e = ephemeral
    rs = computer
    ss = Symmetric(prologue: prologue)
    ss.mixHash(computer)
  }
  /// -> e, es, s, ss
  mutating func first(_ payload: [UInt8] = []) throws -> [UInt8] {
    ss.mixHash(e.publicBytes)
    ss.mixKey(try Noise.dh(e, rs))
    let mine = try ss.encrypt(s.publicBytes)
    ss.mixKey(try Noise.dh(s, rs))
    return e.publicBytes + mine + (try ss.encrypt(payload))
  }
  /// <- e, ee, se
  mutating func second(_ message: [UInt8]) throws -> Shaken {
    guard message.count >= Noise.keyBytes + Noise.tag, message.count <= Noise.maxMessage else {
      throw LineError("This answer is not right.")
    }
    let re = Array(message[..<Noise.keyBytes])
    ss.mixHash(re)
    ss.mixKey(try Noise.dh(e, re))
    ss.mixKey(try Noise.dh(s, re))
    let payload = try ss.decrypt(Array(message[Noise.keyBytes...]))
    let (send, receive) = ss.split()
    return Shaken(send: send, receive: receive, hash: ss.h, payload: payload)
  }
}

enum Hex {
  static func of(_ b: [UInt8]) -> String { b.map { String(format: "%02x", $0) }.joined() }
  static func bytes(_ s: String) -> [UInt8]? {
    let c = Array(s.utf8)
    guard c.count % 2 == 0 else { return nil }
    func value(_ x: UInt8) -> UInt8? {
      switch x {
      case 48...57: x - 48
      case 97...102: x - 87
      case 65...70: x - 55
      default: nil
      }
    }
    var out: [UInt8] = []
    for i in stride(from: 0, to: c.count, by: 2) {
      guard let a = value(c[i]), let b = value(c[i + 1]) else { return nil }
      out.append(a << 4 | b)
    }
    return out
  }
}
