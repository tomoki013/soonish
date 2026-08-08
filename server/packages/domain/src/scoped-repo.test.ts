import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "./scoped-repo.js";

// QueryBuilder は DB 接続なしで SQL を組み立てられる。
// owned()/alive() は db に触れない純粋関数なので、db はスタブで足りる。
const qb = new QueryBuilder();
const stubDb = {} as Database;

const USER_ID = "11111111-1111-1111-1111-111111111111";
const repo = new ScopedRepo(stubDb, USER_ID);

describe("ScopedRepo", () => {
  it("userId がなければ生成できない", () => {
    expect(() => new ScopedRepo(stubDb, "")).toThrow(/requires a userId/);
  });

  it("owned() は user_id 条件を必ず含む", () => {
    const { sql, params } = qb
      .select()
      .from(schema.savedItems)
      .where(repo.owned(schema.savedItems))
      .toSQL();

    expect(sql).toContain('"user_id" = $1');
    expect(params[0]).toBe(USER_ID);
  });

  it("追加条件を渡しても user_id 条件は残る", () => {
    const { sql, params } = qb
      .select()
      .from(schema.savedItems)
      .where(repo.owned(schema.savedItems, eq(schema.savedItems.status, "planned")))
      .toSQL();

    expect(sql).toContain('"user_id" = $1');
    expect(sql).toContain('"status" = $2');
    expect(params).toEqual([USER_ID, "planned"]);
  });

  it("alive() は tombstone を除外する", () => {
    const { sql } = qb
      .select()
      .from(schema.savedItems)
      .where(repo.alive(schema.savedItems))
      .toSQL();

    expect(sql).toContain('"user_id" = $1');
    expect(sql).toContain('"deleted_at" is null');
  });

  it("collections など他の user スコープテーブルにも同じ規則が適用できる", () => {
    const { sql, params } = qb
      .select()
      .from(schema.collections)
      .where(repo.alive(schema.collections))
      .toSQL();

    expect(sql).toContain('"user_id" = $1');
    expect(sql).toContain('"deleted_at" is null');
    expect(params[0]).toBe(USER_ID);
  });
});
