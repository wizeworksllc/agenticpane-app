/// The live terminal of an agent. It is the page Web/term.html, made by make-term.mjs: the same code as on the web, so
/// both draw the same. The page has no network. What it asks goes through the line that the app holds.
import AgenticPaneKit
import SwiftUI
import WebKit

@MainActor final class KeySender {
  var send: ((String) -> Void)?
  var hide: (() -> Void)?
}

struct TerminalView: UIViewRepresentable {
  struct Now: Equatable, Encodable { var type, running, up: Bool }
  let link: AgenticPaneKit.Link
  let agent: String
  let shell: Bool
  let now: Now
  let keys: KeySender

  func makeCoordinator() -> Page { Page(link: link, agent: agent, shell: shell) }

  func makeUIView(context: Context) -> WKWebView {
    let page = context.coordinator
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.userContentController.addScriptMessageHandler(page, contentWorld: .page, name: "line")
    let v = TermWebView(frame: .zero, configuration: c)
    v.navigationDelegate = page
    v.uiDelegate = page
    v.isOpaque = false
    v.backgroundColor = UIColor(Color(hex: 0x101214))
    v.scrollView.isScrollEnabled = false
    v.scrollView.contentInsetAdjustmentBehavior = .never
    v.allowsLinkPreview = false
    page.start(v)
    keys.send = { [weak page] in page?.key($0) }
    keys.hide = { [weak v] in v?.endEditing(true) }
    return v
  }
  func updateUIView(_ v: WKWebView, context: Context) { context.coordinator.set(now) }
  static func dismantleUIView(_ v: WKWebView, coordinator: Page) { coordinator.close() }

  /// Without the bar of iOS over the keyboard (arrows and Done, for web forms).
  private final class TermWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
  }

  @MainActor final class Page: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    private let link: AgenticPaneKit.Link
    private let agent: String
    private let shell: Bool
    private weak var view: WKWebView?
    private var now = Now(type: false, running: false, up: false)
    private var loaded = false
    private var watching: UUID?
    private var first: WKNavigation?

    init(link: AgenticPaneKit.Link, agent: String, shell: Bool) {
      self.link = link
      self.agent = agent
      self.shell = shell
    }

    func start(_ v: WKWebView) {
      view = v
      loaded = false
      guard let url = Bundle.main.url(forResource: "term", withExtension: "html"),
        let html = try? String(contentsOf: url, encoding: .utf8)
      else { return }
      first = v.loadHTMLString(html, baseURL: nil)
      if watching == nil { watching = link.watchTerminal(agent) { [weak self] in self?.run("ap.event(\($0))") } }
    }
    func set(_ n: Now) {
      guard n != now else { return }
      now = n
      tellNow()
    }
    private func tellNow() { run("ap.set(\(json(now)))") }
    func key(_ data: String) { run("ap.key(\(json(data)))") }
    private func json(_ v: some Encodable) -> String {
      (try? JSONEncoder().encode(v)).map { String(decoding: $0, as: UTF8.self) } ?? "null"
    }
    private func run(_ js: String) {
      guard loaded else { return }
      view?.evaluateJavaScript(js + ";0", completionHandler: nil)
    }

    func close() {
      if let watching { link.unwatchTerminal(watching) }
      watching = nil
      loaded = false
      view?.configuration.userContentController.removeAllScriptMessageHandlers()
      let (link, agent, may) = (link, agent, now.type)
      Task {
        // The computer gets its own size back.
        if may { try? await link.tell("term.release", ["id": .string(agent)]) }
        try? await link.tell("term.detach", ["id": .string(agent)])
      }
    }

    /// The page may use only its own terminal, whatever it asks.
    func userContentController(
      _ c: WKUserContentController, didReceive m: WKScriptMessage
    ) async -> (Any?, String?) {
      guard m.frameInfo.isMainFrame, let body = m.body as? [String: Any], let op = body["op"] as? String,
        let a = body["args"] as? [String: Any]
      else { return (nil, "Not understood.") }
      var args: [String: JSON] = ["id": .string(agent)]
      switch op {
      case "term.attach", "term.detach", "term.release": break
      case "term.write", "term.scroll":
        guard let d = a["data"] as? String else { return (nil, "Not understood.") }
        args["data"] = .string(d)
      case "term.resize":
        guard let cols = a["cols"] as? Int, let rows = a["rows"] as? Int else { return (nil, "Not understood.") }
        (args["cols"], args["rows"]) = (.int(cols), .int(rows))
      default: return (nil, "Not allowed.")
      }
      do {
        try await link.tell(op, args)
        return (NSNull(), nil)
      } catch { return (nil, error.localizedDescription) }
    }

    func webView(_ v: WKWebView, didFinish n: WKNavigation!) {
      guard n == first else { return }
      loaded = true
      run("ap.open(\(json(agent)), \(shell))")
      tellNow()
    }
    func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy {
      // Only our own page. A link opens in the browser of the person, below.
      a.targetFrame?.isMainFrame == true && a.request.url?.absoluteString == "about:blank" ? .allow : .cancel
    }
    func webView(
      _ v: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
      if let url = a.request.url, ["http", "https"].contains(url.scheme?.lowercased()) { UIApplication.shared.open(url) }
      return nil
    }
    /// iOS can end the page to save memory.
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) { start(v) }
  }
}
