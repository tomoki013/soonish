import Testing
@testable import SoonishCore

@Suite("表示文言の辞書")
struct DisplayVocabularyTests {
    @Test("Brief §7 の言い回しが種類ごとに切り替わる")
    func statusLabelsPerType() {
        #expect(ItemType.place.statusLabel(for: .planned) == "行く予定")
        #expect(ItemType.place.statusLabel(for: .done) == "行った")
        #expect(ItemType.product.statusLabel(for: .planned) == "買う予定")
        #expect(ItemType.product.statusLabel(for: .done) == "買った")
        #expect(ItemType.article.statusLabel(for: .planned) == "読む")
        #expect(ItemType.article.statusLabel(for: .done) == "読んだ")
        #expect(ItemType.recipe.statusLabel(for: .planned) == "作る予定")
        #expect(ItemType.recipe.statusLabel(for: .done) == "作った")
    }

    @Test("saved のときは状態バッジを出さない")
    func savedHasNoBadge() {
        for type in ItemType.allCases {
            #expect(type.statusLabel(for: .saved) == nil)
        }
    }

    @Test("すべての種類に文言があり、空文字がない")
    func vocabularyIsComplete() {
        for type in ItemType.allCases {
            let vocabulary = type.statusVocabulary
            #expect(!vocabulary.planned.isEmpty)
            #expect(!vocabulary.done.isEmpty)
            #expect(!vocabulary.markPlanned.isEmpty)
            #expect(!vocabulary.markDone.isEmpty)
        }
    }

    @Test("intent 候補は 1〜4 件で重複しない")
    func intentCandidatesAreReasonable() {
        for type in ItemType.allCases {
            let candidates = type.intentCandidates
            #expect(!candidates.isEmpty)
            #expect(candidates.count <= 4, "\(type) の候補が多すぎる。選ばせないための上限は 4")
            #expect(Set(candidates).count == candidates.count, "\(type) の候補に重複がある")
        }
    }

    @Test("場所には行きたい系、商品には買いたい系が並ぶ")
    func intentCandidatesMatchType() {
        #expect(ItemType.place.intentCandidates.first == .wantToGo)
        #expect(ItemType.product.intentCandidates.first == .wantToBuy)
        #expect(ItemType.article.intentCandidates.first == .readLater)
        #expect(ItemType.recipe.intentCandidates.first == .tryCooking)
    }

    @Test("intent と outcome のラベルが全ケース埋まっている")
    func labelsAreComplete() {
        for intent in Intent.allCases {
            #expect(!intent.label.isEmpty)
        }
        for outcome in Outcome.allCases {
            #expect(!outcome.label.isEmpty)
        }
    }
}

@Suite("SavedItem")
struct SavedItemTests {
    @Test("サーバーの enum 文字列と一致する")
    func rawValuesMatchServerSchema() {
        #expect(Intent.wantToGo.rawValue == "want_to_go")
        #expect(Intent.designReference.rawValue == "design_reference")
        #expect(Outcome.notForMe.rawValue == "not_for_me")
        #expect(ItemStatus.planned.rawValue == "planned")
        #expect(ItemType.place.rawValue == "place")
    }

    @Test("アーカイブは status と直交する(done のままアーカイブできる)")
    func archiveIsOrthogonalToStatus() {
        var item = SavedItem(type: .place, status: .done)
        #expect(!item.isArchived)
        item.archivedAt = .now
        #expect(item.isArchived)
        #expect(item.status == .done, "アーカイブしても done の記録は失われない")
    }

    @Test("既定は saved で、ユーザー入力は空")
    func defaultsAreEmpty() {
        let item = SavedItem()
        #expect(item.status == .saved)
        #expect(item.userContext.note == nil)
        #expect(item.userContext.intent == nil)
        #expect(item.userContext.outcome == nil)
    }
}
