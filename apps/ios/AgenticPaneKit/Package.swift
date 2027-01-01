// swift-tools-version: 6.0
import PackageDescription

// What the iPhone, iPad and Watch apps share. It has no screens and no other packages.
let package = Package(
  name: "AgenticPaneKit",
  platforms: [.iOS(.v18), .watchOS(.v11), .macOS(.v15)],
  products: [.library(name: "AgenticPaneKit", targets: ["AgenticPaneKit"])],
  targets: [
    .target(name: "AgenticPaneKit"),
    .testTarget(name: "AgenticPaneKitTests", dependencies: ["AgenticPaneKit"], resources: [.copy("Fixtures")]),
  ]
)
