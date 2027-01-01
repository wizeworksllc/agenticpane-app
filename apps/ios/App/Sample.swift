#if DEBUG
  /// 120 made-up agents on 7 computers, to look at a full screen. Start the app with AP_SAMPLE=1.
  import AgenticPaneKit
  import Foundation

  enum Sample {
    private static func rights(answer: Bool) -> String {
      #"{"see":true,"answer":\#(answer),"type":false,"start":false,"stop":false,"manage":false}"#
    }
    static func machines() -> [Machine] {
      let projects = ["profiler", "agenticpane", "checkout", "wize-infrastructure", "nouniq", "itsademo", "docs site"]
      let looks = [
        0: ["color": "#1864ab", "pattern": 3, "kind": "icon", "text": "WL", "icon": "lens", "image": NSNull()] as [String: Any],
        2: ["color": "#5a7410", "pattern": 4, "kind": "icon", "text": "CH", "icon": "cart", "image": NSNull()],
      ]
      let tasks = ["Fix invoice dates", "Add ws package", "Write the release notes", "Find the slow query", "Move to Node 24"]
      let kinds = ["mini", "mini", "mini", "desktop", "laptop", "mini", "laptop"]
      let now = Date().timeIntervalSince1970 * 1000
      return kinds.enumerated().map { m, kind in
        let agents: [[String: Any]] = (0..<(m == 5 ? 0 : 20)).map { n in
          let x = (n * 7 + m * 3) % 20
          let status = x < 2 ? "needs" : x < 10 ? "working" : x < 11 ? "failed" : x < 12 ? "stopped" : "done"
          var a: [String: Any] = [
            "id": "\(n)", "workspaceId": "\((n + m) % 7)", "cli": ["claude", "codex", "claude", "copilot"][(n + m) % 4],
            "title": tasks[(n + m * 2) % 5], "status": status, "createdAt": Double(n),
            "turnAt": now - Double(n * n * 90_000), "helpers": [3, NSNull(), 0, 0][n % 4] as Any,
          ]
          if status == "working" { a["activity"] = ["Runs pnpm test", "Reads src/app.ts and 12 more files", "Writes the plan"][n % 3] }
          if status == "needs" {
            a["question"] = [
              "id": "q", "title": n % 2 == 0 ? "Run this command?" : "Which date should an invoice show?",
              "detail": n % 2 == 0 ? "pnpm add ws && pnpm install --frozen-lockfile=false" : "", "answerable": n % 2 == 0,
            ]
          }
          return a
        }
        let state: [String: Any] = [
          "agents": agents, "machines": [["kind": kind]],
          "workspaces": projects.enumerated().map { i, p in
            ["id": "\(i)", "name": p, "path": "/code/\(p)", "look": looks[i] ?? NSNull()] as [String: Any]
          },
        ]
        let data = try! JSONSerialization.data(withJSONObject: state)
        return Machine(
          id: "\(m)", name: kind == "mini" ? "mini-\(m + 1).local" : kind == "desktop" ? "DESKTOP-7" : "MacBook-\(m)",
          status: m == 6 ? .offline : .ready,
          rights: try! JSONDecoder().decode(Rights.self, from: Data(rights(answer: m != 2).utf8)),
          state: try! JSONDecoder().decode(ComputerState.self, from: data),
          words: Dictionary(uniqueKeysWithValues: (0..<20).map { ("\($0)", "The tests pass. I changed 3 files and wrote down what is left.") }))
      }
    }
  }
#endif
