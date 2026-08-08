/**
 * ScopedRepo — ユーザーデータ分離の強制点(設計書 §4, §14)。
 *
 * Soonish は個人 Context Layer であり、他人のデータが 1 行でも混ざることは
 * 最も重大な障害。そのため「user_id を書き忘れる」余地をコードから消す:
 *
 *   - DB アクセスは必ずこのクラス経由(直接 db.select() を書かない)
 *   - owned() / alive() が user_id 条件を必ず AND する
 *   - Postgres 側の RLS が二重の防壁(アプリのバグを DB が受け止める)
 *
 * 「userId を引数で受け取る関数」ではなく「userId を閉じ込めたオブジェクト」に
 * しているのは、呼び出し側が userId を取り違えても型で気づけないためである。
 */
import { and, eq, isNull, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { Database } from "@soonish/db";

/** user_id を持つテーブル(構造的に判定する) */
export interface UserScopedTable {
  userId: PgColumn;
}

/** tombstone 方式でソフトデリートするテーブル */
export interface SoftDeletableTable extends UserScopedTable {
  deletedAt: PgColumn;
}

export class ScopedRepo {
  constructor(
    protected readonly db: Database,
    readonly userId: string,
  ) {
    if (!userId) {
      throw new Error("ScopedRepo requires a userId");
    }
  }

  /**
   * このユーザーが所有する行に限定する条件。
   * 追加条件は AND される。user_id 条件は決して外せない。
   */
  owned(table: UserScopedTable, ...conditions: (SQL | undefined)[]): SQL {
    const scoped = and(eq(table.userId, this.userId), ...conditions);
    // and() は条件が空だと undefined を返しうるが、user_id が常にあるので実際には起きない
    if (!scoped) throw new Error("unreachable: owned() produced an empty condition");
    return scoped;
  }

  /** owned() に加えて、削除済み(tombstone)を除外する */
  alive(table: SoftDeletableTable, ...conditions: (SQL | undefined)[]): SQL {
    return this.owned(table, isNull(table.deletedAt), ...conditions);
  }
}
