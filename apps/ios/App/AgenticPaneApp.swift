import AgenticPaneKit
import SwiftUI

@main
struct AgenticPaneApp: App {
  @UIApplicationDelegateAdaptor private var system: AppDelegate
  @State private var fleet: Fleet
  @Environment(\.scenePhase) private var phase

  init() {
    let fleet = Self.makeFleet()
    _fleet = State(initialValue: fleet)
    // Here and not on the first screen: for the Watch, the system starts the app without one.
    PhoneSide.shared.begin(fleet)
  }

  var body: some Scene {
    WindowGroup {
      Group {
        #if DEBUG
          if ProcessInfo.processInfo.environment["AP_SAMPLE"] != nil {
            FleetView(fleet: fleet, sample: StoreSample.on ? StoreSample.live.machines : Sample.machines())
          } else {
            first
          }
        #else
          first
        #endif
      }
      .onChange(of: phase, initial: true) {
        // The system cuts the lines of an app that is not on the screen. `inactive` is only a moment.
        if phase == .active {
          fleet.start()
          Alerts.shared.begin(fleet)
          Task { await Alerts.shared.look() }
        }
        if phase == .background { PhoneSide.shared.left() }
      }
      // Apple must not pass on anything for somebody who signed out, also when our server did not hear it.
      .onChange(of: fleet.signedIn) { _, now in
        if now { Task { await Alerts.shared.look() } } else { UIApplication.shared.unregisterForRemoteNotifications() }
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
      // XCTest waits a minute at each tap for the end of an animation that the iPad simulator never reports.
      if ProcessInfo.processInfo.environment["AP_SERVER"] != nil { UIView.setAnimationsEnabled(false) }
      // Only the tests use another server. They also start as a new device each time.
      var env = ProcessInfo.processInfo.environment
      // The Watch starts this app without these, so its test lets us write them down.
      if env["AP_KEEP"] != nil { UserDefaults.standard.set(env.filter { $0.key.hasPrefix("AP_") }, forKey: "test") }
      if env["AP_SERVER"] == nil, let kept = UserDefaults.standard.dictionary(forKey: "test") as? [String: String] {
        env = kept
      }
      if let s = env["AP_SERVER"].flatMap(URL.init(string:)) {
        server = s
        service += ".test." + (env["AP_TEST"] ?? "one")
        if let u = env["AP_RELAY"].flatMap(URL.init(string:)) { PhoneSide.shared.begin(through: u) }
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
