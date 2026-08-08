import SwiftUI

/// モック(2026-08-08 受領)から抽出したカラートークン。
///
/// - 数値はモックからの目視採寸。ピクセル単位の確定はデザイン確認時に行う。
/// - Brief §3 のとおり、ここに無い色を画面側で直接指定しない。追加が必要なら
///   まずこのファイルにトークンとして足す。
/// - モックはライトのみ。ダークモード配色は未定義のため、v1 は `.light` 固定で出す
///   (RootView の `preferredColorScheme`)。勝手にダーク配色を発明しない。
public enum SoonishColor {
    /// 画面全体の背景。温かみのある生成り
    public static let background = Color(hex: 0xF7F2EC)
    /// カード・シートの面。背景よりわずかに明るい
    public static let surface = Color(hex: 0xFFFDFA)
    /// カード内の一段沈んだ面(メモ欄など)
    public static let surfaceMuted = Color(hex: 0xF2EFE7)

    /// 主要アクセント。「相談」CTA、選択中のタブ、葉のマーク
    public static let accent = Color(hex: 0x5E7A4E)
    /// アクセントの押下・グラデーション下端
    public static let accentDeep = Color(hex: 0x4A6340)
    /// intent チップやアイコン背景に使う淡いセージ
    public static let sage = Color(hex: 0xD9E0CD)
    /// セージよりさらに淡い面(相談カードの地)
    public static let sageSoft = Color(hex: 0xEAEFE3)

    /// 本文・見出し。純黒ではなく緑みのある濃色
    public static let textPrimary = Color(hex: 0x2A3326)
    /// 補助テキスト
    public static let textSecondary = Color(hex: 0x6B7265)
    /// 非活性・プレースホルダ
    public static let textTertiary = Color(hex: 0x9AA093)

    /// 区切り線
    public static let separator = Color(hex: 0xE4DFD5)
    /// ごく控えめな差し色(Brief §3 の soft blue)。多用しない
    public static let softBlue = Color(hex: 0xA9BCC9)
}

extension Color {
    /// 0xRRGGBB からの生成。トークン定義専用で、画面側から直接呼ばない
    fileprivate init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: 1
        )
    }
}
