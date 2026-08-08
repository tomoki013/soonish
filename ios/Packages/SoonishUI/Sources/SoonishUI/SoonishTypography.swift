import SwiftUI

/// タイポグラフィのトークン。
///
/// モックは見出しにセリフ体、本文にサンセリフを使う。Dynamic Type に追従させるため
/// 固定サイズではなく `Font.TextStyle` ベースで定義する。
public enum SoonishFont {
    /// 画面タイトル(「プロフィール」など)。セリフ
    public static let screenTitle = Font.system(.largeTitle, design: .serif).weight(.regular)
    /// セクション見出し(「最近の保存」など)
    public static let sectionTitle = Font.system(.headline, design: .default).weight(.semibold)
    /// カードのタイトル
    public static let cardTitle = Font.system(.subheadline).weight(.semibold)
    /// 本文
    public static let body = Font.system(.body)
    /// 補助説明
    public static let caption = Font.system(.footnote)
    /// intent チップ
    public static let chip = Font.system(.caption).weight(.medium)
}

/// 余白・角丸のトークン。4pt グリッド
public enum SoonishSpacing {
    public static let xs: CGFloat = 4
    public static let sm: CGFloat = 8
    public static let md: CGFloat = 12
    public static let lg: CGFloat = 16
    public static let xl: CGFloat = 24
    public static let xxl: CGFloat = 32
    /// 画面左右の標準余白
    public static let screenMargin: CGFloat = 16
}

public enum SoonishRadius {
    public static let chip: CGFloat = 999
    public static let card: CGFloat = 16
    public static let sheet: CGFloat = 24
    public static let button: CGFloat = 999
}
