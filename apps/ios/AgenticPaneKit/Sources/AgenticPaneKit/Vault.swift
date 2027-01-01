/// The secrets of this device: its key, its session, and the keys of the computers that the person said are theirs.
import CryptoKit
import Foundation
import Security

public protocol Vault: Sendable {
  func read(_ name: String) throws -> Data?
  func write(_ name: String, _ value: Data?) throws
}

/// In the Keychain, on this device only: not in a backup that another device can use, and not in iCloud.
public struct Keychain: Vault {
  private let service: String
  public init(service: String = "com.agenticpane.app") { self.service = service }
  private func query(_ name: String) -> [CFString: Any] {
    [
      kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: name,
      kSecUseDataProtectionKeychain: true,
    ]
  }
  public func read(_ name: String) throws -> Data? {
    var q = query(name)
    q[kSecReturnData] = true
    var out: CFTypeRef?
    let s = SecItemCopyMatching(q as CFDictionary, &out)
    if s == errSecItemNotFound { return nil }
    guard s == errSecSuccess else { throw LineError("The Keychain could not be read (\(s)).") }
    return out as? Data
  }
  public func write(_ name: String, _ value: Data?) throws {
    guard let value else {
      let s = SecItemDelete(query(name) as CFDictionary)
      guard s == errSecSuccess || s == errSecItemNotFound else { throw LineError("The Keychain said \(s).") }
      return
    }
    // After the first unlock, so that a notification can be answered while the screen is locked.
    let set: [CFString: Any] = [
      kSecValueData: value, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var s = SecItemUpdate(query(name) as CFDictionary, set as CFDictionary)
    if s == errSecItemNotFound { s = SecItemAdd(query(name).merging(set) { $1 } as CFDictionary, nil) }
    guard s == errSecSuccess else { throw LineError("The Keychain could not keep this (\(s)).") }
  }
}

extension Vault {
  /// iOS keeps the Keychain when the person deletes the app. A new install must start as a new device.
  public func wipe() { for n in ["session", "device-key", "known-computers"] { try? write(n, nil) } }
  /// The key of this device. Made once. An error is not "no key": a new key would need approval everywhere.
  func deviceKey() throws -> DeviceKey {
    if let d = try read("device-key") { return try DeviceKey(rawRepresentation: d) }
    let k = DeviceKey()
    try write("device-key", k.rawRepresentation)
    return k
  }
  /// The keys of the computers that the person checked. The account cannot change these.
  func knownComputers() -> [String: String] {
    guard let d = try? read("known-computers") else { return [:] }
    return (try? JSONDecoder().decode([String: String].self, from: d)) ?? [:]
  }
  func trust(_ c: Computer) throws {
    var all = knownComputers()
    all[c.id] = c.publicKey
    try write("known-computers", JSONEncoder().encode(all))
  }
}
