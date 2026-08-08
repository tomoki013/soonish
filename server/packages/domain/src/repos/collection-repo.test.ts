import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@soonish/db";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { CollectionRepo } from "./collection-repo.js";
import { ItemService } from "../services/item-service.js";
import { UserRepo } from "./user-repo.js";
import { noopJobQueue } from "../ports.js";
import type { SmartRule } from "../services/smart-collection.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

afterAll(async () => {
  await testDb?.close();
});

describe.skipIf(!testDb)("CollectionRepo(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let otherUserId: string;
  let repo: CollectionRepo;
  let items: ItemService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    const users = new UserRepo(db);
    userId = (await users.findOrCreateByAppleSub("collection-user", null)).id;
    otherUserId = (await users.findOrCreateByAppleSub("collection-other", null)).id;
    repo = new CollectionRepo(db, userId);
    items = new ItemService({ db, jobs: noopJobQueue });
  });

  async function savePlace(n: number, status: "saved" | "planned" = "saved") {
    const { item } = await items.save(userId, {
      id: uuid(n),
      type: "place",
      url: `https://maps.example.com/${n}`,
      title: `場所 ${n}`,
      source: { method: "app" },
    });
    if (status !== "saved") await items.patch(userId, item.id, { status });
    return item;
  }

  describe("manual", () => {
    it("追加したものが件数と中身の両方に出る", async () => {
      const collection = await repo.create({ id: uuid(100), name: "行きたい店" });
      const place = await savePlace(1);
      await repo.addItem(collection.id, place.id);

      const [dto] = await repo.listWithCounts();
      expect(dto?.itemCount).toBe(1);
      expect(await repo.listItems(collection.id)).toEqual([place.id]);
    });

    it("削除したアイテムは件数から外れる", async () => {
      const collection = await repo.create({ id: uuid(101), name: "行きたい店" });
      const place = await savePlace(1);
      await repo.addItem(collection.id, place.id);
      await items.delete(userId, place.id);

      const [dto] = await repo.listWithCounts();
      expect(dto?.itemCount).toBe(0);
      expect(await repo.listItems(collection.id)).toEqual([]);
    });

    it("他人のアイテムは紐づけられない", async () => {
      const collection = await repo.create({ id: uuid(102), name: "行きたい店" });
      const { item } = await items.save(otherUserId, {
        id: uuid(200),
        url: "https://example.com/other",
        source: { method: "app" },
      });

      await repo.addItem(collection.id, item.id);

      expect(await repo.listItems(collection.id)).toEqual([]);
    });
  });

  describe("smart(設計書 §7.2)", () => {
    const placesOnly: SmartRule = { field: "type", eq: "place" };

    it("ルールに一致するものが自動で入る", async () => {
      await savePlace(1);
      await savePlace(2);
      await items.save(userId, {
        id: uuid(3),
        url: "https://example.com/article",
        source: { method: "app" },
      });

      const collection = await repo.create({
        id: uuid(110),
        name: "場所ぜんぶ",
        kind: "smart",
        smartRule: placesOnly,
      });

      expect(await repo.listItems(collection.id)).toHaveLength(2);
      const dto = (await repo.listWithCounts()).find((c) => c.id === collection.id);
      expect(dto?.itemCount).toBe(2);
    });

    it("**実体化しない**: あとから保存したものも即座に含まれる", async () => {
      const collection = await repo.create({
        id: uuid(111),
        name: "場所ぜんぶ",
        kind: "smart",
        smartRule: placesOnly,
      });
      expect(await repo.listItems(collection.id)).toHaveLength(0);

      await savePlace(1);

      // 再評価のジョブを挟まずに増える。これが evaluate_smart を持たない根拠
      expect(await repo.listItems(collection.id)).toHaveLength(1);
    });

    it("件数と中身が食い違わない", async () => {
      await savePlace(1);
      await savePlace(2, "planned");

      const collection = await repo.create({
        id: uuid(112),
        name: "行く予定の場所",
        kind: "smart",
        smartRule: { all: [placesOnly, { field: "status", eq: "planned" }] },
      });

      const dto = (await repo.listWithCounts()).find((c) => c.id === collection.id);
      expect(dto?.itemCount).toBe((await repo.listItems(collection.id)).length);
      expect(dto?.itemCount).toBe(1);
    });

    it("他人の保存物は入らない", async () => {
      await items.save(otherUserId, {
        id: uuid(201),
        type: "place",
        url: "https://maps.example.com/other",
        source: { method: "app" },
      });

      const collection = await repo.create({
        id: uuid(113),
        name: "場所ぜんぶ",
        kind: "smart",
        smartRule: placesOnly,
      });

      expect(await repo.listItems(collection.id)).toEqual([]);
    });

    it("derived の値でも絞れる", async () => {
      const place = await savePlace(1);
      await db.insert(schema.derivedContexts).values({
        itemId: place.id,
        kind: "place",
        value: { name: "喫茶まるも", area: "松本" },
        generatedBy: "test/enrich-v1",
      });
      await savePlace(2);

      const collection = await repo.create({
        id: uuid(114),
        name: "松本の場所",
        kind: "smart",
        smartRule: { field: "derived.place.area", in: ["松本"] },
      });

      expect(await repo.listItems(collection.id)).toEqual([place.id]);
    });

    it("壊れたルールでも一覧全体は描ける(0 件になるだけ)", async () => {
      await savePlace(1);
      await repo.create({ id: uuid(115), name: "正常", kind: "manual" });
      await repo.create({
        id: uuid(116),
        name: "壊れている",
        kind: "smart",
        smartRule: { nonsense: true },
      });

      const all = await repo.listWithCounts();
      expect(all).toHaveLength(2);
      expect(all.find((c) => c.name === "壊れている")?.itemCount).toBe(0);
    });

    it("ルールを差し替えると結果が変わる", async () => {
      await savePlace(1);
      await savePlace(2, "planned");

      const collection = await repo.create({
        id: uuid(117),
        name: "場所",
        kind: "smart",
        smartRule: placesOnly,
      });
      expect(await repo.listItems(collection.id)).toHaveLength(2);

      await repo.updateRule(collection.id, {
        all: [placesOnly, { field: "status", eq: "planned" }],
      });
      expect(await repo.listItems(collection.id)).toHaveLength(1);
    });
  });
});
