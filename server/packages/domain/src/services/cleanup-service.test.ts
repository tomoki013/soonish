import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { CleanupService } from "./cleanup-service.js";
import { CollectionRepo } from "../repos/collection-repo.js";
import { ItemService } from "./item-service.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { UserRepo } from "../repos/user-repo.js";
import { noopJobQueue, type BlobStore, type Clock } from "../ports.js";

const testDb: TestDatabase | null = await createTestDatabase();

afterAll(async () => {
  await testDb?.close();
});

/** 消された鍵を覚えておくだけのストア */
function recordingBlobStore(): BlobStore & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    async put() {},
    async get() {
      return null;
    },
    async delete(key) {
      deleted.push(key);
    },
  };
}

const fixedClock = (iso: string): Clock => ({ now: () => new Date(iso) });
const NOW = "2026-08-08T00:00:00.000Z";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe.skipIf(!testDb)("CleanupService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let blobStore: ReturnType<typeof recordingBlobStore>;
  let service: CleanupService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("cleanup-user", null)).id;
    blobStore = recordingBlobStore();
    service = new CleanupService(db, blobStore, fixedClock(NOW));
  });

  it("期限切れの scope_token を消し、生きているものは残す", async () => {
    await db.insert(schema.scopeTokens).values([
      {
        userId,
        tokenHash: "dead",
        kind: "everything",
        expiresAt: new Date("2026-08-07T00:00:00Z"),
      },
      {
        userId,
        tokenHash: "alive",
        kind: "everything",
        expiresAt: new Date("2026-08-09T00:00:00Z"),
      },
    ]);

    const result = await service.run();

    expect(result.deletedScopeTokens).toBe(1);
    const remaining = await db.select().from(schema.scopeTokens);
    expect(remaining.map((r) => r.tokenHash)).toEqual(["alive"]);
  });

  it("使われなかった認可コードを消す", async () => {
    await db.insert(schema.oauthClients).values({
      clientId: "client-1",
      method: "dcr",
      metadata: {},
    });
    await db.insert(schema.oauthGrants).values({
      clientId: "client-1",
      scopes: ["read"],
      expiresAt: new Date("2026-08-07T23:00:00Z"),
    });

    expect((await service.run()).deletedOauthGrants).toBe(1);
  });

  it("PAT(無期限トークン)は消さない", async () => {
    await db.insert(schema.oauthTokens).values([
      {
        userId,
        clientId: "grok",
        kind: "pat",
        tokenHash: "pat-hash",
        scopes: ["read"],
        expiresAt: null,
      },
      {
        userId,
        clientId: "chatgpt",
        kind: "access",
        tokenHash: "expired-hash",
        scopes: ["read"],
        expiresAt: new Date("2026-08-07T00:00:00Z"),
      },
    ]);

    const result = await service.run();

    expect(result.deletedOauthTokens).toBe(1);
    const remaining = await db.select().from(schema.oauthTokens);
    expect(remaining.map((r) => r.kind)).toEqual(["pat"]);
  });

  it("72 時間放置された承認待ちを expired にする(削除はしない)", async () => {
    await db.insert(schema.pendingWrites).values({
      userId,
      operation: "set_status",
      payload: {},
      status: "pending",
      createdAt: new Date("2026-08-01T00:00:00Z"),
    });

    expect((await service.run()).expiredPendingWrites).toBe(1);

    const [row] = await db.select().from(schema.pendingWrites);
    expect(row?.status).toBe("expired");
    expect(row?.resolvedAt).not.toBeNull();
  });

  it("最近の承認待ちには触らない", async () => {
    await db.insert(schema.pendingWrites).values({
      userId,
      operation: "set_status",
      payload: {},
      status: "pending",
      createdAt: new Date("2026-08-07T23:00:00Z"),
    });

    expect((await service.run()).expiredPendingWrites).toBe(0);
  });

  it("終了済みジョブに残ったアップロードを消す", async () => {
    await db.insert(schema.importJobs).values([
      {
        userId,
        provider: "instagram",
        status: "failed",
        fileKey: "imports/leftover.zip",
        finishedAt: new Date("2026-08-07T00:00:00Z"),
      },
      // 確認待ち(finishedAt なし)は消さない。ユーザーがこれから押す
      {
        userId,
        provider: "instagram",
        status: "preview_ready",
        fileKey: "imports/pending.zip",
        finishedAt: null,
      },
    ]);

    const result = await service.run();

    expect(result.deletedImportBlobs).toBe(1);
    expect(blobStore.deleted).toEqual(["imports/leftover.zip"]);

    const rows = await db.select().from(schema.importJobs);
    expect(rows.filter((r) => r.fileKey !== null)).toHaveLength(1);
  });

  it("何も期限切れでなければ何も消さない", async () => {
    const items = new ItemService({ db, jobs: noopJobQueue });
    await items.save(userId, {
      id: uuid(1),
      url: "https://example.com/a",
      source: { method: "app" },
    });

    const result = await service.run();

    expect(Object.values(result).every((n) => n === 0)).toBe(true);
    expect(await new SavedItemRepo(db, userId).list({ limit: 10 })).toHaveLength(1);
  });

  it("退会から 30 日経ったユーザーを関連データごと消す", async () => {
    const items = new ItemService({ db, jobs: noopJobQueue });
    await items.save(userId, {
      id: uuid(2),
      url: "https://example.com/b",
      source: { method: "app" },
    });
    await new CollectionRepo(db, userId).create({ id: uuid(3), name: "行きたい店" });

    await db
      .update(schema.users)
      .set({ deletedAt: new Date("2026-06-01T00:00:00Z") })
      .where(eq(schema.users.id, userId));

    expect(await service.purgeDeletedUsers()).toBe(1);
    expect(await db.select().from(schema.savedItems)).toHaveLength(0);
    expect(await db.select().from(schema.collections)).toHaveLength(0);
  });

  it("猶予期間中の退会ユーザーは消さない", async () => {
    await db
      .update(schema.users)
      .set({ deletedAt: new Date("2026-08-01T00:00:00Z") })
      .where(eq(schema.users.id, userId));

    expect(await service.purgeDeletedUsers()).toBe(0);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });
});
