/// One agent in a window over the grid: its live terminal, its question, and what it changed.
/// The person types in the terminal itself, so there is no other text box.
import AgenticPaneKit
import SwiftUI

struct AgentView: View {
  /// Nil until a new agent is in the list, or when it is gone.
  let item: Item?
  /// The other agents that wait for an answer.
  let waiting: [Item]
  let machines: [Machine]
  let go: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.fleet) private var fleet
  @Environment(\.horizontalSizeClass) private var width
  @State private var changes = false
  @State private var stopping = false
  @State private var error: String?
  @State private var busy = false
  @State private var editing: Project?
  @State private var keys = KeySender()

  var body: some View {
    VStack(spacing: 0) {
      if let i = item {
        head(i)
        if i.kind == .needs {
          VStack(alignment: .leading, spacing: 8) {
            Text(i.agent.question?.title ?? "It waits for you.").font(.headline)
            AnswerView(i: i, inWindow: true).frame(maxWidth: 520)
          }
          .frame(maxWidth: .infinity, alignment: .leading).padding(12).foregroundStyle(Color.ink)
          .background(Color.brand)
        }
        if let error { Text(error).font(.subheadline.bold()).padding(8).frame(maxWidth: .infinity, alignment: .leading) }
        ZStack {
          // It stays below the changes, so that going back does not draw it again.
          if let link = fleet?.links.first(where: { $0.id == i.machine }) {
            TerminalView(
              link: link, agent: i.agent.id, shell: i.agent.cli == "shell",
              now: .init(type: i.mayType && !changes, running: i.running, up: i.kind != .off), keys: keys
            )
            .id(i.id).accessibilityLabel("Terminal").accessibilityHidden(changes)
            if changes { ChangesView(i: i, link: link).background(Color.page) }
          } else {
            #if DEBUG
              if StoreSample.on { SampleTerminal(answered: StoreSample.live.answered.contains(i.agent.id)) } else { Color.ink }
            #else
              Color.ink
            #endif
          }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        foot(i)
      } else {
        HStack {
          Spacer()
          closeButton
        }
        .padding(12)
        ContentUnavailableView("Opening…", systemImage: "terminal", description: Text("Or this agent is gone."))
      }
    }
    .background(Color.surface)
    .presentationSizing(.page)
    // A drag in the terminal scrolls. It must not close the window.
    .interactiveDismissDisabled()
    .onChange(of: item?.id) { (changes, error) = (false, nil) }
    .sheet(item: $editing) { EditProjectView(project: $0, machines: machines) }
  }

  private var closeButton: some View {
    Button("Close", systemImage: "xmark") { dismiss() }
      .labelStyle(.iconOnly).font(.headline).frame(width: 44, height: 44).background(Color.raised, in: .circle)
      .buttonStyle(.plain)
  }

  private func head(_ i: Item) -> some View {
    VStack(spacing: 10) {
      HStack(spacing: 10) {
        Button { editing = i.project } label: { ProjectTile(project: i.project, size: 44) }
          .buttonStyle(.plain).accessibilityLabel("Edit project \(i.project.name)")
        VStack(alignment: .leading, spacing: 2) {
          Text(i.name).font(.headline.weight(.heavy)).lineLimit(1)
          HStack(spacing: 6) {
            Text(i.project.name).lineLimit(1)
            MachineIcon(kind: i.machineKind, size: 15)
            Text(i.machineName).lineLimit(1)
          }
          .font(.subheadline).foregroundStyle(Color.soft)
        }
        Spacer(minLength: 0)
        ToolLogo(cli: i.agent.cli, size: 32)
        HStack(spacing: 3) {
          Image(systemName: "point.3.connected.trianglepath.dotted")
          Text(i.helpers.n)
        }
        .font(.subheadline.bold()).accessibilityElement().accessibilityLabel(i.helpers.words)
        Sign(kind: i.kind, size: 22).accessibilityHidden(false).accessibilityLabel(i.kind.words)
        closeButton
      }
      HStack(spacing: 10) {
        Picker("What to show", selection: $changes) {
          Text("Terminal").tag(false)
          Text("Changes").tag(true)
        }
        .pickerStyle(.segmented).frame(maxWidth: 260)
        Spacer(minLength: 0)
        if i.rights?.stop == true, i.running {
          Button("Stop") { stopping = true }.buttonStyle(.bordered).tint(.primary).disabled(busy)
            .confirmationDialog("Stop \"\(i.name)\"?", isPresented: $stopping, titleVisibility: .visible) {
              Button("Stop", role: .destructive) { act(i, "agent.stop") }
            } message: { Text("You can resume it later.") }
        }
        if let next = waiting.first(where: { $0.id > i.id }) ?? waiting.first {
          Button(width == .compact ? "Next (\(waiting.count))" : "Next question (\(waiting.count))") { go(next.id) }
            .buttonStyle(.borderedProminent).tint(.brand).foregroundStyle(Color.ink)
            .accessibilityLabel("Next question, \(waiting.count) waiting")
        }
      }
      .controlSize(.regular)
    }
    .padding(12)
  }

  @ViewBuilder private func foot(_ i: Item) -> some View {
    if i.kind == .off {
      note("\(i.machineName) is not connected. This is the last thing that it showed.")
    } else if !i.running {
      HStack {
        note(i.agent.note ?? "This agent is not running.")
        if i.rights?.start == true {
          Button("Resume") { act(i, "agent.resume") }.buttonStyle(.borderedProminent).tint(.brand)
            .foregroundStyle(Color.ink).disabled(busy).padding(.trailing, 12)
        }
      }
    } else if !i.mayType {
      note(
        "This device can watch\(i.mayAnswer ? " and answer" : "") on \(i.machineName), but not type. You can allow it on that computer, or on a device that manages it."
      )
    } else if !changes {
      KeyBar(keys: keys)
    }
  }
  private func note(_ s: String) -> some View {
    Text(s).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).padding(12)
  }

  private func act(_ i: Item, _ op: String) {
    busy = true
    error = nil
    Task {
      do {
        guard let link = fleet?.links.first(where: { $0.id == i.machine }) else { throw LineError("Not connected.") }
        try await link.tell(op, ["id": .string(i.agent.id)])
      } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// The keys that the keyboard of an iPhone or iPad does not have. They also pick an answer from a list.
private struct KeyBar: View {
  let keys: KeySender
  @Environment(\.horizontalSizeClass) private var width
  private static let all: [(name: String, icon: String?, data: String)] = [
    ("Esc", nil, "\u{1b}"), ("Tab", nil, "\t"), ("Left", "arrow.left", "\u{1b}[D"), ("Up", "arrow.up", "\u{1b}[A"),
    ("Down", "arrow.down", "\u{1b}[B"), ("Right", "arrow.right", "\u{1b}[C"), ("Enter", "return", "\r"),
    ("Control C", nil, "\u{3}"),
  ]
  var body: some View {
    HStack(spacing: 6) {
      ForEach(Self.all, id: \.name) { k in
        Button { keys.send?(k.data) } label: {
          SwiftUI.Group {
            if let icon = k.icon { Image(systemName: icon) } else { Text(k.name == "Control C" ? "^C" : k.name) }
          }
          .font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.7)
          .frame(maxWidth: 90, minHeight: 44).background(Color.raised, in: .rect(cornerRadius: 8)).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel(k.name)
      }
      // The keyboard of an iPad has this key itself.
      if width == .compact {
        Button("Hide keyboard", systemImage: "keyboard.chevron.compact.down") { keys.hide?() }
          .labelStyle(.iconOnly).frame(maxWidth: 60, minHeight: 44).buttonStyle(.plain)
      }
    }
    .padding(.horizontal, 10).padding(.vertical, 6).frame(maxWidth: .infinity)
  }
}

/// What the agent changed, compared with the start of its branch.
private struct ChangesView: View {
  let i: Item
  let link: AgenticPaneKit.Link
  @State private var review: Review?
  @State private var error: String?
  @State private var count = 0

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 10) {
        if let error { Text(error).foregroundStyle(Color.bad) }
        if let r = review {
          Text(r.files.isEmpty ? "No changes yet" : "\(r.files.count) file\(r.files.count == 1 ? "" : "s") changed")
            .font(.headline)
          Text("Compared with \(r.base == "HEAD" ? "the last commit" : r.base)").font(.subheadline)
            .foregroundStyle(Color.soft)
          ForEach(r.files) { f in
            FileChange(f: f, agent: i.agent.id, link: link, open: f.id == r.files.first?.id).id("\(count) \(f.id)")
          }
        } else if error == nil {
          Text("Asking git…").foregroundStyle(Color.soft)
        }
      }
      .padding(14).frame(maxWidth: .infinity, alignment: .leading)
    }
    .refreshable { await load() }
    // Again when the agent ends a piece of work.
    .task(id: "\(i.agent.status) \(i.kind == .off)") { await load() }
  }
  private func load() async {
    do {
      let r = try await link.call("review.files", ["id": .string(i.agent.id)], as: Review.self)
      (review, error) = (r, nil)
      count += 1
    } catch { self.error = error.localizedDescription }
  }
}

private struct FileChange: View {
  let f: ChangedFile
  let agent: String
  let link: AgenticPaneKit.Link
  @State var open: Bool
  @State private var diff: FileDiff?
  @State private var width: CGFloat = 0
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { open.toggle() } label: {
        HStack(spacing: 10) {
          Image(systemName: open ? "chevron.down" : "chevron.right").font(.footnote.bold())
          Text(f.path).font(.subheadline.monospaced()).lineLimit(1).truncationMode(.head)
          Spacer(minLength: 0)
          Text("+\(f.added)").foregroundStyle(Color.ok)
          Text("−\(f.removed)").foregroundStyle(Color.bad)
        }
        .font(.subheadline.bold()).padding(.horizontal, 12).frame(minHeight: 48).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(f.path), \(f.kind), \(f.added) lines added, \(f.removed) removed")
      if open { content }
    }
    .background(Color.surface).clipShape(.rect(cornerRadius: 10))
    .overlay { RoundedRectangle(cornerRadius: 10).stroke(Color.edge) }
    .task(id: open) {
      guard open, diff == nil else { return }
      do {
        diff = try await link.call(
          "review.file", ["id": .string(agent), "path": .string(f.path)], as: FileDiff.self)
      } catch { self.error = error.localizedDescription }
    }
  }

  @ViewBuilder private var content: some View {
    if let error {
      say(error)
    } else if let d = diff {
      if f.binary || d.binary {
        say("This file is not text.")
      } else if d.tooBig {
        say("This change is too big to show here.")
      } else if d.hunks.isEmpty {
        say("Only the file mode or the name changed.")
      } else {
        ScrollView(.horizontal) {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(d.hunks.indices, id: \.self) { h in
              Text(d.hunks[h].header).foregroundStyle(Color.soft).padding(.vertical, 4).padding(.horizontal, 10)
              ForEach(d.hunks[h].lines.indices, id: \.self) { n in row(d.hunks[h].lines[n]) }
            }
          }
          .font(.footnote.monospaced())
          // A lazy list does not know its longest line, so count it.
          .frame(width: max(width, CGFloat(longest(d) + 12) * 8.5), alignment: .leading)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .frame(maxHeight: 460).background(Color.page).textSelection(.enabled)
      }
    } else {
      say("Asking git…")
    }
  }
  private func longest(_ d: FileDiff) -> Int {
    min(400, d.hunks.map { h in max(h.header.count, h.lines.map(\.text.count).max() ?? 0) }.max() ?? 0)
  }
  private func row(_ l: FileDiff.Line) -> some View {
    HStack(spacing: 8) {
      Text((l.new ?? l.old).map(String.init) ?? "").foregroundStyle(Color.soft).frame(width: 40, alignment: .trailing)
      Text(l.kind == "add" ? "+" : l.kind == "del" ? "−" : " ")
      Text(l.text).fixedSize()
    }
    .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 1)
    .background(l.kind == "add" ? Color.okFill : l.kind == "del" ? Color.badFill : .clear)
  }
  private func say(_ s: String) -> some View { Text(s).font(.subheadline).foregroundStyle(Color.soft).padding(12) }
}
