import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import { schema } from "@soonish/db";
import { AiSetupService } from "./ai-setup-service.js";
import { ConnectionRepo } from "../repos/connection-repo.js";
import { FeatureFlagRepo } from "../repos/feature-flag-repo.js";
import { UserRepo } from "../repos/user-repo.js";

const testDb: TestDatabase | null = await createTestDatabase();

describe.skipIf(!testDb)("AiSetupService(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let setup: AiSetupService;

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("ai-setup-user", null)).id;
    setup = new AiSetupService(db, "https://mcp.soonish.app/mcp");
  });

  it("4 サービスすべてを返し、コピーする MCP URL を添える", async () => {
    const overview = await setup.overview(userId);
    expect(overview.mcpUrl).toBe("https://mcp.soonish.app/mcp");
    expect(overview.services.map((s) => s.service)).toEqual([
      "chatgpt",
      "claude",
      "grok",
      "gemini",
    ]);
  });

  it("未接続のサービスは available で、手順が入っている", async () => {
    const chatgpt = (await setup.overview(userId)).services.find((s) => s.service === "chatgpt");
    expect(chatgpt?.state).toBe("available");
    expect(chatgpt?.method).toBe("connector_url");
    expect(chatgpt?.steps.length).toBeGreaterThan(0);
    // プラン要件は詰まる前に伝える
    expect(chatgpt?.steps.join(" ")).toMatch(/Plus/);
  });

  it("Gemini は unsupported として理由つきで返る(設計書 §10.0)", async () => {
    const gemini = (await setup.overview(userId)).services.find((s) => s.service === "gemini");
    expect(gemini?.state).toBe("unsupported");
    expect(gemini?.method).toBe("unsupported");
    expect(gemini?.unsupportedReason).toMatch(/カスタムコネクタ/);
    expect(gemini?.steps).toEqual([]);
  });

  it("Grok は PAT 方式(OAuth ではなく Bearer 直指定のため)", async () => {
    const grok = (await setup.overview(userId)).services.find((s) => s.service === "grok");
    expect(grok?.method).toBe("personal_access_token");
  });

  it("接続済みのサービスは connected になり、書き込み方針が見える", async () => {
    await db.insert(schema.aiConnections).values({
      userId,
      service: "claude",
      oauthClientId: "dcr_test",
      writeMode: "confirm",
    });

    const claude = (await setup.overview(userId)).services.find((s) => s.service === "claude");
    expect(claude?.state).toBe("connected");
    expect(claude?.writeMode).toBe("confirm");
    expect(claude?.connectionId).not.toBeNull();
  });

  it("feature flag で Gemini を解放できる(対応開始時にリリース不要)", async () => {
    await new FeatureFlagRepo(db).setGlobal("ai.gemini.connect", true);

    const gemini = (await setup.overview(userId)).services.find((s) => s.service === "gemini");
    expect(gemini?.state).toBe("available");
  });

  it("feature flag で手順の文言を差し替えられる(各社 UI の変更に追従)", async () => {
    await new FeatureFlagRepo(db).setGlobal("ai.claude.steps", ["新しい手順1", "新しい手順2"]);

    const claude = (await setup.overview(userId)).services.find((s) => s.service === "claude");
    expect(claude?.steps.slice(0, 2)).toEqual(["新しい手順1", "新しい手順2"]);
  });

  it("接続解除したサービスは available に戻る", async () => {
    const rows = await db
      .insert(schema.aiConnections)
      .values({ userId, service: "chatgpt", oauthClientId: "dcr_x", writeMode: "confirm" })
      .returning();

    await new ConnectionRepo(db, userId).revoke(rows[0]!.id);

    const chatgpt = (await setup.overview(userId)).services.find((s) => s.service === "chatgpt");
    expect(chatgpt?.state).toBe("available");
  });
});

describe.skipIf(!testDb)("FeatureFlagRepo(実DB)", () => {
  const db = testDb!.db;
  let userId: string;

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("flag-user", null)).id;
  });

  it("DB が空でもコード既定で動く(初期セットアップ不要)", async () => {
    const flags = await new FeatureFlagRepo(db).resolveAll(userId);
    expect(flags["ai.chatgpt.connect"]).toBe(true);
    expect(flags["ai.gemini.connect"]).toBe(false);
  });

  it("グローバル設定がコード既定を上書きする", async () => {
    const repo = new FeatureFlagRepo(db);
    await repo.setGlobal("rediscover.enabled", false);
    expect((await repo.resolveAll(userId))["rediscover.enabled"]).toBe(false);
  });
});

// 接続はファイル全体で 1 つ。describe ごとに閉じると後続の describe が落ちる
afterAll(async () => {
  await testDb?.close();
});
