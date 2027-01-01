#if DEBUG
  /// Made-up computers, projects and agents for the pictures in the App Store. AP_SAMPLE=store shows them, and
  /// AP_SCENE opens one screen. See store/shoot.mjs.
  import AgenticPaneKit
  import SwiftUI
  import WebKit

  enum StoreSample {
    static let env = ProcessInfo.processInfo.environment
    static var on: Bool { env["AP_SAMPLE"] == "store" }
    static var scene: String { on ? env["AP_SCENE"] ?? "fleet" : "" }
    /// The agent that the picture of a terminal shows.
    static let open = "web-orders"

    private typealias Made = (
      id: String, project: String, cli: String, title: String, status: String, words: String, minutes: Double, helpers: Int?
    )
    private static let computers: [(id: String, name: String, kind: String, agents: [Made])] = [
      (
        "studio", "Studio", "mini",
        [
          (open, "shop", "claude", "Live orders", "needs", "", 2, 0),
          ("menu", "recipes", "codex", "Import recipes", "working", "Writes src/import/parse.ts", 6, 2),
          ("tax", "billing", "claude", "Tax rounding", "working", "Runs pnpm test", 11, 3),
          ("cache", "shop", "codex", "Faster pages", "done", "Pages now load in 0.4 seconds. All 212 tests pass.", 24, 0),
          ("search", "recipes", "claude", "Better search", "working", "Writes test/search.test.ts", 9, 1),
          ("email", "shop", "codex", "Order emails", "done", "The emails look right on phones now.", 41, 0),
        ]
      ),
      (
        "office", "Office", "mini",
        [
          ("trail", "trails", "codex", "Offline maps", "needs", "", 1, 0),
          ("dark", "trails", "claude", "Dark mode", "working", "Reads MapView.swift and 4 more files", 4, 1),
          ("docs", "docs", "copilot", "Setup guide", "done", "The guide is ready, with a page for each system.", 38, nil),
          ("gpx", "trails", "claude", "GPX export", "working", "Runs swift test", 3, 2),
          ("api", "docs", "codex", "API examples", "working", "Checks 31 code samples", 13, 0),
          ("photos", "trails", "codex", "Photo upload", "done", "Photos upload in the background now.", 46, 0),
        ]
      ),
      (
        "desk", "Desktop", "desktop",
        [
          ("slow", "billing", "codex", "Slow query", "working", "Runs EXPLAIN on invoices", 8, 0),
          ("a11y", "shop", "claude", "Screen reader", "working", "Checks 18 screens", 15, 4),
          ("date", "recipes", "claude", "Footer date", "done", "Done. It was the time zone of the server.", 52, 0),
          ("pdf", "billing", "claude", "PDF invoices", "working", "Compares 12 pages", 7, 2),
          ("cart", "shop", "codex", "Save the cart", "working", "Edits src/cart/store.ts", 5, 0),
          ("units", "recipes", "codex", "Metric units", "done", "You can switch between cups and grams.", 57, 0),
        ]
      ),
    ]
    private static let looks: [(id: String, name: String, color: String, pattern: Int, kind: String, text: String, icon: String)] = [
      ("shop", "web-shop", "#1864ab", 3, "icon", "WS", "cart"), ("billing", "billing", "#5a7410", 4, "letters", "BI", "cart"),
      ("trails", "trail-app", "#a61e4d", 1, "letters", "TR", "cart"), ("recipes", "recipe-box", "#5f3dc4", 2, "letters", "RB", "cart"),
      ("docs", "docs", "#0b7285", 5, "letters", "DO", "cart"),
    ]
    private static let questions = [
      open: ("Run this command?", "pnpm add ws"), "trail": ("Run this command?", "swift test"),
    ]

    /// What was answered in the film. The screens change with it, as in the real app.
    @MainActor @Observable final class Live {
      var answered: Set<String> = []
      var machines: [Machine] { StoreSample.machines(answered) }
    }
    @MainActor static let live = Live()
    private static let now = Date().timeIntervalSince1970 * 1000

    private static func machines(_ answered: Set<String>) -> [Machine] {
      let rights = #"{"see":true,"answer":true,"type":true,"start":true,"stop":true,"manage":true}"#
      return computers.map { c in
        let agents = c.agents.enumerated().map { n, a in
          let went = answered.contains(a.id)
          var x: [String: Any] = [
            "id": a.id, "workspaceId": a.project, "cli": a.cli, "title": a.title, "status": went ? "working" : a.status,
            "createdAt": Double(n), "turnAt": now - a.minutes * 60_000, "helpers": a.helpers ?? NSNull() as Any,
          ]
          if went { x["activity"] = "Runs \(questions[a.id]?.1 ?? "")" }
          if a.status == "working" { x["activity"] = a.words }
          if a.status == "done" { x["turnMs"] = 240_000 }
          if !went, let q = questions[a.id] { x["question"] = ["id": "q", "title": q.0, "detail": q.1, "answerable": true] as [String: Any] }
          return x
        }
        let used = Set(c.agents.map(\.project))
        let state: [String: Any] = [
          "agents": agents, "machines": [["kind": c.kind]],
          "workspaces": looks.filter { used.contains($0.id) }.map { l in
            [
              "id": l.id, "name": l.name, "path": "/code/\(l.name)", "branch": "main",
              "look": ["color": l.color, "pattern": l.pattern, "kind": l.kind, "text": l.text, "icon": l.icon, "image": NSNull()],
            ] as [String: Any]
          },
          "clis": [("claude", "Claude Code"), ("codex", "Codex"), ("copilot", "GitHub Copilot")].map {
            ["id": $0.0, "label": $0.1, "found": true, "signedIn": true] as [String: Any]
          },
        ]
        return Machine(
          id: c.id, name: c.name, status: .ready, rights: try! JSONDecoder().decode(Rights.self, from: Data(rights.utf8)),
          state: try! JSONDecoder().decode(ComputerState.self, from: JSONSerialization.data(withJSONObject: state)),
          words: Dictionary(uniqueKeysWithValues: c.agents.filter { $0.status == "done" }.map { ($0.id, $0.words) }))
      }
    }
  }

  /// The real terminal page, with text that we give it.
  struct SampleTerminal: UIViewRepresentable {
    let answered: Bool
    func makeCoordinator() -> Page { Page() }
    func makeUIView(context: Context) -> WKWebView {
      let c = WKWebViewConfiguration()
      c.userContentController.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "line")
      let v = WKWebView(frame: .zero, configuration: c)
      v.navigationDelegate = context.coordinator
      v.isOpaque = false
      v.backgroundColor = UIColor(Color(hex: 0x101214))
      let url = Bundle.main.url(forResource: "term", withExtension: "html")!
      v.loadHTMLString(try! String(contentsOf: url, encoding: .utf8), baseURL: nil)
      return v
    }
    func updateUIView(_ v: WKWebView, context: Context) {
      guard answered, !context.coordinator.went else { return }
      context.coordinator.went = true
      let g = "\u{1b}[32m", o = "\u{1b}[0m"
      let more = ["", "", "\(g)✓\(o) Added ws 8.18", "\u{1b}[94mRunning pnpm test\(o)", "  \(g)42 passed\(o)"]
      Self.tell(v, ["ev": "term.data", "id": StoreSample.open, "data": more.joined(separator: "\r\n")])
    }
    static func tell(_ v: WKWebView, _ event: [String: Any], first: String = "") {
      let json = String(decoding: try! JSONSerialization.data(withJSONObject: ["ev": event]), as: UTF8.self)
      v.evaluateJavaScript("\(first)ap.event(\(json));0", completionHandler: nil)
    }

    @MainActor final class Page: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
      var went = false
      func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) async -> (Any?, String?) {
        (NSNull(), nil)
      }
      func webView(_ v: WKWebView, didFinish n: WKNavigation!) {
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        let e = "\u{1b}["
        let text = [
          "\(e)90m❯\(e)0m \(e)1mShow new orders without a reload\(e)0m", "",
          "\(e)94mReading src/orders (14 files)\(e)0m", "",
          "The page asks for orders every 30 seconds.", "A live feed is faster, and lighter for", "the server. My plan:", "",
          "  1. Send each new order from the server", "  2. Show it at the top of the list", "  3. Connect again after a break", "",
          "\(e)32m✓\(e)0m Updated \(e)1msrc/orders/feed.ts\(e)0m      \(e)32m+48\(e)0m \(e)31m-6\(e)0m",
          "\(e)32m✓\(e)0m Updated \(e)1msrc/orders/list.tsx\(e)0m     \(e)32m+21\(e)0m \(e)31m-9\(e)0m",
          "\(e)32m✓\(e)0m Added   \(e)1mtest/feed.test.ts\(e)0m      \(e)32m+63\(e)0m", "",
          "\(e)94mRunning pnpm test\(e)0m", "  \(e)32m41 passed\(e)0m, \(e)33m1 waits for a package\(e)0m", "",
          "I need the \(e)1mws\(e)0m package for this.",
        ].joined(separator: "\r\n")
        let event: [String: Any] = [
          "ev": "term.snapshot", "id": StoreSample.open, "cols": pad ? 84 : 44, "rows": pad ? 40 : 24, "data": text,
        ]
        SampleTerminal.tell(v, event, first: "ap.open('\(StoreSample.open)', false);ap.set({type:false,running:true,up:true});")
      }
    }
  }
#endif
