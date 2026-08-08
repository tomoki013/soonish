/**
 * 差分同期(設計書 §3.3)。
 *
 * カーソルは (updated_at, id) の複合。updated_at だけだと同一ミリ秒の行を
 * 取りこぼす/重複させるため。tombstone(deleted_at)も返し、クライアントは
 * それを見てローカルから消す。
 */
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { CollectionRepo, toCollectionDto } from "../repos/collection-repo.js";
import { SavedItemRepo, toSavedItemDto } from "../repos/saved-item-repo.js";
import type { SyncResult } from "../types.js";

export interface SyncCursor {
  updatedAt: Date;
  id: string;
}

const CURSOR_SEPARATOR = "|";

/**
 * 「まだ何も同期していない」を表す id。
 *
 * **空文字にしてはいけない。** カーソルは `id > ?` の比較に使われ、
 * uuid 列に空文字を渡すと Postgres が `invalid input syntax for type uuid` で
 * 落ちる。1 度でも空のカーソルを返すと、クライアントはそれを保存して送り返すので、
 * **以降の同期がすべて 500 になる**(実際に本番で踏んだ)。
 * すべてゼロの UUID なら比較として成立し、どの行より小さい。
 */
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";

export function encodeCursor(cursor: SyncCursor): string {
  return `${cursor.updatedAt.toISOString()}${CURSOR_SEPARATOR}${cursor.id}`;
}

export function decodeCursor(raw: string | undefined): SyncCursor | null {
  if (!raw) return null;
  const separatorIndex = raw.lastIndexOf(CURSOR_SEPARATOR);
  // 区切りが無い場合は ISO 日時のみとみなす(初回同期や手打ちを許容)
  const isoPart = separatorIndex === -1 ? raw : raw.slice(0, separatorIndex);
  const rawId = separatorIndex === -1 ? "" : raw.slice(separatorIndex + 1);
  // 古いクライアントが空 id のカーソルを持っている可能性がある。ここで吸収する
  const idPart = rawId === "" ? ZERO_UUID : rawId;

  const updatedAt = new Date(isoPart);
  if (Number.isNaN(updatedAt.getTime())) {
    throw new AppError("invalid_request", `不正な同期カーソルです: ${raw}`);
  }
  return { updatedAt, id: idPart };
}

export class SyncService {
  constructor(private readonly db: Database) {}

  async pull(userId: string, since: string | undefined, limit: number): Promise<SyncResult> {
    const cursor = decodeCursor(since);

    const itemRepo = new SavedItemRepo(this.db, userId);
    const collectionRepo = new CollectionRepo(this.db, userId);

    const [itemRows, collectionRows] = await Promise.all([
      itemRepo.listChangedSince(cursor, limit),
      collectionRepo.listChangedSince(cursor, limit),
    ]);

    // 両方のストリームで最も進んでいない位置を次のカーソルにする。
    // 片方だけ進めると、もう片方の未取得分を飛ばしてしまう。
    const lastItem = itemRows.at(-1);
    const lastCollection = collectionRows.at(-1);
    const itemsExhausted = itemRows.length < limit;
    const collectionsExhausted = collectionRows.length < limit;

    const candidates: SyncCursor[] = [];
    if (!itemsExhausted && lastItem) {
      candidates.push({ updatedAt: lastItem.updatedAt, id: lastItem.id });
    }
    if (!collectionsExhausted && lastCollection) {
      candidates.push({ updatedAt: lastCollection.updatedAt, id: lastCollection.id });
    }

    const hasMore = candidates.length > 0;
    let nextCursor: SyncCursor;

    if (hasMore) {
      // まだ続きがある側の最小位置まで進める
      nextCursor = candidates.reduce((min, c) =>
        c.updatedAt < min.updatedAt || (c.updatedAt.getTime() === min.updatedAt.getTime() && c.id < min.id)
          ? c
          : min,
      );
    } else {
      // 全部取り切った。最大位置(なければ既存カーソル)を返す
      const all = [lastItem, lastCollection].filter((r): r is NonNullable<typeof r> => Boolean(r));
      nextCursor =
        all.length > 0
          ? all.reduce(
              (max, r) =>
                r.updatedAt > max.updatedAt ||
                (r.updatedAt.getTime() === max.updatedAt.getTime() && r.id > max.id)
                  ? { updatedAt: r.updatedAt, id: r.id }
                  : max,
              { updatedAt: all[0]!.updatedAt, id: all[0]!.id },
            )
          : (cursor ?? { updatedAt: new Date(0), id: ZERO_UUID });
    }

    return {
      items: itemRows.map(toSavedItemDto),
      // 件数を載せないとアプリ側が常に 0 件と表示する(ローカルは同期の内容だけを見る)。
      // smart は都度評価なので、この値は「同期した時点の件数」であることに注意
      collections: await this.withCounts(userId, collectionRows),
      cursor: encodeCursor(nextCursor),
      hasMore,
    };
  }

  /** 差分に出てきたコレクションにだけ件数を付ける */
  private async withCounts(
    userId: string,
    rows: { id: string }[],
  ): Promise<SyncResult["collections"]> {
    if (rows.length === 0) return [];

    const counted = await new CollectionRepo(this.db, userId).listWithCounts();
    const byId = new Map(counted.map((dto) => [dto.id, dto.itemCount]));

    return (rows as Parameters<typeof toCollectionDto>[0][]).map((row) =>
      toCollectionDto(row, byId.get(row.id) ?? 0),
    );
  }
}
