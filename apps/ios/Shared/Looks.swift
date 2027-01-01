/// How projects, tools, computers and states look. The same as on the web: each kind of thing has its own shape and
/// color, so a full screen stays easy to read. The pictures in Looks.xcassets come from make-looks.mjs.
import AgenticPaneKit
import SwiftUI

extension Color {
  init(hex: UInt32) {
    self.init(
      red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255)
  }
  private init(_ light: UInt32, _ dark: UInt32) {
    #if os(watchOS)
      self.init(hex: dark)  // A Watch is always dark.
    #else
      self.init(uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) })
    #endif
  }
  static let ink = Color(hex: 0x111315)
  static let brand = Color(hex: 0xffb000)
  static let page = Color(0xffffff, 0x101214)
  static let surface = Color(0xf3f4f5, 0x191b1e)
  static let raised = Color(0xe5e7ea, 0x25282c)
  static let edge = Color(0xcdd1d6, 0x383c43)
  static let soft = Color(0x4b4f57, 0xb0b3ba)
  static let run = Color(0x2563eb, 0x5b9bff)
  static let runFill = Color(0xd6e5ff, 0x152a52)
  static let ok = Color(0x157f3c, 0x3ecf72)
  static let okFill = Color(0xd3f1dc, 0x10351f)
  static let bad = Color(0xc02626, 0xff7a70)
  static let badFill = Color(0xffdcd9, 0x4a1a18)
}

extension Kind {
  var fill: Color {
    switch self {
    case .needs: .brand
    case .failed: .badFill
    case .working: .runFill
    case .done: .okFill
    case .stopped, .off: .surface
    }
  }
  /// For the thin bar that shows the mix of a group.
  var strong: Color {
    switch self {
    case .needs: .brand
    case .failed: .bad
    case .working: .run
    case .done: .ok
    case .stopped, .off: .edge
    }
  }
}

struct Sign: View {
  let kind: Kind
  var size: CGFloat = 18
  var body: some View {
    Group {
      switch kind {
      case .needs:
        Image(systemName: "exclamationmark.circle.fill").symbolRenderingMode(.palette)
          .foregroundStyle(Color.brand, Color.ink)
      case .failed: Image(systemName: "xmark.octagon.fill").foregroundStyle(Color.bad)
      case .working: Image(systemName: "play.circle.fill").foregroundStyle(Color.run)
      case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.ok)
      case .stopped: Image(systemName: "stop.circle")
      case .off: Image(systemName: "circle.slash")
      }
    }
    .font(.system(size: size, weight: .semibold)).accessibilityHidden(true)
  }
  private typealias Group = SwiftUI.Group
}

struct ToolLogo: View {
  let cli: String
  var size: CGFloat = 28
  var body: some View {
    Image(toolNames[cli] == nil ? "tool-shell" : "tool-\(cli)").resizable().frame(width: size, height: size)
      .accessibilityLabel(toolName(cli))
  }
}

struct MachineIcon: View {
  let kind: MachineKind
  var size: CGFloat = 17
  var body: some View {
    Image("machine-\(kind.rawValue)").resizable().frame(width: size * 1.2, height: size).accessibilityHidden(true)
  }
}

/// The tile of a project: its color and pattern, with letters, an icon or a picture.
struct TileFace: View {
  let look: ProjectLook
  var size: CGFloat = 38
  /// Without it, a project with a picture shows its letters.
  var image: UIImage?
  var body: some View {
    ZStack {
      Color(hex: UInt32(look.color.dropFirst(), radix: 16) ?? 0x4a5060)
      if look.kind == "image", let image {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Image("pattern-\((0..<8).contains(look.pattern) ? look.pattern : 0)").resizable().foregroundStyle(.white)
          .opacity(0.18)
        if look.kind == "icon", let icon = UIImage(named: "project-\(look.icon)") {
          Image(uiImage: icon).renderingMode(.template).resizable().foregroundStyle(.white).padding(size * 0.16)
        } else {
          Text(look.text).font(.system(size: size * 0.44, weight: .heavy)).foregroundStyle(.white).lineLimit(1)
            .minimumScaleFactor(0.5)
        }
      }
    }
    .frame(width: size, height: size).clipShape(.rect(cornerRadius: size * 0.22)).accessibilityHidden(true)
  }
}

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
