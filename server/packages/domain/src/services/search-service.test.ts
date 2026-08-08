import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { SearchService, analyzeQuery, type QueryEmbedder } from "./search-service.js";
import { DiscoveryService } from "./discovery-service.js";
import { ItemService } from "./item-service.js";
import { ContextRepo } from "../repos/context-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import { noopJobQueue } from "../ports.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("analyzeQuery(自然文からの構造フィルタ抽出)", () => {
  it("サービス名を拾ってクエリ本文から取り除く", () => {
    const { text, filters } = analyzeQuery("Instagramで前に保存した白っぽいカフェ");
    expect(filters.sourceService).toBe("instagram");
    expect(text).not.toMatch(/instagram/i);
    expect(text).toContain("カフェ");
  });

  it("意図を拾う", () => {
    expect(analyzeQuery("彼女と行きたくて保存した東京のお店").filters.intent).toBe("want_to_go");
    expect(analyzeQuery("あとで読むために保存した記事").filters.intent).toBe("read_later");
  });

  it("完了状態を拾うが、検索語としては残す", () => {
    const { text, filters } = analyzeQuery("去年行った京都の宿");
    expect(filters.status).toBe("done");
    expect(text).toContain("行った");
  });

  it("ただの語句なら何も抽出しない", () => {
    const { text, filters } = analyzeQuery("白いコーヒーカップ");
    expect(filters).toEqual({});
    expect(text).toBe("白いコーヒーカップ");
  });
});

describe.skipIf(!testDb)("SearchService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let items: ItemService;

  /** 語が一致するほど近いベクトルを返す簡易 embedder(意味的近さの代役) */
  const embedder: QueryEmbedder = {
    async embed(texts) {
      return texts.map((text) => {
        const vector = new Array<number>(1536).fill(0);
        for (const char of text.toLowerCase()) {
          vector[char.codePointAt(0)! % 1536] = (vector[char.codePointAt(0)! % 1536] ?? 0) + 1;
        }
        const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0)) || 1;
        return vector.map((v) => v / norm);
      });
    },
  };

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("search-user", null)).id;
    items = new ItemService({ db, jobs: noopJobQueue });
  });

  async function seed() {
    await items.save(userId, {
      id: uuid(1),
      url: "https://www.instagram.com/p/cafe1/",
      title: "代々木の白いカフェ",
      note: "彼女と行きたい",
      intent: "want_to_go",
      source: { method: "share_ext", service: "instagram" },
    });
    await items.save(userId, {
      id: uuid(2),
      url: "https://example.com/kyoto-hotel",
      title: "京都の旅館",
      source: { method: "app" },
    });
    await items.save(userId, {
      id: uuid(3),
      url: "https://example.com/ui-article",
      title: "UI デザインの参考記事",
      intent: "reference",
      source: { method: "app" },
    });
  }

  it("日本語のタイトルを語彙検索で引ける(PGroonga)", async () => {
    await seed();
    const hits = await new SearchService(db, userId, null).search({ text: "カフェ" });

    expect(hits.map((h) => h.item.id)).toContain(uuid(1));
    expect(hits[0]?.matchedBy).toContain("lexical");
  });

  it("メモ(ユーザーの言葉)も検索対象になる", async () => {
    await seed();
    const hits = await new SearchService(db, userId, null).search({ text: "彼女" });
    expect(hits.map((h) => h.item.id)).toEqual([uuid(1)]);
  });

  it("自然文のサービス名がフィルタとして効く", async () => {
    await seed();
    const hits = await new SearchService(db, userId, null).search({
      text: "Instagramで保存したカフェ",
    });
    expect(hits.every((h) => h.item.sourceService === "instagram")).toBe(true);
    expect(hits.map((h) => h.item.id)).toContain(uuid(1));
  });

  it("AI 推定のキーワードも検索に載る(語彙が広がる)", async () => {
    await seed();
    const contexts = new ContextRepo(db, userId);
    await contexts.putDerived(uuid(2), "test/enrich-v1", {
      keywords: ["温泉", "和室", "露天風呂"],
    });
    await contexts.refreshSearchText(uuid(2));

    const hits = await new SearchService(db, userId, null).search({ text: "露天風呂" });
    expect(hits.map((h) => h.item.id)).toEqual([uuid(2)]);
  });

  it("ベクトル検索だけでも結果が返る", async () => {
    await seed();
    const contexts = new ContextRepo(db, userId);
    for (const n of [1, 2, 3]) {
      const [vector] = await embedder.embed([`item ${n} カフェ`]);
      await contexts.putEmbedding(uuid(n), "content", "test", vector!);
    }

    const hits = await new SearchService(db, userId, embedder).search({ text: "カフェ" });
    expect(hits.length).toBeGreaterThan(0);
  });

  it("両方で当たったアイテムは RRF で上位に来る", async () => {
    await seed();
    const contexts = new ContextRepo(db, userId);
    // アイテム1 だけ、クエリと同じ語のベクトルを持たせる
    const [match] = await embedder.embed(["代々木の白いカフェ"]);
    await contexts.putEmbedding(uuid(1), "content", "test", match!);
    const [other] = await embedder.embed(["まったく無関係"]);
    await contexts.putEmbedding(uuid(3), "content", "test", other!);

    const hits = await new SearchService(db, userId, embedder).search({ text: "カフェ" });
    expect(hits[0]?.item.id).toBe(uuid(1));
    expect(hits[0]?.matchedBy.sort()).toEqual(["lexical", "vector"]);
  });

  it("他人の保存物は絶対に出てこない", async () => {
    await seed();
    const intruder = (await new UserRepo(db).findOrCreateByAppleSub("intruder", null)).id;
    const hits = await new SearchService(db, intruder, null).search({ text: "カフェ" });
    expect(hits).toHaveLength(0);
  });

  it("削除済みは検索に出ない", async () => {
    await seed();
    await items.delete(userId, uuid(1));
    const hits = await new SearchService(db, userId, null).search({ text: "カフェ" });
    expect(hits.map((h) => h.item.id)).not.toContain(uuid(1));
  });

  it("itemIds でスコープを絞れる(scope_token 相当)", async () => {
    await seed();
    const hits = await new SearchService(db, userId, null).search({
      text: "の",
      itemIds: [uuid(2)],
    });
    expect(hits.every((h) => h.item.id === uuid(2))).toBe(true);
  });
});

describe.skipIf(!testDb)("DiscoveryService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let items: ItemService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("discover-user", null)).id;
    items = new ItemService({ db, jobs: noopJobQueue });
  });

  it("新しすぎる保存は再発見に出さない(まだ覚えているため)", async () => {
    await items.save(userId, {
      id: uuid(1),
      url: "https://example.com/new",
      source: { method: "app" },
    });

    const found = await new DiscoveryService(db, userId).rediscover(4);
    expect(found).toHaveLength(0);
  });

  it("古い保存は再発見に出る", async () => {
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    await items.save(userId, {
      id: uuid(1),
      url: "https://example.com/old",
      capturedAt: old,
      source: { method: "app" },
    });

    const found = await new DiscoveryService(db, userId).rediscover(4);
    expect(found.map((i) => i.id)).toEqual([uuid(1)]);
  });

  it("同じ日なら何度呼んでも同じ顔ぶれ(日替わりシード)", async () => {
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    for (let n = 1; n <= 6; n += 1) {
      await items.save(userId, {
        id: uuid(n),
        url: `https://example.com/old-${n}`,
        capturedAt: old,
        source: { method: "app" },
      });
    }

    const service = new DiscoveryService(db, userId);
    const today = new Date("2026-08-08T00:00:00Z");
    const first = await service.rediscover(3, today);
    const second = await service.rediscover(3, today);
    expect(second.map((i) => i.id)).toEqual(first.map((i) => i.id));

    const tomorrow = await service.rediscover(3, new Date("2026-08-09T00:00:00Z"));
    expect(tomorrow.map((i) => i.id)).not.toEqual(first.map((i) => i.id));
  });

  it("done にしたものは再発見に出ない", async () => {
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    await items.save(userId, {
      id: uuid(1),
      url: "https://example.com/old",
      capturedAt: old,
      source: { method: "app" },
    });
    await items.patch(userId, uuid(1), { status: "done" });

    expect(await new DiscoveryService(db, userId).rediscover(4)).toHaveLength(0);
  });
});

// 接続はファイル全体で 1 つ。describe ごとに閉じると後続の describe が落ちる
afterAll(async () => {
  await testDb?.close();
});
