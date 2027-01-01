import AgenticPaneKit
import SwiftUI

/// Every computer of the account, and the way out. Asking for access is on the grid.
struct ComputersView: View {
  let fleet: Fleet
  @Environment(\.dismiss) private var dismiss
  @State private var leaving = false

  var body: some View {
    NavigationStack {
      List {
        Section {
          ForEach(fleet.links) { l in
            let m = l.machine
            HStack(spacing: 14) {
              MachineIcon(kind: m.kind, size: 24)
              VStack(alignment: .leading) {
                Text(m.name).bold()
                Text(m.status.words.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Connected")
                  .font(.subheadline).foregroundStyle(.secondary)
              }
            }
            .accessibilityElement(children: .combine)
          }
        } footer: {
          Text("To add a computer, open AgenticPane there, then Settings, Remote access, and sign in.")
        }
        AlertsSection(fleet: fleet)
        Section {
          Button("Sign out", role: .destructive) { leaving = true }
            .confirmationDialog("Sign out on this \(thisDevice)?", isPresented: $leaving, titleVisibility: .visible) {
              Button("Sign out", role: .destructive) { Task { await fleet.signOut() } }
            }
        }
      }
      .refreshable { await fleet.refresh() }
      .navigationTitle("Computers").navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
  }
}
