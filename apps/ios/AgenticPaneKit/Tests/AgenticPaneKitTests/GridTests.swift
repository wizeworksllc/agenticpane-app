import Foundation
import Testing

@testable import AgenticPaneKit

private func agent(_ id: String, _ status: String, cli: String = "claude", at: Int = 1, more: String = "") -> String {
  #"{"id":"\#(id)","workspaceId":"w","cli":"\#(cli)","title":"Agent \#(id)","status":"\#(status)","createdAt":\#(at)\#(more)}"#
}
private func machine(
  _ id: String, _ agents: [String], project: String = "profiler", look: String = "null", status: LinkStatus = .ready,
  answer: Bool = true, words: [String: String] = [:]
) throws -> Machine {
  let json = """
    {"agents":[\(agents.joined(separator: ","))],"machines":[{"id":"m","name":"x","here":true,"kind":"mini"}],
    "workspaces":[{"id":"w","name":"\(project)","path":"/code/\(id)/old-folder","branch":null,"look":\(look)}]}
    """
  return Machine(
    id: id, name: "\(id).local", status: status,
    rights: Rights(see: true, answer: answer, type: false, start: false, stop: false, manage: false),
    state: try JSONDecoder().decode(ComputerState.self, from: Data(json.utf8)), words: words)
}
private func items(_ m: [Machine]) -> [Item] { Grid.items(m, Grid.projects(m)) }

@Suite struct GridTests {
  /// Made by make-looks.mjs with the code of the web app.
  @Test func looksAndWordsAreTheSameAsOnTheWeb() throws {
    struct Look: Decodable { let name: String }
    struct Plain: Decodable { let text, plain: String }
    struct File: Decodable { let looks: [Look]; let plain: [Plain] }
    struct Looks: Decodable { let looks: [ProjectLook] }
    let data = try Data(
      contentsOf: #require(Bundle.module.url(forResource: "looks", withExtension: "json", subdirectory: "Fixtures")))
    let file = try JSONDecoder().decode(File.self, from: data)
    let looks = try JSONDecoder().decode(Looks.self, from: data).looks
    #expect(looks.count > 5)
    for (x, look) in zip(file.looks, looks) { #expect(ProjectLook.of(x.name) == look, "\(x.name)") }
    for x in file.plain { #expect(Grid.plain(x.text) == x.plain) }
  }

  @Test func whatWaitsForYouComesFirst() throws {
    let all = items([
      try machine("one", [agent("a", "done", at: 9), agent("b", "working"), agent("c", "needs"), agent("d", "needs", at: 5)]),
      try machine("two", [agent("e", "needs")], status: .offline), try machine("three", [agent("f", "failed"), agent("g", "new-state")]),
    ])
    #expect(all.map(\.agent.id) == ["d", "c", "f", "b", "a", "g", "e"])
    #expect(all.last?.kind == .off)
    #expect(all.last?.mayAnswer == false)
    #expect(all[0].machineName == "one")
    #expect(all[0].machineKind == .mini)
  }

  @Test func oneProjectOnTwoComputersIsOneProject() throws {
    let look = ##"{"color":"#123456","pattern":2,"kind":"icon","text":"WL","icon":"lens","image":null}"##
    let m = [try machine("one", [agent("a", "done")]), try machine("two", [agent("b", "done")], project: "Profiler", look: look)]
    let p = Grid.projects(m)
    #expect(p.count == 1)
    #expect(p[0].look.color == "#123456")
    #expect(Grid.groups(.project, items(m), m, all: false).map(\.items.count) == [2])
  }

  @Test func groupsAndFilters() throws {
    let m = [
      try machine("one", [agent("a", "needs"), agent("b", "done", cli: "codex", more: #","branch":"fix-dates""#)]),
      try machine("two", []),
    ]
    let all = items(m)
    #expect(Grid.groups(.machine, all, m, all: true).map(\.items.count) == [2, 0])
    #expect(Grid.groups(.machine, all, m, all: false).count == 1)
    #expect(Grid.groups(.kind, all, m, all: false).map(\.name) == ["Needs you", "Done"])
    #expect(Grid.groups(.tool, all, m, all: false).map(\.name) == ["Claude Code", "Codex"])
    var f = Filter()
    #expect(!f.isOn)
    f.words = " FIX-dates "
    #expect(Grid.filter(all, f).map(\.agent.id) == ["b"])
    f.words = "old-folder"
    f.kind = .needs
    #expect(Grid.filter(all, f).map(\.agent.id) == ["a"])
    f.tool = "codex"
    #expect(Grid.filter(all, f).isEmpty)
  }

  @Test func wordsHelpersAndTime() throws {
    let m = [
      try machine(
        "one",
        [
          agent("a", "needs", at: 5, more: #","question":{"id":"q","title":"Run this command?","detail":"ls","answerable":true},"helpers":2"#),
          agent("b", "working", at: 4, more: #","activity":"Runs pnpm test","helpers":0,"turnAt":1000,"turnMs":null"#),
          agent("c", "done", at: 3, more: #","helpers":null,"turnAt":0,"turnMs":60000"#), agent("d", "idle", at: 2),
        ], words: ["c": "All done", "a": "not this"])
    ]
    let all = items(m)
    #expect(all.map(\.words) == ["Run this command?", "Runs pnpm test", "All done", "Ready for work."])
    #expect(all.map(\.helpers.n) == ["2", "0", "–", "–"])
    #expect(all[2].helpers.words != all[3].helpers.words)
    #expect(Grid.since(all[2].agent, Date(timeIntervalSince1970: 240)) == "3m")
    #expect(Grid.since(all[2].agent, Date(timeIntervalSince1970: 86400 * 3)) == "2d")
    #expect(Grid.since(all[3].agent, .now) == "")
  }

  @Test func hundredsOfAgentsAreFast() throws {
    let states = ["needs", "working", "done", "failed"]
    let m = try (0..<8).map { n in try machine("m\(n)", (0..<50).map { agent("\($0)", states[$0 % 4], at: $0) }) }
    let t = ContinuousClock().measure {
      for _ in 0..<10 { _ = Grid.groups(.project, items(m), m, all: true) }
    }
    #expect(t < .seconds(2), "10 times 400 agents took \(t)")
  }
}

@Suite struct BoardTests {
  private func asks(_ id: String, detail: String = "pnpm add ws", answerable: Bool = true) -> String {
    agent(id, "needs", more: #","question":{"id":"q\#(id)","title":"Run this?","detail":"\#(detail)","answerable":\#(answerable)}"#)
  }

  @Test func theWatchGetsOnlyWhatNeedsYouAndHowManyOthers() throws {
    let b = WatchBoard([
      try machine("mini", [asks("a"), agent("b", "working"), agent("c", "done"), agent("d", "working")]),
      try machine("away", [asks("x")], status: .offline),
      try machine("new", [], status: .unverified(changed: false)),
    ])
    #expect(b.cards.map(\.agent) == ["a"])
    #expect(b.cards[0].question == "qa" && b.cards[0].noAnswer == nil && b.cards[0].machineName == "mini")
    #expect(b.counts.map(\.kind) == [.needs, .working, .done, .off] && b.counts.map(\.n) == [1, 2, 1, 1])
    #expect(b.notes.count == 2)
    let back = try JSONDecoder().decode(WatchReply.self, from: WatchReply(board: b).data())
    #expect(back.board == b)
  }

  @Test func noYesForWhatTheWatchCannotShowOrMayNotAnswer() throws {
    let m = try machine(
      "mini", [asks("long", detail: String(repeating: "x", count: 601)), asks("choice", answerable: false), asks("ok")])
    let no = Dictionary(uniqueKeysWithValues: WatchBoard([m]).cards.map { ($0.agent, $0.noAnswer) })
    #expect(no["long"]! != nil && no["choice"]! != nil && no["ok"]! == nil)
    #expect(WatchBoard([try machine("mini", [asks("a")], answer: false)]).cards[0].noAnswer != nil)
  }

  @Test func manyQuestionsStayUnderTheLimitOfApple() throws {
    let wide = String(repeating: "\u{1F680}", count: 600)
    let b = WatchBoard([try machine("mini", (0..<50).map { asks("a\($0)", detail: wide) })])
    #expect(b.cards.count == WatchBoard.most && b.notes[0].hasPrefix("30 more"))
    #expect(WatchReply(board: b).data().count <= 60_000)
  }
}
