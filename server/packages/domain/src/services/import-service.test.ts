import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { ImportService, type ParsedImport, type ImportRecord } from "./import-service.js";
import { ItemService } from "./item-service.js";
import { ImportJobRepo } from "../repos/import-job-repo.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import { noopJobQueue } from "../ports.js";

const testDb: TestDatabase | null = await createTestDatabase();

function record(overrides: Partial<ImportRecord> = {}): ImportRecord {
  return {
    provider: "instagram",
    originalId: null,
    type: null,
    url: "https://www.instagram.com/p/AAA111/",
    title: null,
    text: null,
    capturedAt: null,
    raw: {},
    ...overrides,
  };
}

function parsed(records: ImportRecord[]): ParsedImport {
  return { provider: "instagram", label: "Instagram", records, truncated: false };
}

afterAll(async () => {
  await testDb?.close();
});

describe.skipIf(!testDb)("ImportService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let otherUserId: string;
  let service: ImportService;
  let items: SavedItemRepo;

  beforeEach(async () => {
    await testDb!.truncateAll();
    const users = new UserRepo(db);
    userId = (await users.findOrCreateByAppleSub("apple-import-1", null)).id;
    otherUserId = (await users.findOrCreateByAppleSub("apple-import-2", null)).id;
    service = new ImportService({ db, itemService: new ItemService({ db, jobs: noopJobQueue }) });
    items = new SavedItemRepo(db, userId);
  });

  async function newJob(): Promise<string> {
    const job = await service.create(userId, "instagram", "imports/test.zip");
    return job.id;
  }

  describe("プレビュー", () => {
    it("件数と内訳を数え、まだ 1 件も取り込まない", async () => {
      const jobId = await newJob();

      const preview = await service.buildPreview(
        userId,
        jobId,
        parsed([
          record({ originalId: "AAA111" }),
          record({ originalId: "BBB222", url: "https://www.instagram.com/p/BBB222/" }),
        ]),
      );

      expect(preview.total).toBe(2);
      expect(preview.importable).toBe(2);
      expect(await items.list({ limit: 10 })).toHaveLength(0);
    });

    it("既に保存済みのものを重複として数える", async () => {
      const jobId = await newJob();
      await service.commit(userId, jobId, parsed([record({ originalId: "AAA111" })]));

      const second = await newJob();
      const preview = await service.buildPreview(
        userId,
        second,
        parsed([
          record({ originalId: "AAA111" }),
          record({ originalId: "CCC333", url: "https://www.instagram.com/p/CCC333/" }),
        ]),
      );

      expect(preview.duplicates).toBe(1);
      expect(preview.importable).toBe(1);
    });

    it("ファイル内で重複しているものも数える", async () => {
      const jobId = await newJob();
      const preview = await service.buildPreview(
        userId,
        jobId,
        parsed([record({ originalId: "AAA111" }), record({ originalId: "AAA111" })]),
      );

      expect(preview.total).toBe(2);
      expect(preview.duplicates).toBe(1);
    });

    it("他人の保存物は重複に数えない", async () => {
      const otherService = new ImportService({
        db,
        itemService: new ItemService({ db, jobs: noopJobQueue }),
      });
      const otherJob = await otherService.create(otherUserId, "instagram", "imports/other.zip");
      await otherService.commit(
        otherUserId,
        otherJob.id,
        parsed([record({ originalId: "AAA111" })]),
      );

      const jobId = await newJob();
      const preview = await service.buildPreview(
        userId,
        jobId,
        parsed([record({ originalId: "AAA111" })]),
      );

      expect(preview.duplicates).toBe(0);
    });

    it("中身から判定した provider でジョブを上書きする", async () => {
      const jobId = await newJob();
      await service.buildPreview(userId, jobId, {
        provider: "x",
        label: "X(Twitter)",
        records: [record({ provider: "x", originalId: "1", url: "https://x.com/i/status/1" })],
        truncated: false,
      });

      const job = await service.get(userId, jobId);
      expect(job.provider).toBe("x");
      expect(job.status).toBe("preview_ready");
    });
  });

  describe("取り込み", () => {
    it("プレビューの importable と同じ件数だけ取り込む", async () => {
      const jobId = await newJob();
      const input = parsed([
        record({ originalId: "AAA111" }),
        record({ originalId: "BBB222", url: "https://www.instagram.com/p/BBB222/" }),
        record({ originalId: "AAA111" }),
      ]);

      const preview = await service.buildPreview(userId, jobId, input);
      const result = await service.commit(userId, jobId, input);

      expect(result.imported).toBe(preview.importable);
      expect(result.skipped).toBe(preview.duplicates);
    });

    it("元レコードを SourceContext に残す(§9.3)", async () => {
      const jobId = await newJob();
      await service.commit(
        userId,
        jobId,
        parsed([record({ originalId: "AAA111", raw: { likes: 3, caption: "行きたい" } })]),
      );

      const [item] = await items.list({ limit: 1 });
      const [source] = await db
        .select()
        .from(schema.sourceContexts)
        .where(eq(schema.sourceContexts.itemId, item!.id));

      const metadata = source!.metadata as Record<string, Record<string, unknown>>;
      expect(metadata["instagram"]?.["likes"]).toBe(3);
      expect(metadata["importJobId"]).toBe(jobId);
    });

    it("既存アイテムのユーザー入力を Import が上書きしない(§9.4)", async () => {
      const first = await newJob();
      await service.commit(userId, first, parsed([record({ originalId: "AAA111" })]));

      const [saved] = await items.list({ limit: 1 });
      await items.update(saved!.id, { note: "誕生日に行く" });

      const second = await newJob();
      await service.commit(
        userId,
        second,
        parsed([record({ originalId: "AAA111", title: "別のタイトル" })]),
      );

      const after = await items.findById(saved!.id);
      expect(after?.note).toBe("誕生日に行く");
      expect(await items.list({ limit: 10 })).toHaveLength(1);
    });

    it("中身の無いレコードは取り込まない(空のアイテムを増やさない)", async () => {
      const jobId = await newJob();
      const input = parsed([
        record({ originalId: "AAA111" }),
        record({ originalId: "BAD", url: null }),
        record({ originalId: "CCC333", url: "https://www.instagram.com/p/CCC333/" }),
      ]);

      const preview = await service.buildPreview(userId, jobId, input);
      const result = await service.commit(userId, jobId, input);

      // プレビューの予告と実際の取り込み件数がずれないこと
      expect(preview.total).toBe(2);
      expect(result.imported).toBe(2);
      expect(result.skipped).toBe(0);
    });

    it("完了するとファイルキーを外す(アップロードを残し続けない)", async () => {
      const jobId = await newJob();
      await service.commit(userId, jobId, parsed([record({ originalId: "AAA111" })]));

      const row = await new ImportJobRepo(db, userId).findById(jobId);
      expect(row?.fileKey).toBeNull();
      expect(row?.status).toBe("done");
      expect(row?.finishedAt).not.toBeNull();
    });

    it("取り込んだアイテムは保存経路と同じく検索テキストが載る", async () => {
      const jobId = await newJob();
      await service.commit(
        userId,
        jobId,
        parsed([record({ originalId: "AAA111", title: "行きたいカフェ" })]),
      );

      const [item] = await items.list({ limit: 1 });
      const [row] = await db
        .select({ searchText: schema.savedItems.searchText })
        .from(schema.savedItems)
        .where(eq(schema.savedItems.id, item!.id));

      expect(row?.searchText).toContain("行きたいカフェ");
    });
  });

  describe("ユーザー分離", () => {
    it("他人のジョブは取得できない", async () => {
      const jobId = await newJob();
      await expect(service.get(otherUserId, jobId)).rejects.toThrow();
    });

    it("履歴には自分のジョブだけが並ぶ", async () => {
      await newJob();
      await service.create(otherUserId, "google", "imports/other.zip");

      expect(await service.list(userId)).toHaveLength(1);
      expect(await service.list(otherUserId)).toHaveLength(1);
    });
  });

  describe("失敗の記録", () => {
    it("原因を残して failed にする", async () => {
      const jobId = await newJob();
      await service.fail(userId, jobId, "unsupported_format", "対応形式が見つかりません");

      const job = await service.get(userId, jobId);
      expect(job.status).toBe("failed");
      expect(job.error?.code).toBe("unsupported_format");
    });
  });
});
