import AgenticPaneKit
import SwiftUI

/// Every computer of the account: ask for access, compare the code, say that it is yours. The grid of agents comes next.
struct ComputersView: View {
  let fleet: Fleet
  @State private var leaving = false
  private var asking: Bool {
    fleet.links.contains { if case .asking = $0.status { true } else { false } }
  }

  var body: some View {
    NavigationStack {
      List {
        if let e = fleet.error { Label(e, systemImage: "wifi.exclamationmark").foregroundStyle(.red) }
        ForEach(fleet.links) { ComputerSection(link: $0, fleet: fleet) }
      }
      .overlay {
        if !fleet.loaded, fleet.error == nil { ProgressView() }
        if fleet.loaded, fleet.links.isEmpty {
          ContentUnavailableView(
            "No computers yet", systemImage: "desktopcomputer",
            description: Text("On your computer, open AgenticPane, then Settings, Remote access, and sign in."))
        }
      }
      .refreshable { await fleet.refresh() }
      .navigationTitle("Computers")
      .toolbar {
        Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right") { leaving = true }
          .confirmationDialog("Sign out on this device?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await fleet.signOut() } }
          }
      }
    }
    // The person walks to the computer with the code. The screen must not go dark and cut the line.
    .onChange(of: asking) { UIApplication.shared.isIdleTimerDisabled = asking }
  }
}

private struct ComputerSection: View {
  let link: AgenticPaneKit.Link
  let fleet: Fleet
  @State private var removing = false
  @State private var failed: String?

  var body: some View {
    Section {
      switch link.status {
      case .connecting, .waiting: note("Connecting…", "arrow.triangle.2.circlepath")
      case .offline: note("Offline", "moon.zzz")
      case .unpaired:
        Text("This computer does not know this \(device) yet.")
        ask("Ask for access")
      case .refused:
        ask("Ask again")
      case .asking(let code): CodeView(code: code, name: link.name)
      case .unverified(let changed): verify(changed)
      case .ready: agents
      }
      if let r = link.reason ?? failed, link.status != .offline {
        Label(r, systemImage: "exclamationmark.triangle").font(.callout).foregroundStyle(.red)
      }
    } header: {
      Label(link.name, systemImage: "desktopcomputer").font(.headline).foregroundStyle(.primary).textCase(nil)
    }
  }

  private var device: String { UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone" }
  private func note(_ t: String, _ icon: String) -> some View {
    Label(t, systemImage: icon).foregroundStyle(.secondary)
  }
  private func ask(_ title: String) -> some View {
    Button(title) { Task { await link.ask(name: "AgenticPane on \(device)") } }
      .buttonStyle(.borderedProminent).foregroundStyle(.black)
  }

  /// Nothing of the computer is on the screen before the person says yes. See Verify.tsx of the web app.
  @ViewBuilder private func verify(_ changed: Bool) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Label("Is this your computer?", systemImage: "questionmark.diamond").font(.headline)
      Text(
        "Say yes only if you allowed this \(device) yourself, on that computer or on a device that manages it, and saw the same code there."
      )
      if let c = link.code { Text(c).font(.title2.monospaced().bold()) }
      if changed {
        Text(
          "Its key is not the one that this \(device) knows. If you did not install AgenticPane again there, this can be somebody else."
        ).foregroundStyle(.red)
      }
      HStack {
        Button("Yes, it is mine") { link.trust() }.buttonStyle(.borderedProminent).foregroundStyle(.black)
        Button("No, remove it", role: .destructive) { removing = true }.buttonStyle(.bordered)
      }
    }
    .confirmationDialog(
      "Remove \(link.name) from your account?", isPresented: $removing, titleVisibility: .visible
    ) {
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

  @ViewBuilder private var agents: some View {
    if let s = link.state {
      if s.agents.isEmpty { note("Connected. No agents.", "checkmark.circle") }
      ForEach(s.agents) { a in
        HStack {
          VStack(alignment: .leading) {
            Text(a.title)
            Text(s.workspaces.first { $0.id == a.workspaceId }?.name ?? "").font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          Label(a.status.words, systemImage: a.status.icon).font(.callout.bold()).foregroundStyle(a.status.color)
        }
        .accessibilityElement(children: .combine)
      }
    } else {
      note("Connecting…", "arrow.triangle.2.circlepath")
    }
  }
}

private struct CodeView: View {
  let code: String
  let name: String
  var body: some View {
    VStack(spacing: 8) {
      Text(code).font(.system(size: 44, weight: .bold, design: .monospaced)).minimumScaleFactor(0.5).lineLimit(1)
        .accessibilityIdentifier("code")
      Text("\(name) shows a code now. If it is the same one, click Allow there.").multilineTextAlignment(.center)
      ProgressView()
    }
    .frame(maxWidth: .infinity).padding(.vertical, 8)
  }
}

extension AgentStatus {
  var words: String {
    switch self {
    case .starting: "Starting"
    case .working: "Working"
    case .needs: "Needs you"
    case .done: "Done"
    case .idle: "Idle"
    case .stopped: "Stopped"
    case .failed: "Failed"
    case .unknown: "Unknown"
    }
  }
  var icon: String {
    switch self {
    case .starting, .working: "circle.dotted"
    case .needs: "hand.raised.fill"
    case .done: "checkmark.circle.fill"
    case .failed: "xmark.octagon.fill"
    case .idle, .stopped, .unknown: "pause.circle"
    }
  }
  var color: Color {
    switch self {
    case .starting, .working: .blue
    case .needs: .orange
    case .done: .green
    case .failed: .red
    case .idle, .stopped, .unknown: .secondary
    }
  }
}
