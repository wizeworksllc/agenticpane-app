import AgenticPaneKit
import SwiftUI

@main
struct AgenticPaneApp: App {
  @State private var fleet = Self.makeFleet()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      Group {
        #if DEBUG
          if ProcessInfo.processInfo.environment["AP_SAMPLE"] != nil {
            FleetView(fleet: fleet, sample: Sample.machines())
          } else {
            first
          }
        #else
          first
        #endif
      }
      .onChange(of: phase, initial: true) {
        // The system cuts the lines of an app that is not on the screen. `inactive` is only a moment.
        if phase == .active { fleet.start() }
        if phase == .background { fleet.stop() }
      }
    }
  }

  @ViewBuilder private var first: some View {
    if fleet.signedIn { FleetView(fleet: fleet) } else { SignInView(fleet: fleet) }
  }

  @MainActor private static func makeFleet() -> Fleet {
    var server = Account.server
    var service = "com.agenticpane.app"
    #if DEBUG
      // Only the tests use another server. They also start as a new device each time.
      let env = ProcessInfo.processInfo.environment
      if let s = env["AP_SERVER"].flatMap(URL.init(string:)) {
        server = s
        service += ".test." + (env["AP_TEST"] ?? "one")
      }
    #endif
    let vault = Keychain(service: service)
    // Before the first unlock this flag cannot be read, and a wrong "new install" would throw the keys away.
    if UIApplication.shared.isProtectedDataAvailable, !UserDefaults.standard.bool(forKey: "installed") {
      vault.wipe()
      UserDefaults.standard.set(true, forKey: "installed")
    }
    let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    let agent = "AgenticPane/\(version) (\(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"))"
    return Fleet(account: Account(server: server, vault: vault, agent: agent), vault: vault)
  }
}
