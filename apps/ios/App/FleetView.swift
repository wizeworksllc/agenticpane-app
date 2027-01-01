/// The first screen: every agent on every computer, as a grid of cards. What waits for you comes first.
/// The agents run on the computers. This device only holds an encrypted line to each of them.
import AgenticPaneKit
import SwiftUI

struct FleetView: View {
  let fleet: Fleet
  /// Made-up computers, to look at a full screen.
  var sample: [Machine]?
  @AppStorage("grid-by") private var by = GroupBy.none
  @State private var filter = Filter()
  @State private var folded: Set<String> = []
  @State private var over: Over?
  @State private var picked: Set<String>?
  @State private var hint: String?
  @State private var pictures = Pictures()
  @State private var steady = Steady()
  @State private var at = ScrollPosition(edge: .top)
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    let machines = sample ?? fleet.links.map(\.machine)
    let items = Grid.items(machines, Grid.projects(machines))
    let shown = Grid.filter(items, filter)
    let groups = by == .none ? nil : Grid.groups(by, shown, machines, all: !filter.isOn)

    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14, pinnedViews: .sectionHeaders) {
          Section {
            if let e = fleet.error { Label(e, systemImage: "wifi.exclamationmark").foregroundStyle(Color.bad) }
            if sample == nil {
              AccessCards(fleet: fleet)
              AlertsCard(fleet: fleet)
            }
            if shown.isEmpty { Text(nothing(machines)).foregroundStyle(Color.soft) }
            if let groups {
              ForEach(groups) { g in
                GroupHead(group: g, open: !folded.contains(g.id)) {
                  if folded.remove(g.id) == nil { folded.insert(g.id) }
                }
                if !folded.contains(g.id), !g.items.isEmpty { cards(g.items) }
              }
            } else {
              cards(shown)
            }
          } header: {
            Chips(items: items, filter: $filter).padding(.horizontal, -edge).background(Color.page)
          }
        }
        .padding(.horizontal, edge).padding(.bottom, 32)
      }
      // A shorter list must not leave the person below its end, on an empty screen.
      .scrollPosition($at)
      .onChange(of: filter) { at.scrollTo(edge: .top) }
      .onChange(of: by) { at.scrollTo(edge: .top) }
      .background(Color.page)
      .scrollDismissesKeyboard(.immediately)
      .refreshable { await fleet.refresh() }
      .navigationTitle("Fleet").navigationBarTitleDisplayMode(.inline)
      .searchable(text: $filter.words, prompt: "Find an agent")
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("Your computers", systemImage: "desktopcomputer") { over = .computers }
        }
        ToolbarItem(placement: .topBarLeading) {
          Button(picked == nil ? "Select" : "Stop selecting", systemImage: picked == nil ? "checkmark.circle" : "xmark") {
            picked = picked == nil ? [] : nil
            hint = nil
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("Projects", systemImage: "folder") { over = .projects }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Picker("Group by", selection: $by) { ForEach(GroupBy.allCases, id: \.self) { Text($0.words) } }
          } label: {
            Label(by == .none ? "Group by" : by.words, systemImage: "rectangle.3.group").labelStyle(.titleAndIcon)
          }
          .accessibilityLabel("Group by, \(by.words)")
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("New agent", systemImage: "plus") { over = .start(machine: nil, project: nil) }
            .buttonStyle(.borderedProminent).tint(.brand).foregroundStyle(Color.ink)
        }
      }
      .safeAreaInset(edge: .bottom) {
        if let picked {
          // Only what can get a message now. An agent that began to ask falls out by itself.
          SeveralView(targets: items.filter { picked.contains($0.id) && $0.noMessage == nil }, hint: hint, fleet: fleet) {
            hint = nil
            self.picked = picked.union(shown.filter { $0.noMessage == nil }.map(\.id))
          } keep: {
            self.picked = Set($0)
          } close: {
            self.picked = nil
          }
        }
      }
      .sheet(item: $over) { o in
        sheet(o, machines, items).environment(pictures).environment(steady)
          .environment(\.fleet, sample == nil ? fleet : nil)
      }
    }
    .environment(pictures).environment(steady).environment(\.fleet, sample == nil ? fleet : nil)
    .onChange(of: by) { folded = [] }
    #if DEBUG
      .task {
        switch StoreSample.scene {
        case "agent": over = .agent("studio \(StoreSample.open)")
        case "new": over = .start(machine: "office", project: "trails")
        case "projects": over = .projects
        case "tour":
          // For the film: app previews must show the app itself. See store/film.mjs for the times.
          let wait = { (s: Double) in try? await Task.sleep(for: .seconds(s)) }
          let live = StoreSample.live
          by = .none
          await wait(5)
          withAnimation { _ = live.answered.insert("trail") }
          await wait(3)
          over = .agent("studio \(StoreSample.open)")
          await wait(5)
          withAnimation { _ = live.answered.insert(StoreSample.open) }
          await wait(3)
          over = nil
          await wait(1.5)
          withAnimation { by = .machine }
          await wait(4)
          over = .start(machine: "office", project: "trails")
          await wait(4)
          over = nil
          by = .none
        default: break
        }
      }
    #endif
    // Everything that can push a question to another place.
    .onChange(of: places(groups, shown)) { steady.moved() }
    // The person walks to the computer with the code. The screen must not go dark and cut the line.
    .onChange(of: asking) { UIApplication.shared.isIdleTimerDisabled = asking }
  }

  @ViewBuilder private func sheet(_ o: Over, _ machines: [Machine], _ items: [Item]) -> some View {
    switch o {
    case .computers: ComputersView(fleet: fleet)
    case .agent(let id):
      AgentView(
        item: items.first { $0.id == id }, waiting: items.filter { $0.kind == .needs && $0.id != id },
        machines: machines
      ) { over = .agent($0) }
    case .start(let m, let p):
      NewAgentView(machines: machines, machine: m, project: p) { over = .agent($0) } make: { over = .make(machine: $0) }
    case .make(let m):
      NewProjectView(machines: machines, machine: m) { over = .start(machine: $0, project: $1) }
    case .projects:
      ProjectsView(machines: machines, items: items) { over = .make(machine: nil) }
    }
  }

  private var edge: CGFloat { width == .compact ? 10 : 16 }
  private var asking: Bool { fleet.links.contains { if case .asking = $0.status { true } else { false } } }

  private func cards(_ items: [Item]) -> some View {
    // Two on a phone, and as many as fit on an iPad. Very large text needs the full width of a phone.
    let phone = width == .compact
    let columns =
      phone
      ? Array(repeating: GridItem(.flexible(), spacing: 9), count: type.isAccessibilitySize ? 1 : 2)
      : [GridItem(.adaptive(minimum: type.isAccessibilitySize ? 340 : 222), spacing: 9)]
    return LazyVGrid(columns: columns, spacing: 9) { ForEach(items) { i in
        CardView(i: i, picked: picked.map { $0.contains(i.id) }) {
          over = .agent(i.id)
        } pick: {
          hint = i.noMessage
          guard hint == nil || picked?.contains(i.id) == true else { return }
          if picked?.remove(i.id) == nil { picked?.insert(i.id) }
        }
      } }
  }

  private func places(_ groups: [AgenticPaneKit.Group]?, _ shown: [Item]) -> [String] {
    func asks(_ l: [Item]) -> [String] {
      l.filter { $0.kind == .needs }.map { "\($0.id) \($0.agent.question?.id ?? "")" }
    }
    return [by.rawValue, over?.id ?? "", "\(picked != nil)", "\(width == .compact)", fleet.error ?? ""] + fleet.links.map { "\($0.status) \($0.reason ?? "")" }
      + (groups.map { $0.flatMap { ["\($0.id) \(folded.contains($0.id)) \($0.items.count)"] + asks($0.items) } }
        ?? asks(shown))
  }

  private func nothing(_ machines: [Machine]) -> String {
    if filter.isOn { return "No agent matches." }
    if machines.isEmpty {
      return fleet.loaded
        ? "No computer yet. On your computer, open AgenticPane, then Settings, Remote access, and sign in."
        : fleet.error == nil ? "Connecting…" : ""
    }
    if machines.contains(where: { $0.state != nil }) { return "No agents yet." }
    let soon = machines.contains {
      switch $0.status {
      case .connecting, .waiting: true
      default: false
      }
    }
    return soon ? "Connecting…" : "No computer is connected yet."
  }
}

/// What lies over the grid.
enum Over: Identifiable, Hashable {
  case computers, projects
  case agent(String)
  case start(machine: String?, project: String?)
  case make(machine: String?)
  var id: String { "\(self)" }
}

/// One button for each state, with its number, and one for each tool.
private struct Chips: View {
  let items: [Item]
  @Binding var filter: Filter

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        chip("All", items.count, on: filter.kind == nil, fill: .raised) { filter.kind = nil } icon: {}
        ForEach(Kind.allCases, id: \.self) { k in
          let n = items.count { $0.kind == k }
          // A failed or stopped agent is rare, so its button shows only when there is one.
          if (k != .failed && k != .stopped) || n > 0 || filter.kind == k {
            chip(k.words, n, on: filter.kind == k, fill: k == .stopped || k == .off ? .raised : k.fill, dark: k == .needs) {
              filter.kind = k
            } icon: { Sign(kind: k, size: 20) }
          }
        }
        let tools = toolNames.keys.sorted().filter { t in filter.tool == t || items.contains { $0.agent.cli == t } }
        if tools.count > 1 {
          Divider().frame(height: 30)
          ForEach(tools, id: \.self) { t in
            chip(toolName(t), nil, on: filter.tool == t, fill: .raised) {
              filter.tool = filter.tool == t ? nil : t
            } icon: { ToolLogo(cli: t, size: 26).accessibilityHidden(true) }
          }
        }
      }
      .padding(.horizontal, 12).padding(.vertical, 8)
    }
    .scrollIndicators(.hidden)
  }

  private func chip(
    _ word: String, _ n: Int?, on: Bool, fill: Color, dark: Bool = false, act: @escaping () -> Void,
    @ViewBuilder icon: () -> some View
  ) -> some View {
    Button(action: act) {
      HStack(spacing: 8) {
        icon()
        Text(word)
        if let n { Text("\(n)").fontWeight(.heavy) }
      }
      .font(.subheadline.bold()).foregroundStyle(dark ? Color.ink : .primary)
      .padding(.horizontal, 14).frame(minHeight: 44).background(fill, in: .capsule)
      .overlay { if on { Capsule().strokeBorder(Color.primary, lineWidth: 2) } }
    }
    .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityLabel(n.map { "\(word), \($0)" } ?? word)
  }
}

private struct GroupHead: View {
  let group: AgenticPaneKit.Group
  let open: Bool
  let flip: () -> Void

  var body: some View {
    Button(action: flip) {
      HStack(spacing: 12) {
        switch group.of {
        case .machine(let m): MachineIcon(kind: m.kind, size: 32)
        case .project(let p): ProjectTile(project: p, size: 42)
        case .tool(let t): ToolLogo(cli: t, size: 40)
        case .kind(let k): Sign(kind: k, size: 32)
        }
        VStack(alignment: .leading, spacing: 1) {
          Text(group.name).font(.headline).lineLimit(1)
          Text(details).font(.subheadline).foregroundStyle(Color.soft).lineLimit(2)
        }
        .layoutPriority(1)
        mix
        Image(systemName: open ? "chevron.down" : "chevron.right").foregroundStyle(Color.soft)
      }
      .frame(minHeight: 52).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .ignore).accessibilityLabel("\(group.name), \(details)")
    .accessibilityValue(open ? "Open" : "Closed").accessibilityAddTraits(.isButton)
  }

  private var details: String {
    let n = group.items.count
    var l = ["\(n) agent\(n == 1 ? "" : "s")"]
    if case .machine(let m) = group.of {
      if let s = m.status.words { l.append(s) } else if n == 0 { l = ["Free"] }
    }
    let needs = group.items.count { $0.kind == .needs }
    if needs > 0, group.id != "needs" { l.append("\(needs) \(needs == 1 ? "needs" : "need") you") }
    return l.joined(separator: ", ")
  }

  /// How many of each state.
  private var mix: some View {
    GeometryReader { g in
      let all = Kind.allCases.map { k in (k, group.items.count { $0.kind == k }) }.filter { $0.1 > 0 }
      let space = max(0, g.size.width - CGFloat(max(0, all.count - 1)) * 2)
      HStack(spacing: 2) {
        ForEach(all, id: \.0) { k, n in k.strong.frame(width: space * CGFloat(n) / CGFloat(group.items.count)) }
      }
      .clipShape(.capsule)
    }
    .frame(height: 12).frame(minWidth: 24)
  }
}

extension LinkStatus {
  /// Nil when it is connected.
  var words: String? {
    switch self {
    case .ready: nil
    case .unpaired, .refused: "needs access"
    case .unverified: "is it yours?"
    case .asking: "waiting for approval"
    case .connecting, .waiting: "connecting"
    case .offline: "offline"
    }
  }
}
