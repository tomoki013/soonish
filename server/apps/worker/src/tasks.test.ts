import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Task } from "graphile-worker";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { zipSync, strToU8 } from "fflate";
import {
  HashEmbeddingProvider,
  InMemoryBlobStore,
  StubEnrichmentProvider,
  type EnrichmentProvider,
  type EnrichResult,
} from "@soonish/adapters";
import {
  ContextRepo,
  ImportService,
  ItemService,
  SavedItemRepo,
  UserRepo,
  type JobQueue,
} from "@soonish/domain";
import type { WorkerContext } from "./context.js";
import {
  TASK_NAMES,
  createTaskList,
  makeEmbed,
  makeEnrich,
  makeFetchMetadata,
  makeImportCommit,
  makeImportParse,
} from "./tasks.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** graphile-worker が渡す helpers の最小スタブ。ログは捨てる */
const helpers = {
  logger: { info: () => {}, debug: () => {}, error: () => {}, warn: () => {} },
} as unknown as Parameters<Task>[1];

function recordingQueue(): JobQueue & { tasks: string[] } {
  const tasks: string[] = [];
  return {
    tasks,
    async add(task) {
      tasks.push(task);
    },
  };
}

// ⚠️ describe の中に置くと、最初の describe の終了時に接続が閉じて
// 後続の describe が CONNECTION_ENDED で落ちる(testing.ts の注意書き参照)
afterAll(async () => {
  await testDb?.close();
});

describe("タスク登録簿", () => {
  it("設計書 §13 のジョブがすべて登録されている", () => {
    const list = createTaskList({} as WorkerContext);
    for (const name of TASK_NAMES) {
      expect(list[name], `task "${name}" should be registered`).toBeTypeOf("function");
    }
  });

  it("廃止した evaluate_smart は登録しない(設計書 §13)", () => {
    const list = createTaskList({} as WorkerContext);
    // Smart Collection は都度評価なので、更新するキャッシュが無い
    expect("evaluate_smart" in list).toBe(false);
  });
});

describe.skipIf(!testDb)("enrichment パイプライン(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let queue: ReturnType<typeof recordingQueue>;
  let ctx: WorkerContext;
  let items: ItemService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("worker-user", null)).id;
    queue = recordingQueue();
    ctx = {
      db,
      jobs: queue,
      enrichment: new StubEnrichmentProvider(),
      embedding: new HashEmbeddingProvider(),
      objectStore: null,
      blobStore: new InMemoryBlobStore(),
      importService: new ImportService({ db, itemService: new ItemService({ db, jobs: queue }) }),
    };
    items = new ItemService({ db, jobs: queue });
  });

  async function saveItem(n = 1, title = "代々木の静かなカフェ") {
    return items.save(userId, {
      id: uuid(n),
      url: `https://example.com/${n}`,
      title,
      source: { method: "app" },
    });
  }

  it("enrich が DerivedContext を書き、世代スタンプを残す", async () => {
    const { item } = await saveItem();
    const provider: EnrichmentProvider = {
      modelId: "test-model",
      async enrich(): Promise<EnrichResult> {
        return {
          type: "place",
          category: "cafe",
          topics: ["カフェ", "東京"],
          entities: ["代々木"],
          place: { name: "静かなカフェ", area: "代々木" },
          brand: null,
          summary: "代々木にある静かなカフェ。",
          keywords: ["カフェ", "代々木", "静か"],
        };
      },
    };

    await makeEnrich(ctx, provider)({ itemId: item.id, userId }, helpers);

    const derived = await new ContextRepo(db, userId).listDerived(item.id);
    const kinds = derived.map((row) => row.kind).sort();
    expect(kinds).toContain("summary");
    expect(kinds).toContain("place");
    expect(derived.every((row) => row.generatedBy === "test-model/enrich-v1")).toBe(true);
  });

  it("enrich が保存時の暫定推定を訂正する", async () => {
    const { item } = await saveItem();
    expect(item.type).toBe("url");

    const provider: EnrichmentProvider = {
      modelId: "test-model",
      async enrich() {
        return {
          type: "place",
          category: "cafe",
          topics: [],
          entities: [],
          place: null,
          brand: null,
          summary: "",
          keywords: [],
        } satisfies EnrichResult;
      },
    };
    await makeEnrich(ctx, provider)({ itemId: item.id, userId }, helpers);

    const updated = await new SavedItemRepo(db, userId).findById(item.id);
    expect(updated?.type).toBe("place");
  });

  it("enrich が失敗しても保存物は壊れず、embed には進む(§13)", async () => {
    const { item } = await saveItem();
    const failing: EnrichmentProvider = {
      modelId: "boom",
      async enrich(): Promise<EnrichResult> {
        throw new Error("上流が落ちている");
      },
    };

    await expect(
      makeEnrich(ctx, failing)({ itemId: item.id, userId }, helpers),
    ).resolves.toBeUndefined();

    const stillThere = await new SavedItemRepo(db, userId).findById(item.id);
    expect(stillThere).toBeDefined();
    expect(await new ContextRepo(db, userId).listDerived(item.id)).toHaveLength(0);
    expect(queue.tasks).toContain("embed");
  });

  it("embed がベクトルを書き、同じ入力なら同じ値になる(冪等)", async () => {
    const { item } = await saveItem();
    const embed = makeEmbed(ctx, ctx.embedding);

    await embed({ itemId: item.id, userId, field: "content" }, helpers);
    await embed({ itemId: item.id, userId, field: "content" }, helpers);

    // 同じ (item, field) は 1 行に収束する
    const fields = await new ContextRepo(db, userId).listEmbeddingFields(item.id);
    expect(fields).toEqual(["content"]);
  });

  it("user_context の embedding はユーザーの言葉だけから作る", async () => {
    const { item } = await saveItem();
    await items.patch(userId, item.id, { note: "彼女と行きたい", intent: "date_candidate" });

    await makeEmbed(ctx, ctx.embedding)({ itemId: item.id, userId, field: "user_context" }, helpers);

    const fields = await new ContextRepo(db, userId).listEmbeddingFields(item.id);
    expect(fields).toContain("user_context");
  });

  it("削除済みアイテムのジョブは何もしない", async () => {
    const { item } = await saveItem();
    await items.delete(userId, item.id);

    await makeEnrich(ctx, ctx.enrichment)({ itemId: item.id, userId }, helpers);
    expect(await new ContextRepo(db, userId).listDerived(item.id)).toHaveLength(0);
  });

  it("推定済みでも fetch_metadata は題名と画像を取りに行く", async () => {
    // 「端末が推定済みならスキップ」を fetch_metadata に入れてしまい、
    // 題名も画像も一切入らなくなったことがある。置き場所を固定する
    const { item } = await saveItem(9, "元の題名");
    await new ContextRepo(db, userId).putDerived(item.id, "test/enrich-v1", {
      summary: "端末が付けた要約",
    });

    // 早期 return せず最後まで進むこと(enrich が積まれる)
    await makeFetchMetadata(ctx)({ itemId: item.id, userId }, helpers);
    expect(queue.tasks).toContain("enrich");
  });

  it("他人のアイテム ID を渡しても書き込まれない", async () => {
    const { item } = await saveItem();
    const intruderId = (await new UserRepo(db).findOrCreateByAppleSub("intruder", null)).id;

    await makeEnrich(ctx, ctx.enrichment)({ itemId: item.id, userId: intruderId }, helpers);

    expect(await new ContextRepo(db, userId).listDerived(item.id)).toHaveLength(0);
  });
});

describe.skipIf(!testDb)("Import パイプライン(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let ctx: WorkerContext;
  let blobStore: InMemoryBlobStore;
  let service: ImportService;

  const savedPosts = JSON.stringify({
    saved_saved_media: [
      {
        title: "kissa_tokyo",
        string_map_data: {
          "Saved on": { href: "https://www.instagram.com/p/CxYz123/", timestamp: 1_700_000_000 },
        },
      },
      {
        title: "coffee_kyoto",
        string_map_data: {
          "Saved on": { href: "https://www.instagram.com/p/Abc987/", timestamp: 1_700_000_100 },
        },
      },
    ],
  });

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("import-worker-user", null)).id;
    const queue = recordingQueue();
    blobStore = new InMemoryBlobStore();
    service = new ImportService({ db, itemService: new ItemService({ db, jobs: queue }) });
    ctx = {
      db,
      jobs: queue,
      enrichment: new StubEnrichmentProvider(),
      embedding: new HashEmbeddingProvider(),
      objectStore: null,
      blobStore,
      importService: service,
    };
  });

  /** API がやることと同じ手順でジョブを用意する */
  async function upload(filename: string, bytes: Uint8Array): Promise<string> {
    const key = `imports/${userId}/${filename}`;
    await blobStore.put(key, bytes);
    const job = await service.create(userId, "instagram", key);
    return job.id;
  }

  it("ZIP を展開してプレビューまで進む", async () => {
    const zip = zipSync({ "saved/saved_posts.json": strToU8(savedPosts) });
    const jobId = await upload("export.zip", zip);

    await makeImportParse(ctx)({ jobId, userId }, helpers);

    const job = await service.get(userId, jobId);
    expect(job.status).toBe("preview_ready");
    expect(job.provider).toBe("instagram");
    expect(job.preview?.total).toBe(2);
    // プレビュー段階では 1 件も取り込まない
    expect(await new SavedItemRepo(db, userId).list({ limit: 10 })).toHaveLength(0);
  });

  it("ZIP に包まない単体 JSON でも取り込める", async () => {
    const json = JSON.stringify([{ url: "https://example.com/a", title: "あとで読む" }]);
    const jobId = await upload("bookmarks.json", strToU8(json));

    await makeImportParse(ctx)({ jobId, userId }, helpers);

    const job = await service.get(userId, jobId);
    expect(job.status).toBe("preview_ready");
    expect(job.preview?.detectedProvider).toBe("generic_json");
  });

  it("commit がプレビューの予告どおりの件数を取り込む", async () => {
    const zip = zipSync({ "saved/saved_posts.json": strToU8(savedPosts) });
    const jobId = await upload("export.zip", zip);

    await makeImportParse(ctx)({ jobId, userId }, helpers);
    const preview = (await service.get(userId, jobId)).preview;
    await makeImportCommit(ctx)({ jobId, userId }, helpers);

    const job = await service.get(userId, jobId);
    expect(job.status).toBe("done");
    expect(job.importedCount).toBe(preview?.importable);
    expect(await new SavedItemRepo(db, userId).list({ limit: 10 })).toHaveLength(2);
  });

  it("取り込み後はアップロードを消す", async () => {
    const zip = zipSync({ "saved/saved_posts.json": strToU8(savedPosts) });
    const jobId = await upload("export.zip", zip);

    await makeImportParse(ctx)({ jobId, userId }, helpers);
    await makeImportCommit(ctx)({ jobId, userId }, helpers);

    expect(await blobStore.get(`imports/${userId}/export.zip`)).toBeNull();
  });

  it("対応形式が無ければ理由を残して failed にする(ジョブは投げっぱなしにしない)", async () => {
    const jobId = await upload("notes.txt", strToU8("ただのメモ"));

    await makeImportParse(ctx)({ jobId, userId }, helpers);

    const job = await service.get(userId, jobId);
    expect(job.status).toBe("failed");
    expect(job.error?.code).toBe("unsupported_format");
  });

  it("壊れた ZIP でも例外を投げずに failed で終わる", async () => {
    const jobId = await upload("broken.zip", strToU8("PK\u0003\u0004ここから壊れている"));

    await expect(makeImportParse(ctx)({ jobId, userId }, helpers)).resolves.toBeUndefined();
    expect((await service.get(userId, jobId)).status).toBe("failed");
  });

  it("同じ ZIP をもう一度取り込んでも増えない(冪等)", async () => {
    const zip = zipSync({ "saved/saved_posts.json": strToU8(savedPosts) });

    for (const name of ["first.zip", "second.zip"]) {
      const jobId = await upload(name, zip);
      await makeImportParse(ctx)({ jobId, userId }, helpers);
      await makeImportCommit(ctx)({ jobId, userId }, helpers);
    }

    expect(await new SavedItemRepo(db, userId).list({ limit: 10 })).toHaveLength(2);
  });

});
