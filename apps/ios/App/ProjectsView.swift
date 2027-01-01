/// The projects: their names, their looks, and the folder of each one on each computer.
import AgenticPaneKit
import PhotosUI
import SwiftUI

struct ProjectsView: View {
  let machines: [Machine]
  let items: [Item]
  let make: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var editing: Project?

  var body: some View {
    let projects = Grid.projects(machines)
    NavigationStack {
      List {
        if projects.isEmpty { Text("No projects yet.").foregroundStyle(Color.soft) }
        ForEach(projects) { p in
          Button { editing = p } label: {
            HStack(spacing: 12) {
              ProjectTile(project: p, size: 44)
              VStack(alignment: .leading) {
                Text(p.name).font(.headline)
                let n = items.count { $0.project.id == p.id }
                let at = p.at.compactMap { x in machines.first { $0.id == x.machine }?.name }
                Text("\(at.joined(separator: ", ")) · \(n) agent\(n == 1 ? "" : "s")").font(.subheadline)
                  .foregroundStyle(Color.soft)
              }
              Spacer()
              Text("Edit").foregroundStyle(Color.soft)
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain).accessibilityLabel("Edit \(p.name)")
        }
      }
      .navigationTitle("Projects").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
        ToolbarItem(placement: .primaryAction) { Button("New project", systemImage: "plus", action: make) }
      }
      .sheet(item: $editing) { EditProjectView(project: $0, machines: machines) }
    }
  }
}

struct EditProjectView: View {
  /// The project of the moment that the window opened. A new name must not lose it halfway.
  @State private var p: Project
  let machines: [Machine]
  @State private var name: String
  @State private var look: ProjectLook
  @State private var paths: [String: String] = [:]
  /// Computers that Save leaves as they are.
  @State private var skip: Set<String> = []
  @State private var chosen: UIImage?
  @State private var photo: PhotosPickerItem?
  @State private var busy = false
  @State private var errors: [String] = []
  @Environment(\.dismiss) private var dismiss
  @Environment(\.fleet) private var fleet
  @Environment(Pictures.self) private var pictures

  init(project: Project, machines: [Machine]) {
    _p = State(initialValue: project)
    _name = State(initialValue: project.name)
    _look = State(initialValue: project.look)
    self.machines = machines
  }

  private struct At: Identifiable {
    let id: String
    let machine: Machine
    let workspace: Workspace
    var may: Bool { machine.status == .ready && machine.rights?.start == true }
    var move: Bool { may && machine.rights?.type == true }
  }
  private var at: [At] {
    p.at.compactMap { x in
      machines.first { $0.id == x.machine }.map { m in
        At(id: "\(m.id) \(x.workspace.id)", machine: m,
          workspace: m.state?.workspaces.first { $0.id == x.workspace.id } ?? x.workspace)
      }
    }
  }
  private func path(_ x: At) -> String {
    (paths[x.id] ?? x.workspace.path ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  }
  private var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private static let icons = [
    "book", "card", "cart", "data", "flask", "game", "globe", "lens", "lock", "phone", "pulse", "search",
  ]

  var body: some View {
    let saves = at.filter { $0.may && !skip.contains($0.id) }
    let picture = chosen ?? look.image.flatMap(pictures.picture)
    NavigationStack {
      Form {
        Section {
          HStack(spacing: 14) {
            if look.kind == "image", let chosen {
              Image(uiImage: chosen).resizable().scaledToFill().frame(width: 72, height: 72).clipShape(.rect(cornerRadius: 16))
            } else {
              ProjectTile(project: shown, size: 72)
            }
            TextField("Name", text: $name).font(.title3.bold()).onChange(of: name) { was, now in
              // Letters that came from the name follow it.
              if look.text == ProjectLook.letters(was), !title.isEmpty { look.text = ProjectLook.letters(now) }
            }
          }
        } footer: { Text("It looks the same on all your devices.") }
        Section("Color") {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 44))], spacing: 10) {
            ForEach(ProjectLook.hues, id: \.self) { h in
              Button { look.color = h } label: {
                RoundedRectangle(cornerRadius: 10).fill(Color(hex: UInt32(h.dropFirst(), radix: 16) ?? 0)).frame(height: 44)
                  .overlay { if look.color == h { Image(systemName: "checkmark").font(.headline).foregroundStyle(.white) } }
              }
              .buttonStyle(.plain).accessibilityLabel("Color \(h)").accessibilityAddTraits(look.color == h ? .isSelected : [])
            }
            ColorPicker("Another color", selection: anyColor, supportsOpacity: false).labelsHidden()
              .accessibilityLabel("Another color")
          }
        }
        Section("Picture") {
          Picker("Picture", selection: $look.kind) {
            Text("Letters").tag("letters")
            Text("Icon").tag("icon")
            Text("Image").tag("image")
          }
          .pickerStyle(.segmented)
          if look.kind == "letters" {
            TextField("Letters", text: $look.text).textInputAutocapitalization(.characters)
              .onChange(of: look.text) { _, t in if t.count > 2 || t != t.uppercased() { look.text = String(t.uppercased().prefix(2)) } }
          } else if look.kind == "icon" {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 48))], spacing: 10) {
              ForEach(Self.icons, id: \.self) { k in
                Button { look.icon = k } label: {
                  Image("project-\(k)").renderingMode(.template).resizable().padding(10).frame(width: 48, height: 48)
                    .background(Color.raised, in: .rect(cornerRadius: 10))
                    .overlay { if look.icon == k { RoundedRectangle(cornerRadius: 10).stroke(Color.primary, lineWidth: 2) } }
                }
                .buttonStyle(.plain).accessibilityLabel(k).accessibilityAddTraits(look.icon == k ? .isSelected : [])
              }
            }
          } else {
            PhotosPicker("Choose an image", selection: $photo, matching: .images)
          }
        }
        Section {
          ForEach(at) { x in
            VStack(alignment: .leading) {
              if at.count > 1 {
                Toggle(
                  x.machine.name,
                  isOn: Binding(
                    get: { x.may && !skip.contains(x.id) },
                    set: { if $0 { skip.remove(x.id) } else { skip.insert(x.id) } })
                ).disabled(!x.may)
              } else {
                Text(x.machine.name).font(.headline)
              }
              TextField("Folder on \(x.machine.name)", text: Binding(get: { paths[x.id] ?? x.workspace.path ?? "" }, set: { paths[x.id] = $0 }))
                .font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                .disabled(!x.move || skip.contains(x.id)).foregroundStyle(x.move ? .primary : Color.soft)
              if !x.may {
                Text("Not connected, or this device may not start agents there. It keeps its old name and look there.")
                  .font(.footnote).foregroundStyle(Color.soft)
              }
            }
          }
        } header: { Text("Computers and folders") } footer: {
          Text(
            "AgenticPane does not move files: move or rename the folder yourself first. Agents that work there now keep the old folder."
          )
        }
        ForEach(errors, id: \.self) { Text($0).foregroundStyle(Color.bad) }
      }
      .disabled(busy).navigationTitle("Edit project").navigationBarTitleDisplayMode(.inline)
      .interactiveDismissDisabled(busy)
      .onChange(of: photo) { _, new in
        Task {
          guard let data = try? await new?.loadTransferable(type: Data.self), let small = Self.small(data) else {
            if new != nil { errors = ["This picture cannot be read."] }
            return
          }
          (chosen, errors) = (small, [])
        }
      }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") { save(saves) }
            .disabled(busy || title.isEmpty || saves.isEmpty || (look.kind == "image" && picture == nil))
        }
      }
    }
  }

  private var shown: Project {
    var x = p
    x.look = look
    return x
  }
  private var anyColor: Binding<Color> {
    Binding {
      Color(hex: UInt32(look.color.dropFirst(), radix: 16) ?? 0)
    } set: { c in
      var (r, g, b): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
      UIColor(c).getRed(&r, green: &g, blue: &b, alpha: nil)
      func part(_ v: CGFloat) -> Int { Int((min(1, max(0, v)) * 255).rounded()) }
      look.color = String(format: "#%02x%02x%02x", part(r), part(g), part(b))
    }
  }
  /// Any picture becomes a small square one here, so that nothing big goes to the computers.
  private static func small(_ data: Data) -> UIImage? {
    guard let i = UIImage(data: data), i.size.width > 0, i.size.height > 0 else { return nil }
    let f = UIGraphicsImageRendererFormat()
    f.scale = 1
    let k = 128 / min(i.size.width, i.size.height)
    let s = CGSize(width: i.size.width * k, height: i.size.height * k)
    return UIGraphicsImageRenderer(size: CGSize(width: 128, height: 128), format: f).image { _ in
      i.draw(in: CGRect(x: (128 - s.width) / 2, y: (128 - s.height) / 2, width: s.width, height: s.height))
    }
  }

  private func save(_ saves: [At]) {
    busy = true
    errors = []
    var args: [String: JSON] = [
      "name": .string(title),
      "look": .object([
        "color": .string(look.color), "pattern": .int(look.pattern), "kind": .string(look.kind),
        "text": .string(look.text), "icon": .string(look.icon),
      ]),
    ]
    if look.kind == "image", let png = (chosen ?? look.image.flatMap(pictures.picture))?.pngData() {
      args["image"] = .object(["type": "image/png", "data": .string(png.base64EncodedString())])
    }
    Task {
      for x in saves {
        do {
          guard let link = fleet?.links.first(where: { $0.id == x.machine.id }) else { throw LineError("Not connected.") }
          args["id"] = .string(x.workspace.id)
          _ = try await link.call("project.edit", args, as: Workspace.self)
          // After the name, so that a wrong folder does not lose the rest.
          if path(x) != x.workspace.path, !path(x).isEmpty {
            _ = try await link.call(
              "project.folder", ["id": .string(x.workspace.id), "folder": .string(path(x))], as: Workspace.self)
          }
        } catch { errors.append("\(x.machine.name): \(why(error))") }
      }
      busy = false
      if errors.isEmpty { dismiss() }
    }
  }
}
