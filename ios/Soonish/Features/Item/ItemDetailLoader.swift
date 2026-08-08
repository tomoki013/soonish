import SwiftUI
import SwiftData
import SoonishCore
import SoonishUI

/**
 id から詳細画面を開く。

 検索結果とコレクションの中身はサーバー由来(`RemoteSavedItem`)だが、
 詳細画面はローカルの `StoredItem` を編集する。その橋渡しをここでする。

 同期が追いついていない稀なケースでは、黙って何も起きないのではなく
 「まだ届いていない」と伝える。タップして無反応が一番分かりにくい。
 */
struct ItemDetailLoader: View {
    private let itemId: UUID
    @Query private var matches: [StoredItem]

    init(itemId: UUID) {
        self.itemId = itemId
        _matches = Query(filter: #Predicate<StoredItem> { $0.id == itemId })
    }

    var body: some View {
        if let item = matches.first {
            ItemDetailScreen(item: item)
        } else {
            ScreenPlaceholder(
                title: "まだ手元に届いていません",
                message: "同期が終わると開けるようになります。下に引いて更新してみてください。"
            )
            .background(SoonishColor.background)
        }
    }
}
