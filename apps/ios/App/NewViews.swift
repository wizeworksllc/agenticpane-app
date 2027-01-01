/// Starts an agent, or makes a project, on any of your computers.
import AgenticPaneKit
import SwiftUI

private let old = "Update AgenticPane on that computer to do this from here."
func why(_ e: Error) -> String { e.localizedDescription.contains("not allowed to do that") ? old : e.localizedDescription }

private struct MachinePicker: View {
  let machines: [Machine]
  @Binding var machine: String?
  var body: some View {
    Section("Computer") {
      ForEach(machines) { m in
        Button { machine = m.id } label: {
          HStack(spacing: 12) {
            MachineIcon(kind: m.kind, size: 22)
            VStack(alignment: .leading) {
              Text(m.name).font(.headline)
              let busy = m.state?.agents.count { $0.status == .working || $0.status == .needs } ?? 0
              Text(m.noStart ?? (busy > 0 ? "\(busy) active" : "Free")).font(.subheadline).foregroundStyle(Color.soft)
            }
            Spacer()
            if m.id == machine { Image(systemName: "checkmark").fontWeight(.bold) }
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain).disabled(m.noStart != nil).opacity(m.noStart == nil ? 1 : 0.5)
        .accessibilityAddTraits(m.id == machine ? .isSelected : [])
      }
    }
  }
}

struct NewAgentView: View {
  let machines: [Machine]
  @State var machine: String?
  @State var project: String?
  let started: (String) -> Void
  let make: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.fleet) private var fleet
  @State private var tool: String?
  @State private var task = ""
  @State private var name = ""
  @State private var own = true
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    let m = machines.first { $0.id == machine && $0.noStart == nil } ?? machines.first { $0.noStart == nil }
    let projects = m?.state?.workspaces ?? []
    // Never another project than the picked one: a new one comes a moment later.
    let w = project == nil ? projects.first : projects.first { $0.id == project }
    let tools = (m?.state?.clis ?? []).filter { $0.id != "shell" }
    let t = tools.first { $0.id == tool && $0.found } ?? tools.first { $0.found }
    let words = task.trimmingCharacters(in: .whitespacesAndNewlines)
    NavigationStack {
      Form {
        MachinePicker(
          machines: machines,
          machine: Binding(get: { m?.id }, set: { if $0 != m?.id { (machine, project) = ($0, nil) } }))
        if let m {
          Section("Project") {
            if !projects.isEmpty {
              Picker("Project", selection: Binding(get: { w?.id }, set: { project = $0 })) {
                if w == nil { Text("…").tag(String?.none) }
                ForEach(projects) { p in Text(p.name + (p.branch.map { " (\($0))" } ?? "")).tag(Optional(p.id)) }
              }
            }
            Button("New project", systemImage: "plus") { make(m.id) }
          }
          if let w {
            Section("Tool") {
              ForEach(tools) { x in
                Button { tool = x.id } label: {
                  HStack(spacing: 12) {
                    ToolLogo(cli: x.id, size: 32).accessibilityHidden(true)
                    VStack(alignment: .leading) {
                      Text(x.label).font(.headline)
                      Text(!x.found ? "Not installed" : x.signedIn == false ? "Not signed in" : "Ready")
                        .font(.subheadline).foregroundStyle(Color.soft)
                    }
                    Spacer()
                    if x.id == t?.id { Image(systemName: "checkmark").fontWeight(.bold) }
                  }
                  .contentShape(.rect)
                }
                .buttonStyle(.plain).disabled(!x.found).opacity(x.found ? 1 : 0.5)
                .accessibilityAddTraits(x.id == t?.id ? .isSelected : [])
              }
            }
            Section("Task") {
              TextField("What should it do?", text: $task, axis: .vertical).lineLimit(3...10).accessibilityLabel("Task")
              TextField("Name (optional)", text: $name)
            }
            if w.branch != nil {
              Section {
                Toggle("Work in its own copy", isOn: $own)
              } footer: { Text("A new branch, so your project folder does not change.") }
            }
          }
        } else {
          Text("No computer can start an agent from here now. Each one shows why.")
        }
        if let error { Text(error).foregroundStyle(Color.bad) }
      }
      .navigationTitle("New agent").navigationBarTitleDisplayMode(.inline).disabled(busy)
      #if DEBUG
        .onAppear { if StoreSample.on { task = "Show the trails near me on the map" } }
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Start") {
            guard let m, let w, let t else { return }
            busy = true
            error = nil
            Task {
              do {
                struct Made: Decodable, Sendable { let id: String }
                guard let link = fleet?.links.first(where: { $0.id == m.id }) else { throw LineError("Not connected.") }
                let a = try await link.call(
                  "agent.start",
                  [
                    "workspaceId": .string(w.id), "cli": .string(t.id), "task": .string(words),
                    "title": .string(String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))),
                    "place": .string(own && w.branch != nil ? "worktree" : "project"),
                  ], as: Made.self)
                started("\(m.id) \(a.id)")
              } catch { self.error = why(error) }
              busy = false
            }
          }
          .disabled(busy || m == nil || w == nil || t == nil || words.isEmpty)
        }
      }
    }
  }
}

struct NewProjectView: View {
  private enum How: String, CaseIterable {
    case new, clone, folder
    var words: String {
      switch self {
      case .new: "Empty"
      case .clone: "Repository"
      case .folder: "Already there"
      }
    }
  }
  let machines: [Machine]
  @State var machine: String?
  let done: (String, String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.fleet) private var fleet
  @State private var how = How.new
  @State private var name = ""
  @State private var address = ""
  @State private var place = ""
  @State private var folder = ""
  @State private var offer: ProjectPlaces?
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    let m = machines.first { $0.id == machine && $0.noStart == nil } ?? machines.first { $0.noStart == nil }
    let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let a = address.trimmingCharacters(in: .whitespacesAndNewlines)
    let ok = offer != nil && (how == .new ? !n.isEmpty : how == .clone ? !a.isEmpty : !folder.isEmpty)
    NavigationStack {
      Form {
        MachinePicker(machines: machines, machine: Binding(get: { m?.id }, set: { machine = $0 }))
        Section("Start with") {
          Picker("Start with", selection: $how) { ForEach(How.allCases, id: \.self) { Text($0.words) } }
            .pickerStyle(.segmented)
          if how == .clone {
            TextField("owner/name or https://…", text: $address).keyboardType(.URL).accessibilityLabel("Repository")
          }
          if how != .folder {
            TextField(how == .clone ? "Name (optional)" : "Name", text: $name)
            if let offer { Picker("Folder", selection: $place) { ForEach(offer.places, id: \.self) { Text($0) } } }
          } else if let offer {
            if offer.folders.isEmpty {
              Text("No other git projects are next to the ones that you have.")
            } else {
              Picker("Project", selection: $folder) {
                ForEach(offer.folders, id: \.self) { p in Text(p.split(whereSeparator: { "/\\".contains($0) }).last ?? "") }
              }
              Text(folder).font(.footnote.monospaced()).foregroundStyle(Color.soft)
            }
          }
        }
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        if busy, how == .clone { Text("Copying the repository. A big one can take some minutes.") }
        if let error { Text(error).foregroundStyle(Color.bad) }
      }
      .navigationTitle("New project").navigationBarTitleDisplayMode(.inline).disabled(busy)
      .interactiveDismissDisabled(busy)
      .task(id: m?.id) {
        (offer, error) = (nil, nil)
        guard let link = fleet?.links.first(where: { $0.id == m?.id }) else { return }
        do {
          let o = try await link.call("project.places", as: ProjectPlaces.self)
          (place, folder, offer) = (o.places.first ?? "", o.folders.first ?? "", o)
        } catch is CancellationError {} catch { self.error = why(error) }
      }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(how == .folder ? "Add" : "Create") {
            guard let m else { return }
            busy = true
            error = nil
            var args: [String: JSON] = ["how": .string(how.rawValue)]
            if how == .folder {
              args["folder"] = .string(folder)
            } else {
              args["place"] = .string(place)
              args["name"] = .string(n)
              if how == .clone { args["address"] = .string(a) }
            }
            Task {
              do {
                guard let link = fleet?.links.first(where: { $0.id == m.id }) else { throw LineError("Not connected.") }
                done(m.id, try await link.call("project.add", args, as: Workspace.self).id)
              } catch { self.error = why(error) }
              busy = false
            }
          }
          .disabled(busy || !ok)
        }
      }
    }
  }
}
