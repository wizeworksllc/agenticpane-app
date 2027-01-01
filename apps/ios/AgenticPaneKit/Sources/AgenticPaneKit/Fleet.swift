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
  private func ended() {
    stop()
    links = []
    loaded = false
    account.forgetSession()
    signedIn = false
  }

  /// The app is on the screen: hold the lines, and read the list now and then.
  public func start() {
    guard signedIn, polling == nil else { return }
    polling = Task { [weak self] in
      while !Task.isCancelled {
        await self?.refresh()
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
        return Link(c, account: account, vault: vault, signedOut: { [weak self] in self?.ended() })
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
