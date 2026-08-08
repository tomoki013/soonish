import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { SyncService, decodeCursor, encodeCursor } from "./sync-service.js";
import { ItemService } from "./item-service.js";
import { CollectionRepo } from "../repos/collection-repo.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import { noopJobQueue } from "../ports.js";
import type { SaveItemInput } from "../types.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("カーソルのエンコード", () => {
  it("往復して同じ値になる", () => {
    const cursor = { updatedAt: new Date("2026-08-08T01:02:03.456Z"), id: uuid(7) };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it("since 未指定は null(初回同期)", () => {
    expect(decodeCursor(undefined)).toBeNull();
  });

  it("ISO 日時だけでも受け付ける", () => {
    // 空文字を返すと uuid 列との比較で落ちる。ゼロ UUID に寄せる
    expect(decodeCursor("2026-08-08T00:00:00.000Z")?.id).toBe(
      "00000000-0000-0000-0000-000000000000",
    );
  });

  it("壊れたカーソルは invalid_request", () => {
    expect(() => decodeCursor("not-a-date|x")).toThrow(/同期カーソル/);
  });
});

describe.skipIf(!testDb)("SyncService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let otherUserId: string;
  let items: ItemService;
  let sync: SyncService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    const users = new UserRepo(db);
    userId = (await users.findOrCreateByAppleSub("sync-user", null)).id;
    otherUserId = (await users.findOrCreateByAppleSub("sync-other", null)).id;
    items = new ItemService({ db, jobs: noopJobQueue });
    sync = new SyncService(db);
  });

  afterAll(async () => {
    await testDb?.close();
  });

  const save = (n: number, overrides: Partial<SaveItemInput> = {}) =>
    items.save(userId, {
      id: uuid(n),
      url: `https://example.com/${n}`,
      source: { method: "app" },
      ...overrides,
    } as SaveItemInput);

  it("初回同期は全件返す", async () => {
    await save(1);
    await save(2);

    const result = await sync.pull(userId, undefined, 200);
    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(false);
  });

  it("カーソル以降の変更だけを返す", async () => {
    await save(1);
    const first = await sync.pull(userId, undefined, 200);

    await save(2);
    const second = await sync.pull(userId, first.cursor, 200);

    expect(second.items.map((i) => i.id)).toEqual([uuid(2)]);
  });

  it("変更が無ければ空で返り、カーソルは進まない", async () => {
    await save(1);
    const first = await sync.pull(userId, undefined, 200);
    const second = await sync.pull(userId, first.cursor, 200);

    expect(second.items).toHaveLength(0);
    expect(second.cursor).toBe(first.cursor);
  });

  it("削除は tombstone として届く(クライアントが消せるように)", async () => {
    const { item } = await save(1);
    const first = await sync.pull(userId, undefined, 200);

    await items.delete(userId, item.id);
    const second = await sync.pull(userId, first.cursor, 200);

    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.deletedAt).not.toBeNull();
  });

  it("他人のデータは絶対に混ざらない", async () => {
    await save(1);
    await items.save(otherUserId, {
      id: uuid(99),
      url: "https://example.com/secret",
      source: { method: "app" },
    } as SaveItemInput);

    const mine = await sync.pull(userId, undefined, 200);
    expect(mine.items.map((i) => i.id)).toEqual([uuid(1)]);
  });

  it("limit を超えると hasMore が立ち、続きから取れる(取りこぼしなし)", async () => {
    for (let n = 1; n <= 5; n += 1) await save(n);

    const seen = new Set<string>();
    let cursor: string | undefined;
    let guard = 0;

    do {
      const page: Awaited<ReturnType<SyncService["pull"]>> = await sync.pull(userId, cursor, 2);
      for (const item of page.items) seen.add(item.id);
      cursor = page.cursor;
      guard += 1;
      if (!page.hasMore) break;
    } while (guard < 10);

    expect(seen.size).toBe(5);
  });

  it("同一ミリ秒で updated_at が並んでも取りこぼさない(複合カーソル)", async () => {
    // 同じ updated_at を強制して、id での連鎖が効くか確かめる
    for (let n = 1; n <= 4; n += 1) await save(n);
    const sameMoment = new Date("2026-08-08T00:00:00.000Z");
    const repo = new SavedItemRepo(db, userId);
    for (let n = 1; n <= 4; n += 1) {
      await repo.update(uuid(n), {});
    }
    // drizzle の update は updatedAt を now() にするため、SQL で直接そろえる
    await db.execute(sql`update saved_items set updated_at = ${sameMoment.toISOString()}::timestamptz`);

    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 6; page += 1) {
      const result = await sync.pull(userId, cursor, 2);
      for (const item of result.items) seen.add(item.id);
      cursor = result.cursor;
      if (!result.hasMore) break;
    }

    expect(seen.size).toBe(4);
  });

  it("コレクションも同じカーソルで同期される", async () => {
    const collections = new CollectionRepo(db, userId);
    await collections.create({ id: uuid(50), name: "旅の計画" });

    const result = await sync.pull(userId, undefined, 200);
    expect(result.collections.map((c) => c.name)).toContain("旅の計画");
  });

  it("コレクションの件数を載せる(アプリが常に 0 件と表示しないように)", async () => {
    const collections = new CollectionRepo(db, userId);
    const collection = await collections.create({ id: uuid(90), name: "行きたいカフェ" });
    const { item } = await items.save(userId, {
      id: uuid(91),
      url: "https://example.com/cafe",
      source: { method: "app" },
    });
    await collections.addItem(collection.id, item.id);

    const result = await sync.pull(userId, null, 100);
    const synced = result.collections.find((c) => c.id === collection.id);

    expect(synced?.itemCount).toBe(1);
  });


  it("何も無いところから同期しても、次のカーソルで落ちない", async () => {
    // 空のカーソルを返すと、クライアントがそれを送り返して以降ずっと 500 になる
    const first = await sync.pull(userId, null, 100);
    expect(first.items).toHaveLength(0);

    // 返ってきたカーソルをそのまま使って 2 回目を回す
    await expect(sync.pull(userId, first.cursor, 100)).resolves.toBeDefined();
  });

  it("空 id のカーソルを送られても落ちない(古いクライアントの救済)", async () => {
    await expect(sync.pull(userId, "1970-01-01T00:00:00.000Z|", 100)).resolves.toBeDefined();
  });

});
