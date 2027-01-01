/// The six digits that the computer and this device both show. The same as packages/remote/src/pair.ts: this device
/// first promises its random number (only a hash), so a server in the middle cannot try keys until the digits match.
import Foundation

enum Pairing {
  static let nonceBytes = 32

  static func newNonce() -> [UInt8] {
    var g = SystemRandomNumberGenerator()
    return (0..<nonceBytes).map { _ in UInt8.random(in: .min ... .max, using: &g) }
  }
  static func commit(_ nonce: [UInt8]) -> [UInt8] {
    Blake2s.hash(Array("AgenticPane pair v1 commit".utf8) + nonce)
  }
  /// As "482 913".
  static func code(computer: [UInt8], device: [UInt8], computerNonce: [UInt8], deviceNonce: [UInt8]) -> String {
    let h = Blake2s.hash(Array("AgenticPane pair v1 code".utf8) + computer + device + computerNonce + deviceNonce)
    let n = h[..<8].reduce(UInt64(0)) { $0 << 8 | UInt64($1) } % 1_000_000
    let s = String(n)
    let six = String(repeating: "0", count: 6 - s.count) + s
    return "\(six.prefix(3)) \(six.suffix(3))"
  }
  /// A short name for a public key.
  static func fingerprint(_ key: [UInt8]) -> String {
    let h = Hex.of(Array(Blake2s.hash(Array("AgenticPane key name v1".utf8) + key)[..<6]))
    return stride(from: 0, to: 12, by: 4).map { i in String(h.dropFirst(i).prefix(4)) }.joined(separator: "-")
  }
}
