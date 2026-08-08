import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { ItemService } from "./item-service.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import type { JobQueue } from "../ports.js";
import type { SaveItemInput } from "../types.js";

const testDb: TestDatabase | null = await createTestDatabase();

/** 投入されたジョブを記録するだけのキュー */
function recordingQueue(): JobQueue & { jobs: { task: string; payload: unknown }[] } {
  const jobs: { task: string; payload: unknown }[] = [];
  return {
    jobs,
    async add(task, payload) {
      jobs.push({ task, payload });
    },
  };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function saveInput(overrides: Partial<SaveItemInput> = {}): SaveItemInput {
  return {
    id: uuid(1),
    url: "https://example.com/cafe",
    source: { method: "share_ext" },
    ...overrides,
  } as SaveItemInput;
}

describe.skipIf(!testDb)("ItemService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let otherUserId: string;
  let queue: ReturnType<typeof recordingQueue>;
  let service: ItemService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    const users = new UserRepo(db);
    userId = (await users.findOrCreateByAppleSub("apple-sub-1", "a@example.com")).id;
    otherUserId = (await users.findOrCreateByAppleSub("apple-sub-2", null)).id;
    queue = recordingQueue();
    service = new ItemService({ db, jobs: queue });
  });

  afterAll(async () => {
    await testDb?.close();
  });

  it("保存すると SourceContext と provenance が残る", async () => {
    const { item, created } = await service.save(userId, saveInput({ note: "朝日がきれい" }));

    expect(created).toBe(true);
    expect(item.userContext.note).toBe("朝日がきれい");
    expect(item.canonicalUrl).toBe("https://example.com/cafe");

    const detail = await service.get(userId, item.id);
    expect(detail.originalUrl).toBe("https://example.com/cafe");
  });

  it("同じ id での再送は重複を作らない(Share Extension の再送対策)", async () => {
    const input = saveInput();
    const first = await service.save(userId, input);
    const second = await service.save(userId, input);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.item.id).toBe(first.item.id);

    const items = await new SavedItemRepo(db, userId).list();
    expect(items).toHaveLength(1);
  });

  it("別 id でも同じ URL なら既存にマージする(設計書 §9.4)", async () => {
    await service.save(userId, saveInput({ id: uuid(1), url: "https://example.com/a" }));
    const merged = await service.save(
      userId,
      saveInput({ id: uuid(2), url: "https://www.example.com/a?utm_source=x" }),
    );

    expect(merged.created).toBe(false);
    expect(merged.item.id).toBe(uuid(1));
    expect(await new SavedItemRepo(db, userId).list()).toHaveLength(1);
  });

  it("マージ時にユーザーが書いたメモを上書きしない", async () => {
    await service.save(userId, saveInput({ id: uuid(1), note: "最初のメモ" }));
    await service.save(userId, saveInput({ id: uuid(2), note: "あとから来たメモ" }));

    const detail = await service.get(userId, uuid(1));
    expect(detail.userContext.note).toBe("最初のメモ");
  });

  it("空いているフィールドにはマージで値が入る", async () => {
    await service.save(userId, saveInput({ id: uuid(1) })); // note なし
    await service.save(userId, saveInput({ id: uuid(2), note: "あとから来たメモ" }));

    const detail = await service.get(userId, uuid(1));
    expect(detail.userContext.note).toBe("あとから来たメモ");
  });

  it("他人のアイテムは取得できない", async () => {
    const { item } = await service.save(userId, saveInput());
    await expect(service.get(otherUserId, item.id)).rejects.toThrow(/item not found/);
  });

  it("URL 付きの保存は fetch_metadata ジョブを積む(保存自体はジョブを待たない)", async () => {
    await service.save(userId, saveInput());
    expect(queue.jobs.map((j) => j.task)).toContain("fetch_metadata");
  });

  it("URL の無いアイデアは enrich に直行する", async () => {
    await service.save(
      userId,
      saveInput({ id: uuid(3), url: undefined, title: "ふと思いついたこと" }),
    );
    expect(queue.jobs.map((j) => j.task)).toContain("enrich");
  });

  it("URL から種類とサービスを推定する", async () => {
    const { item } = await service.save(
      userId,
      saveInput({ id: uuid(4), url: "https://www.instagram.com/p/abc123/" }),
    );
    expect(item.type).toBe("post");
    expect(item.sourceService).toBe("instagram");
  });

  describe("状態遷移", () => {
    it("done にすると doneAt が自動で入る(ユーザーに日付を入力させない)", async () => {
      const { item } = await service.save(userId, saveInput());
      const done = await service.patch(userId, item.id, { status: "done" });

      expect(done.status).toBe("done");
      expect(done.doneAt).not.toBeNull();
    });

    it("saved に戻すと予定・完了日時が消える", async () => {
      const { item } = await service.save(userId, saveInput());
      await service.patch(userId, item.id, { status: "done" });
      const back = await service.patch(userId, item.id, { status: "saved" });

      expect(back.doneAt).toBeNull();
      expect(back.plannedAt).toBeNull();
    });

    it("アーカイブは status と直交する(done のままアーカイブできる)", async () => {
      const { item } = await service.save(userId, saveInput());
      await service.patch(userId, item.id, { status: "done" });
      const archived = await service.patch(userId, item.id, { archived: true });

      expect(archived.archivedAt).not.toBeNull();
      expect(archived.status).toBe("done");
      expect(archived.doneAt).not.toBeNull();
    });

    it("メモを変えると user_context の embedding 再生成を積む", async () => {
      const { item } = await service.save(userId, saveInput());
      queue.jobs.length = 0;
      await service.patch(userId, item.id, { note: "やっぱりこっち" });

      expect(queue.jobs.map((j) => j.task)).toContain("embed");
    });
  });

  it("削除は tombstone を立て、一覧から消える", async () => {
    const { item } = await service.save(userId, saveInput());
    await service.delete(userId, item.id);

    expect(await service.listRecent(userId)).toHaveLength(0);
    await expect(service.get(userId, item.id)).rejects.toThrow(/item not found/);
  });

  it("削除済みと同じ URL は再保存できる(dedupe は生存アイテムのみ対象)", async () => {
    const first = await service.save(userId, saveInput({ id: uuid(1) }));
    await service.delete(userId, first.item.id);

    const again = await service.save(userId, saveInput({ id: uuid(2) }));
    expect(again.created).toBe(true);
    expect(again.item.id).toBe(uuid(2));
  });
});
