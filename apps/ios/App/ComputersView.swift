import AgenticPaneKit
import SwiftUI

/// Every computer of the account, and the way out. Asking for access is on the grid.
struct ComputersView: View {
  let fleet: Fleet
  @Environment(\.dismiss) private var dismiss
  @State private var leaving = false
  @State private var deleting = false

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
          Button("Delete account", role: .destructive) { deleting = true }
        }
      }
      .refreshable { await fleet.refresh() }
      .navigationTitle("Computers").navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
      .navigationDestination(isPresented: $deleting) { DeleteAccountView(fleet: fleet) }
    }
  }
}

/// Apple asks for this in every app with accounts. The password shows that it is the person.
private struct DeleteAccountView: View {
  let fleet: Fleet
  @State private var password = ""
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    Form {
      Section {
        Text(
          "This removes your name, email, sign-ins and list of computers from our server. Your devices lose their access at once. Your projects and agents stay on your computers. You cannot undo this."
        )
      }
      Section {
        SecureField("Your password", text: $password).textContentType(.password)
      } footer: {
        if let error { Text(error).foregroundStyle(.red) }
      }
      Section {
        Button(role: .destructive) {
          busy = true
          error = nil
          Task {
            do { try await fleet.deleteAccount(password: password) } catch { self.error = error.localizedDescription }
            busy = false
          }
        } label: {
          HStack {
            Text("Delete account")
            if busy { Spacer(); ProgressView() }
          }
        }
        .disabled(busy || password.isEmpty)
      }
    }
    .navigationTitle("Delete account").navigationBarTitleDisplayMode(.inline)
  }
}
