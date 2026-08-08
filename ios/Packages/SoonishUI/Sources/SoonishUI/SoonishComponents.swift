import SwiftUI

// MARK: - カード
//
// 設計書 §3.5 のとおり、カードは Liquid Glass にしない。
// ガラスは「コンテンツの上に浮く操作要素」の記号として予約し、
// 保存物のカードは不透明な面 + やわらかい影で表す(モック準拠)。

public struct SoonishCardModifier: ViewModifier {
    private let padding: CGFloat

    public init(padding: CGFloat = SoonishSpacing.lg) {
        self.padding = padding
    }

    public func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(SoonishColor.surface, in: .rect(cornerRadius: SoonishRadius.card))
            .shadow(color: .black.opacity(0.05), radius: 8, x: 0, y: 2)
    }
}

extension View {
    /// 保存アイテム・コレクション・設定セクションの共通カード面
    public func soonishCard(padding: CGFloat = SoonishSpacing.lg) -> some View {
        modifier(SoonishCardModifier(padding: padding))
    }
}

// MARK: - Intent チップ

/// 「行きたい」「参考」などの intent 表示。選択可能な場合は `isSelected` を使う。
public struct IntentChip: View {
    private let label: String
    private let isSelected: Bool

    public init(_ label: String, isSelected: Bool = false) {
        self.label = label
        self.isSelected = isSelected
    }

    public var body: some View {
        Text(label)
            .font(SoonishFont.chip)
            .foregroundStyle(isSelected ? SoonishColor.accentDeep : SoonishColor.textSecondary)
            .padding(.horizontal, SoonishSpacing.md)
            .padding(.vertical, SoonishSpacing.xs + 2)
            .background(
                isSelected ? SoonishColor.sage : SoonishColor.surfaceMuted,
                in: .rect(cornerRadius: SoonishRadius.chip)
            )
    }
}

// MARK: - 「相談」CTA

/// Soonish → AI への導線。アプリ内で唯一 Liquid Glass を明示的に使う要素。
///
/// 設計書 §3.5: カスタムガラスは相談系 CTA に限定する。AI らしさ(sparkle・ロボット)は
/// 出さず、葉のマークと「相談」という言葉で表現する(Brief §3)。
public struct ConsultButton: View {
    private let title: String
    private let action: () -> Void

    public init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Label(title, systemImage: "leaf")
                .font(SoonishFont.cardTitle)
                .frame(maxWidth: .infinity)
                .padding(.vertical, SoonishSpacing.md)
        }
        .buttonStyle(.glassProminent)
        .tint(SoonishColor.accent)
    }
}

// MARK: - プレースホルダ
//
// M0 の骨格用。各画面の実装が入り次第、順次置き換える。

public struct ScreenPlaceholder: View {
    private let title: String
    private let message: String

    public init(title: String, message: String) {
        self.title = title
        self.message = message
    }

    public var body: some View {
        VStack(spacing: SoonishSpacing.sm) {
            Image(systemName: "leaf")
                .font(.largeTitle)
                .foregroundStyle(SoonishColor.sage)
            Text(title)
                .font(SoonishFont.sectionTitle)
                .foregroundStyle(SoonishColor.textPrimary)
            Text(message)
                .font(SoonishFont.caption)
                .foregroundStyle(SoonishColor.textSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(SoonishSpacing.xl)
    }
}

// MARK: - シートの閉じる / 決める
//
// 画面ごとに「閉じる」「やめる」「キャンセル」と文言が割れていたので、
// **バツ = やめる / チェック = 決める** に統一する。
// 読み上げには言葉が要るので、アイコンにしてもラベルは必ず残す。

/// やめる側。押しても何も変わらないことを、バツの一貫性で伝える
public struct DismissButton: View {
    private let label: String
    private let action: () -> Void

    public init(_ label: String = "閉じる", action: @escaping () -> Void) {
        self.label = label
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Image(systemName: "xmark")
                .font(.body.weight(.medium))
        }
        .tint(SoonishColor.textSecondary)
        .accessibilityLabel(label)
    }
}

/// 決める側。バツと対になる位置に置く
public struct ConfirmButton: View {
    private let label: String
    private let action: () -> Void

    public init(_ label: String = "決定", action: @escaping () -> Void) {
        self.label = label
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Image(systemName: "checkmark")
                .font(.body.weight(.semibold))
        }
        .tint(SoonishColor.accent)
        .accessibilityLabel(label)
    }
}

