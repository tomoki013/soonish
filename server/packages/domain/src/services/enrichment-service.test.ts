import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { EnrichmentService } from "./enrichment-service.js";
import { ItemService } from "./item-service.js";
import { ContextRepo } from "../repos/context-repo.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import { noopJobQueue } from "../ports.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

afterAll(async () => {
  await testDb?.close();
});

describe.skipIf(!testDb)("EnrichmentService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let otherUserId: string;
  let service: EnrichmentService;
  let items: ItemService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    const users = new UserRepo(db);
    userId = (await users.findOrCreateByAppleSub("enrich-user", null)).id;
    otherUserId = (await users.findOrCreateByAppleSub("enrich-other", null)).id;
    service = new EnrichmentService(db, userId);
    items = new ItemService({ db, jobs: noopJobQueue });
  });

  async function save(n = 1, title = "代々木の静かなカフェ") {
    const { item } = await items.save(userId, {
      id: uuid(n),
      url: `https://example.com/${n}`,
      title,
      source: { method: "app" },
    });
    return item;
  }

  const draft = {
    type: "place" as const,
    category: "cafe",
    topics: ["カフェ", "東京"],
    entities: ["代々木"],
    place: { name: "静かなカフェ", area: "代々木" },
    brand: null,
    summary: "代々木にある静かなカフェ。",
    keywords: ["カフェ", "代々木"],
    modelId: "apple-on-device",
  };

  describe("端末に渡す材料", () => {
    it("推定が付いていないものを返す", async () => {
      const item = await save();
      const pending = await service.pending();

      expect(pending.map((p) => p.itemId)).toEqual([item.id]);
      expect(pending[0]?.title).toBe("代々木の静かなカフェ");
    });

    it("**ユーザーの言葉を材料に混ぜない**(推定が引きずられる)", async () => {
      const item = await save();
      await items.patch(userId, item.id, { note: "彼女と行きたい", intent: "date_candidate" });

      const [candidate] = await service.pending();

      const serialized = JSON.stringify(candidate);
      expect(serialized).not.toContain("彼女と行きたい");
      expect(serialized).not.toContain("date_candidate");
    });

    it("推定が付いたものは二度と出さない(端末とサーバーで二重に走らせない)", async () => {
      const item = await save();
      await service.applyFromDevice(item.id, draft);

      expect(await service.pending()).toHaveLength(0);
    });

    it("削除済みは出さない", async () => {
      const item = await save();
      await items.delete(userId, item.id);
      expect(await service.pending()).toHaveLength(0);
    });

    it("他人の保存物は出さない", async () => {
      await items.save(otherUserId, {
        id: uuid(50),
        url: "https://example.com/other",
        source: { method: "app" },
      });
      expect(await service.pending()).toHaveLength(0);
    });
  });

  describe("端末の推定を取り込む", () => {
    it("derived_contexts に入り、出所が generated_by に残る", async () => {
      const item = await save();
      await service.applyFromDevice(item.id, draft);

      const derived = await new ContextRepo(db, userId).listDerived(item.id);
      const kinds = derived.map((d) => d.kind).sort();

      expect(kinds).toContain("summary");
      expect(kinds).toContain("place");
      // どちらのモデルが書いたか分からないと、あとから品質を比べられない
      expect(derived.every((d) => d.generatedBy === "apple-on-device/device-v1")).toBe(true);
    });

    it("保存時の暫定推定を訂正する", async () => {
      const item = await save();
      expect(item.type).toBe("url");

      await service.applyFromDevice(item.id, draft);

      const updated = await new SavedItemRepo(db, userId).findById(item.id);
      expect(updated?.type).toBe("place");
    });

    it("**ユーザーが書いたメモと意図を壊さない**", async () => {
      const item = await save();
      await items.patch(userId, item.id, { note: "彼女と行きたい", intent: "date_candidate" });

      await service.applyFromDevice(item.id, draft);

      const updated = await new SavedItemRepo(db, userId).findById(item.id);
      expect(updated?.note).toBe("彼女と行きたい");
      expect(updated?.intent).toBe("date_candidate");
    });

    it("推定語が検索テキストに載る", async () => {
      const item = await save();
      await service.applyFromDevice(item.id, draft);

      const [row] = await db
        .select({ searchText: schema.savedItems.searchText })
        .from(schema.savedItems)
        .where(eq(schema.savedItems.id, item.id));

      expect(row?.searchText).toContain("代々木");
    });

    it("他人のアイテム ID を渡しても書き込まれない", async () => {
      const item = await save();
      const intruder = new EnrichmentService(db, otherUserId);

      await expect(intruder.applyFromDevice(item.id, draft)).rejects.toThrow();
      expect(await new ContextRepo(db, userId).listDerived(item.id)).toHaveLength(0);
    });

    it("部分的な推定でも受け付ける(端末が出せた分だけ入る)", async () => {
      const item = await save();
      await service.applyFromDevice(item.id, {
        summary: "カフェです。",
        modelId: "apple-on-device",
      });

      const derived = await new ContextRepo(db, userId).listDerived(item.id);
      expect(derived.map((d) => d.kind)).toEqual(["summary"]);
    });
  });
});
