/// One agent in the grid. The fill of the card is its state.
import AgenticPaneKit
import SwiftUI

/// Buttons that stand in a list can move: a question goes away, and the next one takes its place under the finger. So
/// for a moment after anything moved, and after each answer, no Yes or No works.
@MainActor @Observable final class Steady {
  private(set) var still = true
  @ObservationIgnored private var timer: Task<Void, Never>?
  func moved() {
    still = false
    timer?.cancel()
    timer = Task {
      try? await Task.sleep(for: .milliseconds(600))
      if !Task.isCancelled { still = true }
    }
  }
}

struct CardView: View {
  let i: Item
  /// Nil when the person does not pick agents now.
  var picked: Bool?
  var open: () -> Void = {}
  var pick: () -> Void = {}
  @Environment(\.horizontalSizeClass) private var width
  private var small: Bool { width == .compact }
  private var name: some View { Text(i.name).font(.callout.weight(.heavy)).lineLimit(small ? 2 : 1) }
  private var second: Color { i.kind == .needs ? Color(hex: 0x3d2b00) : .soft }

  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      VStack(alignment: .leading, spacing: 7) {
        HStack(spacing: 8) {
          ProjectTile(project: i.project)
          VStack(alignment: .leading, spacing: 1) {
            if !small { name }
            Text(i.project.name).font(.footnote).foregroundStyle(second).lineLimit(small ? 2 : 1)
          }
          Spacer(minLength: 0)
          ToolLogo(cli: i.agent.cli)
        }
        // Between the two pictures of a card on a phone, no name fits.
        if small { name }
        // Always two lines high: new words must not push the cards below.
        Text(i.words).font(.subheadline).lineLimit(2, reservesSpace: true)
      }
      .opacity(i.kind == .off ? 0.75 : 1)
      if i.kind == .needs, picked == nil { AnswerView(i: i) }
      Spacer(minLength: 0)
      foot
    }
    .padding(.horizontal, 11).padding(.top, 10).padding(.bottom, 9)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .foregroundStyle(i.kind == .needs ? Color.ink : .primary)
    .background { if i.kind == .off { Stripes() } else { i.kind.fill } }
    .overlay(alignment: .bottomLeading) { if i.kind == .working { Moving() } }
    .clipShape(.rect(cornerRadius: 11))
    .overlay {
      // Only now does a tap on the whole card do something. Else only the button opens the terminal.
      if let picked {
        Button(action: pick) {
          // In the corner of the open button, which is away now. The logo of the tool stays in view.
          ZStack(alignment: .bottomTrailing) {
            RoundedRectangle(cornerRadius: 11).strokeBorder(picked ? Color.primary : .clear, lineWidth: 3)
            Image(systemName: picked ? "checkmark.circle.fill" : "circle").font(.title2.bold())
              .foregroundStyle(i.kind == .needs ? Color.ink : .primary).padding(10)
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain).opacity(i.noMessage == nil || picked ? 1 : 0.4)
        .accessibilityLabel("Pick \(i.name)").accessibilityAddTraits(picked ? .isSelected : [])
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("card \(i.name)")
  }

  private var openButton: some View {
    Button(action: open) {
      Text(">_").font(.callout.monospaced().weight(.heavy)).fixedSize()
        .foregroundStyle(i.kind == .needs ? Color.ink : .primary).frame(width: 42, height: 34)
        .background((i.kind == .needs ? Color.ink : .primary).opacity(0.1), in: .rect(cornerRadius: 8))
        // A finger needs more than what shows.
        .padding(.vertical, 5).padding(.leading, 4).contentShape(.rect).padding(.vertical, -5)
    }
    .buttonStyle(.plain).accessibilityLabel("Open \(i.name)")
  }

  /// Two lines on a phone, where the name of the computer needs the width.
  private var foot: some View {
    VStack(alignment: .leading, spacing: 5) {
      if small { machine }
      HStack(spacing: 7) {
        if !small { machine }
        if !small { Spacer(minLength: 0) }
        let h = i.helpers
        HStack(spacing: 3) {
          Image(systemName: "point.3.connected.trianglepath.dotted")
          Text(h.n).fixedSize()
        }
        .foregroundStyle(h.n == "0" || h.n == "–" ? second : i.kind == .needs ? .ink : .primary)
        .accessibilityElement().accessibilityLabel(h.words)
        HStack(spacing: 4) {
          Sign(kind: i.kind)
          if i.kind != .off, i.agent.turnAt != nil {
            TimelineView(.periodic(from: .now, by: 20)) { Text(Grid.since(i.agent, $0.date)).fixedSize() }
          }
        }
        .accessibilityElement().accessibilityLabel(i.kind.words)
        if small { Spacer(minLength: 0) }
        // Its place stays, so that the cards keep their height.
      openButton.opacity(picked == nil ? 1 : 0).disabled(picked != nil).accessibilityHidden(picked != nil)
      }
    }
    .font(.footnote.bold()).foregroundStyle(second)
  }
  private var machine: some View {
    HStack(spacing: 6) {
      MachineIcon(kind: i.machineKind)
      Text(i.machineName).lineLimit(1).accessibilityLabel("On \(i.machineName)")
    }
  }
}

/// The question, with its buttons.
struct AnswerView: View {
  let i: Item
  /// In the window of the agent, where the terminal is next to it.
  var inWindow = false
  @Environment(Steady.self) private var steady
  @Environment(\.fleet) private var fleet
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      if let q = i.agent.question {
        if !q.detail.isEmpty {
          ScrollView {
            Text(q.detail).font(.footnote.monospaced().weight(.semibold)).foregroundStyle(.white)
              .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.vertical, 5)
          }
          .scrollBounceBehavior(.basedOnSize).frame(maxHeight: 84).fixedSize(horizontal: false, vertical: true)
          .background(Color.ink, in: .rect(cornerRadius: 6))
        }
        if !q.answerable {
          Text(
            !i.mayType ? "This device may not type on \(i.machineName)."
              : inWindow ? "Pick an answer in the terminal, with the keys below it." : "Open it to pick an answer."
          ).font(.footnote.bold())
        } else if !i.mayAnswer {
          Text("This device may not answer on \(i.machineName).").font(.footnote.bold())
        } else {
          HStack(spacing: 6) {
            button("Yes", q, true)
            button("No", q, false)
          }
        }
      }
      if let error { Text(error).font(.footnote.bold()) }
    }
    .onChange(of: i.agent.question?.id) { error = nil }
  }

  private func button(_ word: String, _ q: Question, _ yes: Bool) -> some View {
    Button {
      guard steady.still, !busy else { return }
      steady.moved()
      busy = true
      error = nil
      Task {
        do {
          guard let link = fleet?.links.first(where: { $0.id == i.machine }) else {
            throw LineError("The computer is not connected.")
          }
          try await link.answer(i.agent.id, q.id, yes: yes)
        } catch { self.error = error.localizedDescription }
        busy = false
      }
    } label: {
      Text(word).font(.callout.bold()).frame(maxWidth: .infinity, minHeight: 44)
        .foregroundStyle(yes ? Color.white : .ink)
        .background(yes ? Color.ink : .white, in: .rect(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).stroke(Color.ink) }
    }
    .buttonStyle(.plain).opacity(busy ? 0.5 : 1).disabled(busy || !steady.still)
    .accessibilityLabel(inWindow ? word : "\(word), \(i.name)")
  }
}

/// Offline.
private struct Stripes: View {
  var body: some View {
    Canvas { c, size in
      c.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.surface))
      var p = Path()
      for x in stride(from: -size.height, to: size.width, by: 25) {
        p.move(to: CGPoint(x: x, y: size.height))
        p.addLine(to: CGPoint(x: x + size.height, y: 0))
      }
      c.stroke(p, with: .color(.raised), lineWidth: 9)
    }
  }
}

/// At work: a line that goes from side to side.
private struct Moving: View {
  @Environment(\.accessibilityReduceMotion) private var calm
  @State private var there = false
  var body: some View {
    GeometryReader { g in
      Color.run.frame(width: calm ? g.size.width : g.size.width * 0.38)
        .offset(x: there && !calm ? g.size.width * 0.62 : 0)
        .animation(calm ? nil : .easeInOut(duration: 1.9).repeatForever(), value: there)
    }
    .frame(height: 4).onAppear { there = true }.accessibilityHidden(true)
  }
}
