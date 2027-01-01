/// JSON messages over an encrypted line, as packages/remote/src/line.ts. A long one is cut into parts.
import Foundation

struct SealedLine {
  static let maxJoined = 32 * 1024 * 1024
  private var out: CipherState
  private var inn: CipherState
  private var joined: [UInt8] = []
  private var broken = false

  init(_ s: Shaken) {
    out = s.send
    inn = s.receive
  }

  mutating func seal(_ body: [UInt8]) throws -> [[UInt8]] {
    guard body.count <= Self.maxJoined else { throw LineError("This message is too big to send.") }
    let step = Noise.maxPlain - 1
    var parts: [[UInt8]] = []
    var at = 0
    repeat {
      let end = min(at + step, body.count)
      parts.append(try out.encrypt([end < body.count ? 1 : 0] + body[at..<end]))
      at = end
    } while at < body.count
    return parts
  }

  /// Gives the whole message when its last part came. After any error the line is broken for good.
  mutating func open(_ data: [UInt8]) throws -> Data? {
    guard !broken else { throw LineError("This line is broken.") }
    do {
      let plain = try inn.decrypt(data)
      guard let flag = plain.first, flag <= 1 else { throw LineError("A part is not right.") }
      guard joined.count + plain.count - 1 <= Self.maxJoined else { throw LineError("This message is too big.") }
      joined += plain.dropFirst()
      if flag == 1 { return nil }
      defer { joined = [] }
      return Data(joined)
    } catch {
      broken = true
      throw error
    }
  }
}
