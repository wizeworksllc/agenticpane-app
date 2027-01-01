/// Access on the grid: ask all computers at once, compare the codes, and say which computers are yours.
import AgenticPaneKit
import SwiftUI

@MainActor let thisDevice = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"

struct AccessCards: View {
  let fleet: Fleet
  var body: some View {
    let asking = fleet.links.compactMap { l in
      if case .asking(let code) = l.status { (link: l, code: code) } else { nil }
    }
    let outside = fleet.links.filter { $0.status == .unpaired || $0.status == .refused }
    let new = fleet.links.filter { if case .unverified = $0.status { true } else { false } }
    if !asking.isEmpty || !outside.isEmpty || !new.isEmpty {
      // Next to each other on a wide screen.
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .top, spacing: 12) { cards(asking, outside, new, min: 320) }
        VStack(spacing: 12) { cards(asking, outside, new, min: nil) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  @ViewBuilder private func cards(
    _ asking: [(link: AgenticPaneKit.Link, code: String)], _ outside: [AgenticPaneKit.Link],
    _ new: [AgenticPaneKit.Link], min: CGFloat?
  ) -> some View {
    ForEach(new) { VerifyCard(link: $0, fleet: fleet).frame(minWidth: min, maxWidth: 480) }
    if !asking.isEmpty || !outside.isEmpty { ask(asking, outside).frame(minWidth: min, maxWidth: 480) }
  }

  private func ask(
    _ asking: [(link: AgenticPaneKit.Link, code: String)], _ outside: [AgenticPaneKit.Link]
  ) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(asking.isEmpty ? "This \(thisDevice) needs access" : "Waiting for your approval", systemImage: "key.fill")
        .font(.headline)
      if !asking.isEmpty {
        Text(
          "Allow it on the computer itself, or on a device that manages it. The \(asking.count == 1 ? "code" : "codes") must be the same there."
        )
        ForEach(asking, id: \.link.id) { x in
          VStack(alignment: .leading, spacing: 0) {
            Text(x.link.name).font(.callout.bold())
            Text(x.code).font(.system(size: 40, weight: .bold, design: .monospaced)).lineLimit(1)
              .minimumScaleFactor(0.4).accessibilityIdentifier("code")
          }
        }
      }
      ForEach(outside.filter { $0.reason != nil }) { l in
        Text("\(l.name): \(l.reason ?? "")").foregroundStyle(Color.bad)
      }
      if !outside.isEmpty {
        Text("New to \(outside.map(\.name).joined(separator: ", ")).").foregroundStyle(Color.soft)
        Button("Ask for access") {
          for l in outside { Task { await l.ask(name: "AgenticPane on \(thisDevice)") } }
        }
        .buttonStyle(.borderedProminent).foregroundStyle(Color.ink).controlSize(.large)
      }
    }
    .panel()
  }
}

/// Nothing of the computer is on the screen before the person says yes. See Verify.tsx of the web app.
private struct VerifyCard: View {
  let link: AgenticPaneKit.Link
  let fleet: Fleet
  @State private var removing = false
  @State private var failed: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label("Is this your computer?", systemImage: "questionmark.diamond.fill").font(.headline)
      Text(link.name).font(.title3.bold())
      if let c = link.code { Text(c).font(.title2.monospaced().bold()) }
      Text(
        "Say yes only if you allowed this \(thisDevice) yourself, on that computer or on a device that manages it, and saw the same code there."
      )
      if link.status == .unverified(changed: true) {
        Text(
          "Its key is not the one that this \(thisDevice) knows. If you did not install AgenticPane again there, this can be somebody else."
        ).foregroundStyle(Color.bad)
      }
      HStack {
        Button("Yes, it is mine") { link.trust() }.buttonStyle(.borderedProminent).foregroundStyle(Color.ink)
        Button("No, remove it", role: .destructive) { removing = true }.buttonStyle(.bordered)
      }
      .controlSize(.large)
      if let r = failed ?? link.reason { Text(r).foregroundStyle(Color.bad) }
    }
    .panel()
    .confirmationDialog("Remove \(link.name) from your account?", isPresented: $removing, titleVisibility: .visible) {
      Button("Remove", role: .destructive) {
        Task {
          do {
            try await fleet.account.remove(link.id)
            await fleet.refresh()
          } catch { failed = error.localizedDescription }
        }
      }
    }
  }
}

extension View {
  fileprivate func panel() -> some View {
    frame(maxWidth: .infinity, alignment: .leading).padding(14)
      .background(Color.surface, in: .rect(cornerRadius: 11))
      .overlay { RoundedRectangle(cornerRadius: 11).stroke(Color.edge) }
  }
}
