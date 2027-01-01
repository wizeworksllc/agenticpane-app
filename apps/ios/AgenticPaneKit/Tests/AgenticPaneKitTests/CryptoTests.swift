import CryptoKit
import Foundation
import Testing

@testable import AgenticPaneKit

struct Vectors: Decodable {
  struct Hash: Decodable { let input, blake2s: String }
  struct Pair: Decodable {
    let computer, browser, computerNonce, browserNonce, commit, code, fingerprint: String
  }
  struct Message: Decodable {
    let json: String?
    let parts: [String]
  }
  struct Wire: Decodable {
    let `init`, initE, resp, first, second: String
    let messages: [Message]
  }
  let hashes: [Hash]
  let pairs: [Pair]
  let line: Wire

  static let ours = try! JSONDecoder().decode(
    Vectors.self, from: Data(contentsOf: Bundle.module.url(forResource: "Fixtures/vectors", withExtension: "json")!))
}
func bytes(_ s: String) -> [UInt8] { Hex.bytes(s)! }
func key(_ s: String) throws -> DeviceKey { try DeviceKey(rawRepresentation: bytes(s)) }

@Suite struct CryptoTests {
  @Test func blake2sIsTheSameAsNode() {
    // RFC 7693, appendix B.
    #expect(
      Hex.of(Blake2s.hash(Array("abc".utf8))) == "508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982")
    for h in Vectors.ours.hashes { #expect(Hex.of(Blake2s.hash(bytes(h.input))) == h.blake2s) }
  }

  @Test func theCodeIsTheSameAsOnTheComputer() {
    for p in Vectors.ours.pairs {
      #expect(Hex.of(Pairing.commit(bytes(p.browserNonce))) == p.commit)
      #expect(
        Pairing.code(
          computer: bytes(p.computer), device: bytes(p.browser), computerNonce: bytes(p.computerNonce),
          deviceNonce: bytes(p.browserNonce)) == p.code)
      #expect(Pairing.fingerprint(bytes(p.computer)) == p.fingerprint)
    }
  }

  /// The official vector (cacophony), the same one as in packages/remote/test/noise.test.ts.
  @Test func theOfficialNoiseVector() throws {
    let computer = try key("4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893")
    var i = Initiator(
      key: try key("e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1"),
      computer: computer.publicBytes, prologue: bytes("4a6f686e2047616c74"),
      ephemeral: try key("893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a"))
    #expect(
      Hex.of(try i.first(bytes("4c756477696720766f6e204d69736573")))
        == "ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79440b03ddc7aac5123d06a1b23b71670e32e76c28239a7ca4ac8f784de7e44c1adbfc6e83fef7352a58d9d56157400c0a737b1d171ce368229c7b752ac25b8faf4eca690f6d896f543be02c996ab2b86b76"
    )
    var s = try i.second(
      bytes(
        "95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843d9b5a8927f0ac9655ef76833bc7e5561f42e691ac8404efd6fbd6308b6a27c"
      ))
    #expect(Hex.of(s.payload) == "4d757272617920526f746862617264")
    #expect(Hex.of(s.hash) == "48f3cb8bc9319da4ba1e9933991b1c4ed4034f1f126a76d3a1fbcfd7f94248d4")
    #expect(Hex.of(try s.send.encrypt(bytes("462e20412e20486179656b"))) == "2c256ed08fcd08c2980f954ee4beaccb61c9581340f5dd2fd1cf3b")
    #expect(Hex.of(try s.receive.decrypt(bytes("d6033f70eee20945c7c9dba304e397ee3b284ff5e00fd9efb095d3"))) == "4361726c204d656e676572")
    #expect(Hex.of(try s.send.encrypt(bytes("4a65616e2d426170746973746520536179"))) == "a9c068ca5d8babf72560652d8e851adbfac35c8a66e810d560863173e96adf4cfe")
    #expect(Hex.of(try s.receive.decrypt(bytes("2a09d8f459e5927e40fdd2eddc99bdafb04e13a26f145cb5cfe9e6ba34c94331ebc17d5156"))) == "457567656e2042f6686d20766f6e2042617765726b")
  }

  @Test func readsWhatTheComputerReallySends() throws {
    let w = Vectors.ours.line
    var i = Initiator(key: try key(w.`init`), computer: bytes(w.resp), ephemeral: try key(w.initE))
    #expect(Hex.of(try i.first()) == w.first)
    let s = try i.second(bytes(w.second))
    #expect(try JSONDecoder().decode(Hello.self, from: Data(s.payload)).computer == "Mini é 1")
    var line = SealedLine(s)
    for m in w.messages {
      var whole: Data?
      for p in m.parts { whole = try line.open([UInt8](Data(base64Encoded: p)!)) }
      let got = try #require(whole)
      if let json = m.json { #expect(String(data: got, encoding: .utf8) == json) } else {
        #expect(m.parts.count == 3 && got.count > 140_000)
      }
    }
  }

  @Test func aBadKeyOrAChangedMessageStopsTheLine() throws {
    let w = Vectors.ours.line
    #expect(throws: (any Error).self) { try Noise.dh(DeviceKey(), [UInt8](repeating: 0, count: 32)) }
    var bad = bytes(w.second)
    bad[40] ^= 1
    var i = Initiator(key: try key(w.`init`), computer: bytes(w.resp), ephemeral: try key(w.initE))
    _ = try i.first()
    #expect(throws: (any Error).self) { try i.second(bad) }
    var ok = Initiator(key: try key(w.`init`), computer: bytes(w.resp), ephemeral: try key(w.initE))
    _ = try ok.first()
    var line = SealedLine(try ok.second(bytes(w.second)))
    let parts = w.messages[1].parts.map { [UInt8](Data(base64Encoded: $0)!) }
    // The first message was lost, so the numbers do not match. After that, nothing is read any more.
    #expect(throws: (any Error).self) { try line.open(parts[0]) }
    #expect(throws: (any Error).self) { try line.open([UInt8](Data(base64Encoded: w.messages[0].parts[0])!)) }
  }
}
