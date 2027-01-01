/// "An agent needs you", also when the app is closed. Apple passes it on, so it never says what the agent asks.
import AgenticPaneKit
import SwiftUI
import UserNotifications

@MainActor @Observable
final class Alerts: NSObject {
  static let shared = Alerts()
  /// Nil until the person chose.
  private(set) var wanted: Bool?
  /// The person said no in the settings of the system.
  private(set) var blocked = false
  private(set) var failed: String?
  @ObservationIgnored private var fleet: Fleet?
  private static let name = "alerts" + (ProcessInfo.processInfo.environment["AP_TEST"] ?? "")

  private override init() {
    super.init()
    wanted = UserDefaults.standard.object(forKey: Self.name) as? Bool
  }
  func begin(_ fleet: Fleet) {
    self.fleet = fleet
    UNUserNotificationCenter.current().delegate = self
  }

  /// The app is on the screen: everything in the list is old now. Apple can also give this device a new token.
  func look() async {
    let center = UNUserNotificationCenter.current()
    center.removeAllDeliveredNotifications()
    guard wanted == true, fleet?.signedIn == true else { return }
    blocked = await center.notificationSettings().authorizationStatus == .denied
    if !blocked { UIApplication.shared.registerForRemoteNotifications() }
  }

  func turn(_ on: Bool) async {
    choose(on)
    failed = nil
    guard on else {
      UIApplication.shared.unregisterForRemoteNotifications()
      await fleet?.stopAlerts()
      return
    }
    do { _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) } catch {
      failed = error.localizedDescription
    }
    await look()
  }
  func notNow() { choose(false) }
  private func choose(_ on: Bool) {
    wanted = on
    UserDefaults.standard.set(on, forKey: Self.name)
  }

  func got(_ token: Data) async {
    guard wanted == true else { return }
    do {
      try await fleet?.startAlerts(token: token.map { String(format: "%02x", $0) }.joined(), sandbox: Self.sandbox)
      failed = nil
    } catch { failed = error.localizedDescription }
  }
  func refused(_ e: Error) { failed = "Apple did not give this \(thisDevice) a push address: \(e.localizedDescription)" }

  /// A build from Xcode uses Apple's test server. A build from TestFlight or the App Store has no profile in it.
  private static let sandbox: Bool = {
    #if targetEnvironment(simulator)
      return true
    #else
      guard let at = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let d = try? Data(contentsOf: at)
      else { return false }
      let text = String(decoding: d, as: UTF8.self)
      return text.range(of: #"<key>aps-environment</key>\s*<string>development</string>"#, options: .regularExpression)
        != nil
    #endif
  }()
}

extension Alerts: UNUserNotificationCenterDelegate {
  /// With the app open, the grid shows it already.
  nonisolated func userNotificationCenter(
    _ c: UNUserNotificationCenter, willPresent n: UNNotification
  ) async -> UNNotificationPresentationOptions { [] }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
  func application(_ a: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    Task { await Alerts.shared.got(token) }
  }
  func application(_ a: UIApplication, didFailToRegisterForRemoteNotificationsWithError e: Error) {
    Alerts.shared.refused(e)
  }
}

/// Once, on the grid. Later the switch is under "Your computers".
struct AlertsCard: View {
  let fleet: Fleet
  private let alerts = Alerts.shared
  var body: some View {
    if alerts.wanted == nil, fleet.links.contains(where: { $0.status == .ready }) {
      VStack(alignment: .leading, spacing: 10) {
        Label("Know when an agent needs you", systemImage: "bell.fill").font(.headline)
        Text("This \(thisDevice) can tell you, also when the app is closed. It never shows what the agent asks.")
        HStack {
          Button("Turn on notifications") { Task { await alerts.turn(true) } }
            .buttonStyle(.borderedProminent).foregroundStyle(Color.ink)
          Button("Not now") { alerts.notNow() }.buttonStyle(.bordered).tint(.primary)
        }
        .controlSize(.large)
      }
      .panel().frame(maxWidth: 480)
    }
  }
}

struct AlertsSection: View {
  let fleet: Fleet
  private let alerts = Alerts.shared
  var body: some View {
    Section {
      Toggle(
        "Tell me when an agent needs me",
        isOn: Binding(get: { alerts.wanted == true }, set: { on in Task { await alerts.turn(on) } }))
      if alerts.wanted == true {
        if alerts.blocked {
          Button("Allow notifications in Settings") {
            if let u = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(u) }
          }
        }
        if let f = alerts.failed { Text(f).foregroundStyle(Color.bad) }
        ForEach(fleet.links.filter(\.noAlerts)) { l in
          Text("\(l.name) cannot do this yet. Update AgenticPane there.").foregroundStyle(Color.bad)
        }
      }
    } header: {
      Text("Notifications")
    } footer: {
      Text("A notification names only the computer. Apple passes it on, so it never shows what the agent asks.")
    }
  }
}
