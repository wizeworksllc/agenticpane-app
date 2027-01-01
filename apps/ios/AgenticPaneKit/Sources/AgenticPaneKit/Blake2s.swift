/// BLAKE2s with 32 bytes of output and no key (RFC 7693). CryptoKit does not have it, and the Noise handshake of
/// AgenticPane needs it. The tests compare it with Node's own BLAKE2s. All other crypto here is CryptoKit.
enum Blake2s {
  static let blockBytes = 64
  private static let iv: [UInt32] = [
    0x6a09_e667, 0xbb67_ae85, 0x3c6e_f372, 0xa54f_f53a, 0x510e_527f, 0x9b05_688c, 0x1f83_d9ab, 0x5be0_cd19,
  ]
  private static let sigma: [[Int]] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  ]

  static func hash(_ data: [UInt8]) -> [UInt8] {
    var h = iv
    h[0] ^= 0x0101_0020
    var at = 0
    // The last block is special, also when it is full or when there is no data at all.
    while data.count - at > blockBytes {
      compress(&h, data, at, blockBytes, last: false)
      at += blockBytes
    }
    compress(&h, data, at, data.count - at, last: true)
    return h.flatMap { w in (0..<4).map { UInt8(truncatingIfNeeded: w >> ($0 * 8)) } }
  }

  static func hmac(key: [UInt8], _ data: [UInt8]) -> [UInt8] {
    var k = key.count > blockBytes ? hash(key) : key
    k += [UInt8](repeating: 0, count: blockBytes - k.count)
    return hash(k.map { $0 ^ 0x5c } + hash(k.map { $0 ^ 0x36 } + data))
  }

  private static func compress(_ h: inout [UInt32], _ data: [UInt8], _ at: Int, _ count: Int, last: Bool) {
    var m = [UInt32](repeating: 0, count: 16)
    for i in 0..<count { m[i / 4] |= UInt32(data[at + i]) << (UInt32(i % 4) * 8) }
    let total = UInt64(at + count)
    var v = h + iv
    v[12] ^= UInt32(truncatingIfNeeded: total)
    v[13] ^= UInt32(truncatingIfNeeded: total >> 32)
    if last { v[14] = ~v[14] }
    func turn(_ x: UInt32, _ n: UInt32) -> UInt32 { (x >> n) | (x << (32 - n)) }
    func mix(_ a: Int, _ b: Int, _ c: Int, _ d: Int, _ x: UInt32, _ y: UInt32) {
      v[a] = v[a] &+ v[b] &+ x
      v[d] = turn(v[d] ^ v[a], 16)
      v[c] = v[c] &+ v[d]
      v[b] = turn(v[b] ^ v[c], 12)
      v[a] = v[a] &+ v[b] &+ y
      v[d] = turn(v[d] ^ v[a], 8)
      v[c] = v[c] &+ v[d]
      v[b] = turn(v[b] ^ v[c], 7)
    }
    for s in sigma {
      mix(0, 4, 8, 12, m[s[0]], m[s[1]])
      mix(1, 5, 9, 13, m[s[2]], m[s[3]])
      mix(2, 6, 10, 14, m[s[4]], m[s[5]])
      mix(3, 7, 11, 15, m[s[6]], m[s[7]])
      mix(0, 5, 10, 15, m[s[8]], m[s[9]])
      mix(1, 6, 11, 12, m[s[10]], m[s[11]])
      mix(2, 7, 8, 13, m[s[12]], m[s[13]])
      mix(3, 4, 9, 14, m[s[14]], m[s[15]])
    }
    for i in 0..<8 { h[i] ^= v[i] ^ v[i + 8] }
  }
}
