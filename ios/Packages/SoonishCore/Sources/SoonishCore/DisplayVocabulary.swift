import Foundation

/// 内部状態 → 表示文言の辞書(設計書 §7.1)。
///
/// DB は `saved / planned / done` の共通 enum しか持たない。「行く予定」「買った」の
/// ような言い回しはここだけで決める。サーバーに表示文言を持たせない理由は、
/// 文言変更のたびにマイグレーションを走らせたくないため。
public struct StatusVocabulary: Sendable, Equatable {
    /// 状態としての表示(例:「行く予定」)
    public let planned: String
    /// 状態としての表示(例:「行った」)
    public let done: String
    /// ボタンの動作としての表示(例:「行く予定にする」)
    public let markPlanned: String
    /// ボタンの動作としての表示(例:「行った」)
    public let markDone: String

    public init(planned: String, done: String, markPlanned: String, markDone: String) {
        self.planned = planned
        self.done = done
        self.markPlanned = markPlanned
        self.markDone = markDone
    }
}

extension ItemType {
    /// この種類に対する状態の言い回し
    public var statusVocabulary: StatusVocabulary {
        switch self {
        case .place:
            StatusVocabulary(
                planned: "行く予定", done: "行った",
                markPlanned: "行く予定にする", markDone: "行った"
            )
        case .product:
            StatusVocabulary(
                planned: "買う予定", done: "買った",
                markPlanned: "買う予定にする", markDone: "買った"
            )
        case .article, .post:
            StatusVocabulary(
                planned: "読む", done: "読んだ",
                markPlanned: "読む予定にする", markDone: "読んだ"
            )
        case .recipe:
            StatusVocabulary(
                planned: "作る予定", done: "作った",
                markPlanned: "作る予定にする", markDone: "作った"
            )
        case .video:
            StatusVocabulary(
                planned: "見る", done: "見た",
                markPlanned: "見る予定にする", markDone: "見た"
            )
        case .url, .image, .text, .idea:
            StatusVocabulary(
                planned: "予定", done: "完了",
                markPlanned: "予定にする", markDone: "完了にする"
            )
        }
    }

    /// 状態バッジに出す文言。saved のときはバッジを出さないので nil
    public func statusLabel(for status: ItemStatus) -> String? {
        switch status {
        case .saved: nil
        case .planned: statusVocabulary.planned
        case .done: statusVocabulary.done
        }
    }

    /// 保存時に提示する intent 候補(設計書 §6)。
    /// 先頭ほど自然な候補。ユーザーに選ばせない前提で、候補は最大 4 件に絞る。
    public var intentCandidates: [Intent] {
        switch self {
        case .place:
            [.wantToGo, .dateCandidate, .travelCandidate, .reference]
        case .article, .post:
            [.readLater, .reference, .study, .other]
        case .product:
            [.wantToBuy, .compare, .giftCandidate, .designReference]
        case .recipe:
            [.tryCooking, .reference, .readLater, .other]
        case .video:
            [.readLater, .reference, .study, .other]
        case .image:
            [.designReference, .reference, .wantToGo, .other]
        case .url, .text, .idea:
            [.wantToGo, .reference, .readLater, .other]
        }
    }
}

extension Intent {
    /// チップに出す文言。モックの共有画面(行きたい / 参考 / あとで読む / 気になる)に準拠
    public var label: String {
        switch self {
        case .wantToGo: "行きたい"
        case .dateCandidate: "デート候補"
        case .travelCandidate: "旅行候補"
        case .readLater: "あとで読む"
        case .study: "勉強したい"
        case .reference: "参考"
        case .wantToBuy: "欲しい"
        case .compare: "比較したい"
        case .giftCandidate: "ギフト候補"
        case .designReference: "デザイン参考"
        case .tryCooking: "作りたい"
        case .other: "気になる"
        }
    }
}

extension Outcome {
    /// done 後に 1 タップで選ぶ感想
    public var label: String {
        switch self {
        case .loved: "大好き"
        case .good: "よかった"
        case .ok: "普通"
        case .notForMe: "合わなかった"
        }
    }
}
