/**
 * 統合テスト用の DB ヘルパー。
 *
 * DB が無い環境(手元の初回セットアップ前など)でもテストスイート全体が
 * 落ちないように、接続できなければ null を返して呼び出し側でスキップさせる。
 * CI では Postgres を用意するので、スキップされたまま気づかない事故は起きない
 * (CI 側で「スキップ 0 件」を確認する)。
 */
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase, type Database } from "./client.js";

export const DEFAULT_TEST_DATABASE_URL = "postgres://soonish:soonish@localhost:5432/soonish_test";

export interface TestDatabase {
  db: Database;
  /** 各テストの前に呼んでデータを空にする */
  truncateAll: () => Promise<void>;
  /**
   * 接続を閉じる。
   *
   * ⚠️ **`afterAll` は describe の中ではなくファイルのトップレベルに置くこと。**
   * 1 ファイルに複数の describe があると、最初の describe の afterAll で接続が閉じ、
   * 後続の describe が CONNECTION_ENDED で落ちる(実際に 2 回踏んだ)。
   */
  close: () => Promise<void>;
}

let migrated = false;

/** 接続できなければ null。呼び出し側は describe.skipIf(!testDb) で分岐する */
export async function createTestDatabase(): Promise<TestDatabase | null> {
  const url = process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;

  const { db, close } = createDatabase({ url, maxConnections: 4 });
  try {
    await db.execute(sql`select 1`);
  } catch {
    await close().catch(() => undefined);
    return null;
  }

  if (!migrated) {
    // 拡張の作成には superuser 権限が要る。scripts/setup-db.sh で済ませてある前提だが、
    // 権限のある環境では自動で作る。権限が無いだけなら握りつぶし、
    // 本当に拡張が無ければ後段の migrate が明確に失敗する。
    for (const extension of ["vector", "pgroonga"]) {
      try {
        await db.execute(sql.raw(`create extension if not exists "${extension}"`));
      } catch {
        /* 既存 or 権限なし。migrate 側で顕在化する */
      }
    }
    const here = dirname(fileURLToPath(import.meta.url));
    await migrate(db, { migrationsFolder: join(here, "..", "migrations") });
    migrated = true;
  }

  return {
    db,
    truncateAll: async () => {
      // users を消せば FK の cascade で全部落ちるが、
      // ユーザーに紐づかない表(oauth_clients / feature_flags)は個別に消す
      await db.execute(sql.raw("truncate table users, oauth_clients, feature_flags cascade"));
    },
    close,
  };
}
