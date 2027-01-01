import AgenticPaneKit
import SwiftUI

struct BoardView: View {
  let side: WatchSide
  @State private var steady = Steady()

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        if let p = side.problem { Text(p).font(.footnote.bold()).foregroundStyle(Color.bad) }
        if let b = side.board {
          if !b.signedIn {
            Text("Open AgenticPane on your iPhone and sign in.").font(.headline)
          } else {
            if b.cards.isEmpty {
              Label("Nothing needs you", systemImage: "checkmark.circle.fill").font(.headline)
                .foregroundStyle(Color.ok).padding(.vertical, 6)
            }
            ForEach(b.cards) { CardView(c: $0, side: side) }
            counts(b)
            ForEach(b.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(Color.soft) }
          }
        } else if side.problem == nil {
          ProgressView("Asking your iPhone").frame(maxWidth: .infinity)
        }
      }
      .padding(.horizontal, 2)
    }
    .navigationTitle("Fleet")
    .environment(steady)
    // A card can come or go under the finger.
    .onChange(of: side.board?.cards.map { $0.id + $0.question }) { steady.moved() }
  }

  /// How the others are. The ones that need the person are above.
  @ViewBuilder private func counts(_ b: WatchBoard) -> some View {
    ForEach(b.counts.filter { $0.kind != .needs }, id: \.kind) { c in
      HStack(spacing: 7) {
        Sign(kind: c.kind)
        Text(c.kind.words)
        Spacer()
        Text(String(c.n)).monospacedDigit()
      }
      .font(.footnote.bold()).padding(.horizontal, 10).padding(.vertical, 7)
      .background(c.kind.fill, in: .rect(cornerRadius: 9))
      .accessibilityElement(children: .ignore).accessibilityLabel("\(c.kind.words), \(c.n)")
    }
  }
}

private struct CardView: View {
  let c: WatchCard
  let side: WatchSide
  @Environment(Steady.self) private var steady
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        TileFace(look: c.look, size: 28)
        Text(c.project).font(.caption2.bold()).lineLimit(1).foregroundStyle(Color(hex: 0x3d2b00))
        Spacer(minLength: 0)
        ToolLogo(cli: c.cli, size: 22)
      }
      Text(c.name).font(.headline.weight(.heavy)).lineLimit(2)
      HStack(spacing: 5) {
        MachineIcon(kind: c.machineKind, size: 13)
        Text(c.machineName).lineLimit(1)
      }
      .font(.caption2.bold()).foregroundStyle(Color(hex: 0x3d2b00))
      .accessibilityElement(children: .ignore).accessibilityLabel("On \(c.machineName)")
      Text(c.title).font(.footnote)
      // All of it, above the buttons: read it, then answer.
      if !c.detail.isEmpty {
        Text(c.detail).font(.caption2.monospaced().weight(.semibold)).foregroundStyle(.white)
          .frame(maxWidth: .infinity, alignment: .leading).padding(6).background(Color.ink, in: .rect(cornerRadius: 6))
      }
      if let no = c.noAnswer {
        Text(no).font(.footnote.bold())
      } else {
        HStack(spacing: 6) {
          button("Yes", true)
          button("No", false)
        }
      }
      if let error { Text(error).font(.footnote.bold()) }
    }
    .padding(9).foregroundStyle(Color.ink).background(Color.brand, in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .contain)
    .onChange(of: c.question) { error = nil }
  }

  private func button(_ word: String, _ yes: Bool) -> some View {
    Button {
      guard steady.still, !side.answering else { return }
      steady.moved()
      error = nil
      Task { do { try await side.answer(c, yes: yes) } catch { self.error = error.localizedDescription } }
    } label: {
      Text(word).font(.body.bold()).frame(maxWidth: .infinity, minHeight: 42)
        .foregroundStyle(yes ? Color.white : .ink)
        .background(yes ? Color.ink : .white, in: .rect(cornerRadius: 9))
        .overlay { RoundedRectangle(cornerRadius: 9).stroke(Color.ink) }
    }
    .buttonStyle(.plain).disabled(!steady.still || side.answering).opacity(side.answering ? 0.5 : 1)
    .accessibilityLabel("\(word), \(c.name)")
  }
}
