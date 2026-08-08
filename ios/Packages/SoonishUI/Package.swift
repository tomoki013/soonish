// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "SoonishUI",
    platforms: [.iOS(.v26)],
    products: [
        .library(name: "SoonishUI", targets: ["SoonishUI"])
    ],
    targets: [
        .target(name: "SoonishUI")
    ]
)
