/// Every computer of the account, each with its line. The screens watch this.
import Foundation
import Observation

@MainActor @Observable
public final class Fleet {
  public private(set) var signedIn: Bool
  public private(set) var links: [Link] = []
  /// False until the first list came.
  public private(set) var loaded = false
  public private(set) var error: String?
  public let account: Account
  private let vault: Vault
  private var polling: Task<Void, Never>?
  @ObservationIgnored private var alerts: String?
  /// The list was read since `start`, or could not be read.
  @ObservationIgnored private var tried = false

  public init(account: Account, vault: Vault) {
    self.account = account
    self.vault = vault
    signedIn = account.signedIn
  }

  public func signIn(email: String, password: String) async throws {
    try await account.signIn(email: email, password: password)
    signedIn = true
    start()
  }
  public func signOut() async {
    ended()
    await account.signOut()
  }
  /// Nothing changes here when the server says no.
  public func deleteAccount(password: String) async throws {
    try await account.delete(password: password)
    ended()
  }
  private func ended() {
    stop()
    links = []
    alerts = nil
    loaded = false
    account.forgetSession()
    signedIn = false
  }

  /// The app is on the screen: hold the lines, and read the list now and then.
  public func start() {
    guard signedIn, polling == nil else { return }
    tried = false
    polling = Task { [weak self] in
      while !Task.isCancelled {
        await self?.refresh()
        self?.tried = true
        try? await Task.sleep(for: .seconds(10))
      }
    }
  }
  /// The app left the screen. The system would cut the lines anyway.
  public func stop() {
    polling?.cancel()
    polling = nil
    for l in links { l.stop() }
  }

  /// Waits until every computer said how it is, for the Watch. Not longer than this.
  public func settle(seconds: TimeInterval) async {
    let end = Date().addingTimeInterval(seconds)
    while signedIn, !(tried && links.allSatisfy(\.settled)), Date() < end {
      try? await Task.sleep(for: .milliseconds(50))
    }
  }

  /// This device wants to know when an agent needs the person. `token` comes from Apple.
  public func startAlerts(token: String, sandbox: Bool) async throws {
    guard signedIn else { return }
    alerts = try await account.alertAddress(token: token, sandbox: sandbox)
    for l in links { l.tellAlerts() }
  }
  /// The server forgets the address, so a computer that still has it can do nothing with it.
  public func stopAlerts() async {
    let had = alerts != nil
    alerts = nil
    if had { for l in links { l.tellAlerts() } }
    try? await account.stopAlerts()
  }

  public func refresh() async {
    do {
      let all = try await account.computers()
      guard polling != nil else { return }
      error = nil
      links = all.map { c in
        if let old = links.first(where: { $0.id == c.id }) {
          if old.computer.publicKey == c.publicKey {
            old.update(c)
            return old
          }
          old.stop()
        }
        return Link(c, account: account, vault: vault, alerts: { [weak self] in self?.alerts }, signedOut: { [weak self] in self?.ended() })
      }.also { kept in for l in links where !kept.contains(where: { $0.id == l.id }) { l.stop() } }
      loaded = true
    } catch let e as AccountError where e.status == 401 {
      ended()
    } catch is CancellationError {
    } catch {
      guard polling != nil else { return }
      self.error = error.localizedDescription
    }
  }
}

extension Array {
  fileprivate func also(_ f: ([Element]) -> Void) -> Self {
    f(self)
    return self
  }
}
