/// One message for all the picked agents.
import AgenticPaneKit
import SwiftUI

struct SeveralView: View {
  let targets: [Item]
  let hint: String?
  let fleet: Fleet
  let pickAll: () -> Void
  /// Only these stay picked.
  let keep: ([String]) -> Void
  let close: () -> Void
  @State private var text = ""
  @State private var busy = false
  @State private var error: String?
  private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text(
          error ?? hint
            ?? (targets.isEmpty
              ? "Tap the agents you want to message." : "\(targets.count) agent\(targets.count == 1 ? "" : "s") picked")
        ).font(.subheadline.bold())
        Spacer()
        Button("Pick all shown", action: pickAll).tint(.primary).fontWeight(.semibold).disabled(busy)
      }
      HStack(alignment: .bottom, spacing: 8) {
        TextField("One message for all of them", text: $text, axis: .vertical).lineLimit(1...5)
          .padding(.horizontal, 12).padding(.vertical, 11).background(Color.raised, in: .rect(cornerRadius: 10))
          .accessibilityLabel("Message to the picked agents")
        Button("Send", action: send).buttonStyle(.borderedProminent).tint(.brand).foregroundStyle(Color.ink)
          .controlSize(.large).disabled(busy || targets.isEmpty || words.isEmpty)
      }
    }
    .padding(12).background(Color.surface).overlay(alignment: .top) { Divider() }
  }

  private func send() {
    let (to, text) = (targets, words)
    busy = true
    error = nil
    Task {
      var bad: [(Item, String)] = []
      await withTaskGroup(of: (Int, String?).self) { g in
        for (n, i) in to.enumerated() {
          let link = fleet.links.first { $0.id == i.machine }
          g.addTask {
            do {
              guard let link else { throw LineError("The computer is not connected.") }
              try await link.tell("agent.say", ["id": .string(i.agent.id), "text": .string(text)])
              return (n, nil)
            } catch { return (n, error.localizedDescription) }
          }
        }
        for await (n, why) in g { if let why { bad.append((to[n], why)) } }
      }
      busy = false
      guard let first = bad.first else { return close() }
      // The words stay, and only the ones that did not get them stay picked. So a second try sends nothing twice.
      keep(bad.map(\.0.id))
      error =
        "\(first.0.name) did not get it: \(first.1)" + (bad.count > 1 ? " And \(bad.count - 1) more did not get it." : "")
    }
  }
}
