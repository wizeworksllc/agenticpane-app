/// Pictures of projects. They live on the computers, and each is asked for once.
import AgenticPaneKit
import SwiftUI

@MainActor @Observable final class Pictures {
  private var have: [String: UIImage] = [:]
  @ObservationIgnored private var asked: Set<String> = []

  func picture(_ hash: String) -> UIImage? { have[hash] }
  func fetch(_ p: Project, from fleet: Fleet?) async {
    guard p.look.kind == "image", let hash = p.look.image, have[hash] == nil, !asked.contains(hash) else { return }
    asked.insert(hash)
    defer { asked.remove(hash) }
    for x in p.at where x.workspace.look?.image == hash {
      guard let link = fleet?.links.first(where: { $0.id == x.machine && $0.status == .ready }),
        let i = try? await link.call("project.image", ["id": .string(x.workspace.id)], as: ProjectImage?.self),
        ["image/png", "image/jpeg", "image/webp"].contains(i.type), i.data.count < 4_000_000,
        let data = Data(base64Encoded: i.data),
        // Small, whatever the computer sent.
        let small = await UIImage(data: data)?.byPreparingThumbnail(ofSize: CGSize(width: 176, height: 176))
      else { continue }
      have[hash] = small
      return
    }
  }
}

struct ProjectTile: View {
  let project: Project
  var size: CGFloat = 38
  @Environment(Pictures.self) private var pictures
  @Environment(\.fleet) private var fleet

  var body: some View {
    TileFace(look: project.look, size: size, image: project.look.image.flatMap(pictures.picture))
      // Again when its computer comes back.
      .task(id: "\(project.look.image ?? "") \(ready)") { await pictures.fetch(project, from: fleet) }
  }
  private var ready: Bool {
    guard project.look.kind == "image" else { return false }
    return fleet?.links.contains { l in l.status == .ready && project.at.contains { $0.machine == l.id } } ?? false
  }
}

extension EnvironmentValues {
  @Entry var fleet: Fleet?
}
