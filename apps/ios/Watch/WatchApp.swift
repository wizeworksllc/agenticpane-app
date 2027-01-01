/// What needs the person, on the wrist, with Yes and No.
import AgenticPaneKit
import SwiftUI

@main
struct WatchApp: App {
  @State private var side = WatchSide()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      NavigationStack { BoardView(side: side) }
        .onChange(of: phase, initial: true) { if phase == .active { side.begin() } else { side.end() } }
    }
  }
}
