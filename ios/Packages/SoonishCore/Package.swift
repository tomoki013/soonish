// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "SoonishCore",
    // macOS も宣言しているのは、CI とローカルで `swift test` を
    // シミュレータ起動なしに走らせるため(このパッケージは UIKit に依存しない)。
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "SoonishCore", targets: ["SoonishCore"])
    ],
    targets: [
        .target(name: "SoonishCore"),
        .testTarget(name: "SoonishCoreTests", dependencies: ["SoonishCore"]),
    ]
)
