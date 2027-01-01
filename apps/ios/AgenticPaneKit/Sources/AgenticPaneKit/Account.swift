/// The account on app.agenticpane.com: sign in, sign out, the list of computers, and the socket to one of them.
import Foundation

public struct Computer: Decodable, Identifiable, Equatable, Sendable {
  public let id, name, publicKey: String
  public let online: Bool
}
public struct AccountError: LocalizedError, Equatable {
  public let status: Int
  public let message: String
  public var errorDescription: String? { message }
}

public final class Account: Sendable {
  public static let server = URL(string: "https://app.agenticpane.com")!
  public let server: URL
  private let vault: Vault
  private let http: URLSession
  private let origin: String
  private let agent: String

  public init(server: URL = Account.server, vault: Vault, agent: String) {
    self.server = server
    self.vault = vault
    self.agent = agent
    origin = server.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    // No cookies, no cache and no passwords on disk: the session is in the Keychain.
    let c = URLSessionConfiguration.ephemeral
    c.httpCookieStorage = nil
    c.httpShouldSetCookies = false
    c.urlCache = nil
    c.timeoutIntervalForRequest = 20
    http = URLSession(configuration: c, delegate: NoRedirects(), delegateQueue: nil)
  }

  public var signedIn: Bool { (try? vault.read("session")) != nil }
  private func cookie() -> String? { (try? vault.read("session")).flatMap { String(data: $0, encoding: .utf8) } }

  private func request(_ path: String) -> URLRequest {
    var r = URLRequest(url: URL(string: origin + path)!)
    r.setValue(origin, forHTTPHeaderField: "Origin")
    r.setValue(agent, forHTTPHeaderField: "User-Agent")
    if let c = cookie() { r.setValue(c, forHTTPHeaderField: "Cookie") }
    return r
  }

  @discardableResult
  private func api(_ path: String, _ body: JSON? = nil, method: String? = nil) async throws -> Data {
    var r = request(path)
    if let body {
      r.httpMethod = "POST"
      r.setValue("application/json", forHTTPHeaderField: "Content-Type")
      r.httpBody = try JSONEncoder().encode(body)
    }
    if let method { r.httpMethod = method }
    let (data, res) = try await http.data(for: r)
    guard let res = res as? HTTPURLResponse else { throw LineError("The server did not answer.") }
    guard (200..<300).contains(res.statusCode) else {
      struct Said: Decodable { let message, error: String? }
      let said = try? JSONDecoder().decode(Said.self, from: data)
      throw AccountError(
        status: res.statusCode, message: said?.message ?? said?.error ?? "The server said \(res.statusCode).")
    }
    try keepSession(res)
    return data
  }

  /// The server makes the session longer now and then, so each answer can bring a new one.
  private func keepSession(_ res: HTTPURLResponse) throws {
    let fields = res.allHeaderFields as? [String: String] ?? [:]
    for c in HTTPCookie.cookies(withResponseHeaderFields: fields, for: server)
    where c.name.hasSuffix("agenticpane.session_token") {
      let gone = c.value.isEmpty || (c.expiresDate.map { $0 <= Date() } ?? false)
      try vault.write("session", gone ? nil : Data("\(c.name)=\(c.value)".utf8))
    }
  }

  public func signIn(email: String, password: String) async throws {
    try await api("/api/auth/sign-in/email", .object(["email": .string(email), "password": .string(password)]))
    guard signedIn else { throw LineError("The server gave no session. Try again.") }
  }
  /// Signed out here also when the server cannot be reached.
  public func signOut() async {
    _ = try? await api("/api/auth/sign-out", .object([:]))
    forgetSession()
  }
  /// Deletes the account and all that the server keeps for it.
  public func delete(password: String) async throws {
    do { try await api("/api/auth/delete-user", .object(["password": .string(password)])) } catch let e as AccountError
      where e.message.localizedCaseInsensitiveContains("invalid password")
    {
      throw AccountError(status: e.status, message: "This password is not right.")
    }
  }
  public func forgetSession() { try? vault.write("session", nil) }

  public func computers() async throws -> [Computer] {
    try JSONDecoder().decode([Computer].self, from: await api("/api/computers"))
  }

  /// Takes a computer out of the account, and signs it out.
  public func remove(_ id: String) async throws { try await api("/api/computers/\(safe(id))", method: "DELETE") }

  /// Where our server alerts this device. Only the computers that the person checked get the address.
  func alertAddress(token: String, sandbox: Bool) async throws -> String {
    struct Joined: Decodable { let address: String }
    let d: Data
    do { d = try await api("/api/push", .object(["token": .string(token), "sandbox": .bool(sandbox)])) } catch
      let e as AccountError where e.status == 404
    {
      // A server from before notifications.
      throw AccountError(status: 404, message: "Notifications are not ready on the server yet.")
    }
    return try JSONDecoder().decode(Joined.self, from: d).address
  }
  func stopAlerts() async throws { try await api("/api/push", method: "DELETE") }

  private func safe(_ id: String) -> String { id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }

  func socket(to id: String) -> LineSocket {
    var r = request("/relay/browser/\(safe(id))")
    var u = URLComponents(url: r.url!, resolvingAgainstBaseURL: false)!
    u.scheme = server.scheme == "https" ? "wss" : "ws"
    r.url = u.url
    return WebSocket(r)
  }
}

/// Our server never sends us to another place, and our session must not go there.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest
  ) async -> URLRequest? { nil }
}

final class WebSocket: NSObject, LineSocket, URLSessionWebSocketDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private var ended: SocketClosed?
  private var task: URLSessionWebSocketTask!
  private var session: URLSession!

  init(_ r: URLRequest) {
    super.init()
    let c = URLSessionConfiguration.ephemeral
    c.httpCookieStorage = nil
    c.httpShouldSetCookies = false
    session = URLSession(configuration: c, delegate: self, delegateQueue: nil)
    task = session.webSocketTask(with: r)
    task.maximumMessageSize = 70_000
    task.resume()
  }
  func send(_ data: [UInt8]) { task.send(.data(Data(data))) { _ in } }
  func receive() async throws -> [UInt8] {
    do {
      guard case .data(let d) = try await task.receive() else {
        close(1003, "binary only")
        throw SocketClosed(code: 1003, reason: "binary only")
      }
      return [UInt8](d)
    } catch {
      throw why()
    }
  }
  private func why() -> SocketClosed {
    if let e = lock.withLock({ ended }) { return e }
    let code = task.closeCode.rawValue
    if code > 0 { return SocketClosed(code: code, reason: "") }
    // Refused before it opened: 401 is a session that ended, 404 a computer that left the account.
    let status = (task.response as? HTTPURLResponse)?.statusCode
    return SocketClosed(code: status == 401 ? 4401 : 1006, reason: "")
  }
  func close(_ code: Int, _ reason: String) {
    task.cancel(with: URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure, reason: Data(reason.utf8))
    session.finishTasksAndInvalidate()
  }
  func urlSession(
    _ s: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith code: URLSessionWebSocketTask.CloseCode,
    reason: Data?
  ) {
    lock.withLock { ended = SocketClosed(code: code.rawValue, reason: "") }
    session.finishTasksAndInvalidate()
  }
  func urlSession(
    _ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest
  ) async -> URLRequest? { nil }
}
