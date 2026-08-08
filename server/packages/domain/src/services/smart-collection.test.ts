import { describe, expect, it } from "vitest";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { schema } from "@soonish/db";
import { buildSmartCondition, parseSmartRule, safeSmartCondition } from "./smart-collection.js";
import type { SmartRule } from "./smart-collection.js";

/** 生成される SQL を文字列で見る。DB に繋がずに条件の形を固定できる */
function toSql(rule: SmartRule): string {
  const query = new QueryBuilder()
    .select()
    .from(schema.savedItems)
    .where(buildSmartCondition(rule));
  return query.toSQL().sql;
}

describe("smart_rule の検証", () => {
  it("語彙にないフィールドを弾く", () => {
    expect(() => parseSmartRule({ field: "note", eq: "x" })).toThrow();
    // 列名として SQL に届くと注入口になるので、ここで止まることが要
    expect(() => parseSmartRule({ field: "id; drop table users--", eq: "x" })).toThrow();
  });

  it("語彙にない値も弾く(黙って 0 件にしない)", () => {
    expect(() => buildSmartCondition({ field: "status", eq: "バナナ" } as SmartRule)).toThrow();
    expect(() => buildSmartCondition({ field: "type", eq: "place" })).not.toThrow();
  });

  it("ネストが深すぎるルールを拒む", () => {
    let rule: SmartRule = { field: "type", eq: "place" };
    for (let i = 0; i < 6; i++) rule = { all: [rule] };
    expect(() => buildSmartCondition(rule)).toThrow(/ネスト/);
  });

  it("壊れたルールは「1 件も一致しない」に倒す(画面全体を落とさない)", () => {
    const query = new QueryBuilder()
      .select()
      .from(schema.savedItems)
      .where(safeSmartCondition({ nonsense: true }));
    expect(query.toSQL().sql).toContain("false");
  });
});

describe("smart_rule → SQL", () => {
  it("eq は等値、in は列挙になる", () => {
    expect(toSql({ field: "type", eq: "place" })).toMatch(/"type" = /);
    expect(toSql({ field: "status", in: ["saved", "planned"] })).toMatch(/in \(/);
  });

  it("all / any / not を入れ子にできる", () => {
    const sql = toSql({
      all: [
        { field: "type", eq: "place" },
        { any: [{ field: "status", eq: "saved" }, { field: "status", eq: "planned" }] },
        { not: { field: "intent", eq: "reference" } },
      ],
    });
    expect(sql).toContain(" and ");
    expect(sql).toContain(" or ");
    expect(sql).toContain("not ");
  });

  it("derived の比較は derived_contexts への exists になる", () => {
    const sql = toSql({ field: "derived.place.area", in: ["東京"] });
    expect(sql).toContain("exists");
    expect(sql).toContain("derived_contexts");
    // 値は必ずバインドパラメータ。SQL 本文に生の値が現れてはいけない
    expect(sql).not.toContain("東京");
  });

  it("saved_at の範囲は作成日時で比較する", () => {
    const sql = toSql({ field: "saved_at", after: "2026-01-01T00:00:00Z" });
    expect(sql).toContain("created_at");
  });

  it("saved_at で範囲を省略したら全件(false に倒さない)", () => {
    expect(toSql({ field: "saved_at" })).toContain("true");
  });
});
