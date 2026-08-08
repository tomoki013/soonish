import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "@soonish/db/testing";
import {
  ConnectionRepo,
  ItemService,
  ScopeService,
  UserRepo,
  noopJobQueue,
} from "@soonish/domain";
import { handleMcpRequest } from "./server.js";
import { SUPPORTED_PROTOCOL_VERSIONS, negotiate } from "./protocol.js";
import { allTools } from "./tools.js";
import type { ToolContext } from "./tools.js";

const testDb: TestDatabase | null = await createTestDatabase();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const READ_WRITE = ["soonish:read", "soonish:write"];
const READ_ONLY = ["soonish:read"];

describe("プロトコル世代の折衝(設計書 §10.1)", () => {
  it("2026-07-28 は _meta からバージョンを読む", () => {
    const ctx = negotiate(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
      },
      null,
    );
    expect(ctx.version).toBe("2026-07-28");
    expect(ctx.stateless).toBe(true);
  });

  it("旧世代は initialize の protocolVersion を読む", () => {
    const ctx = negotiate(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      null,
    );
    expect(ctx.version).toBe("2025-06-18");
    expect(ctx.stateless).toBe(false);
  });

  it("ヒントが無ければ旧世代として扱う(接続できない方が損失が大きい)", () => {
    expect(negotiate({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null).version).toBe(
      "2025-06-18",
    );
  });

  it("未知の新しいバージョンは、話せる中で最も近いものに寄せる", () => {
    const ctx = negotiate(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } },
      },
      null,
    );
    expect(SUPPORTED_PROTOCOL_VERSIONS).toContain(ctx.version);
  });
});

describe("ツール定義", () => {
  it("ChatGPT 互換の search / fetch エイリアスが存在する(削除禁止)", () => {
    const names = allTools().map((t) => t.name);
    expect(names).toContain("search");
    expect(names).toContain("fetch");
  });

  it("削除系・一括変更系のツールは提供しない(Brief §13)", () => {
    for (const tool of allTools()) {
      expect(tool.name).not.toMatch(/delete|remove|destroy|bulk|purge/i);
    }
  });

  it("すべてのツールに「いつ呼ぶか」を含む説明がある", () => {
    for (const tool of allTools()) {
      expect(tool.description.length, `${tool.name} の説明が短すぎる`).toBeGreaterThan(30);
    }
  });
});

describe.skipIf(!testDb)("MCP サーバー(実DB)", () => {
  const db = testDb!.db;
  let userId: string;
  let ctx: ToolContext;
  let queued: { operation: string; payload: Record<string, unknown> }[];

  beforeEach(async () => {
    await testDb!.truncateAll();
    userId = (await new UserRepo(db).findOrCreateByAppleSub("mcp-user", null)).id;
    queued = [];

    const itemService = new ItemService({ db, jobs: noopJobQueue });
    await itemService.save(userId, {
      id: uuid(1),
      url: "https://example.com/cafe",
      title: "代々木の白いカフェ",
      note: "彼女と行きたい",
      intent: "want_to_go",
      source: { method: "app" },
    });

    ctx = {
      db,
      userId,
      itemService,
      scopeService: new ScopeService(db),
      queryEmbedder: null,
      writeMode: "confirm",
      service: "claude",
      queueWrite: async (operation, payload) => {
        queued.push({ operation, payload });
      },
    };
  });

  afterAll(async () => {
    await testDb?.close();
  });

  const call = (method: string, params?: Record<string, unknown>, scopes = READ_WRITE) =>
    handleMcpRequest({ jsonrpc: "2.0", id: 1, method, params }, ctx, { scopes });

  it("server/discover が対応バージョンを返す(2026-07-28)", async () => {
    const response = await call("server/discover");
    const result = (response as { result: { protocolVersions: string[] } }).result;
    expect(result.protocolVersions).toContain("2026-07-28");
  });

  it("initialize にも応答するが、サーバー状態は持たない", async () => {
    const response = await call("initialize", { protocolVersion: "2025-06-18" });
    expect((response as { result: { protocolVersion: string } }).result.protocolVersion).toBe(
      "2025-06-18",
    );
  });

  it("notifications/initialized は応答しない", async () => {
    const response = await handleMcpRequest(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      ctx,
      { scopes: READ_WRITE },
    );
    expect(response).toBeNull();
  });

  it("read スコープだけの接続には write ツールを見せない", async () => {
    const response = await call("tools/list", undefined, READ_ONLY);
    const tools = (response as { result: { tools: { name: string }[] } }).result.tools;
    const names = tools.map((t) => t.name);
    expect(names).toContain("search_items");
    expect(names).not.toContain("save_item");
    expect(names).not.toContain("set_status");
  });

  it("すべてのツールに注釈を付ける(コネクタディレクトリ審査の必須要件)", async () => {
    const response = await call("tools/list", undefined, READ_WRITE);
    const tools = (response as {
      result: { tools: { name: string; annotations?: Record<string, unknown> }[] };
    }).result.tools;

    // 1 つでも欠けていると審査で落ちる
    expect(tools.every((t) => t.annotations !== undefined)).toBe(true);

    const search = tools.find((t) => t.name === "search_items");
    expect(search?.annotations?.["readOnlyHint"]).toBe(true);

    const save = tools.find((t) => t.name === "save_item");
    expect(save?.annotations?.["readOnlyHint"]).toBe(false);

    // delete は MCP に出していないので、破壊的なツールは存在しない(§14)
    expect(tools.every((t) => t.annotations?.["destructiveHint"] === false)).toBe(true);
  });

  it("2026-07-28 では resultType と ttlMs が付く", async () => {
    const response = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
      },
      ctx,
      { scopes: READ_WRITE },
    );
    const result = (response as { result: Record<string, unknown> }).result;
    expect(result["resultType"]).toBe("complete");
    expect(result["ttlMs"]).toBeTypeOf("number");
    expect(result["cacheScope"]).toBe("private");
  });

  it("旧世代には resultType を付けない(混乱を避ける)", async () => {
    const response = await call("tools/list", { _meta: {} });
    const result = (response as { result: Record<string, unknown> }).result;
    expect(result["resultType"]).toBeUndefined();
  });

  it("search_items が保存物を引き、軽量表現で返す", async () => {
    const response = await call("tools/call", {
      name: "search_items",
      arguments: { query: "カフェ" },
    });
    const result = (response as { result: { structuredContent: { results: unknown[] } } }).result;
    const first = result.structuredContent.results[0] as Record<string, unknown>;

    expect(first["id"]).toBe(uuid(1));
    expect(first["user_note"]).toBe("彼女と行きたい");
    // 本文や AI 推定値は一覧に含めない(トークン節約)
    expect(first).not.toHaveProperty("ai_inferred");
  });

  it("get_item はユーザー入力と AI 推定を分けて返す(設計書 §5)", async () => {
    const response = await call("tools/call", {
      name: "get_item",
      arguments: { item_id: uuid(1) },
    });
    const detail = (response as { result: { structuredContent: Record<string, unknown> } }).result
      .structuredContent;

    expect(detail).toHaveProperty("userContext");
    expect(detail).toHaveProperty("aiInferred");
    expect((detail["userContext"] as { note: string }).note).toBe("彼女と行きたい");
  });

  it("ChatGPT 互換の search が id/title/url 形式で返す", async () => {
    const response = await call("tools/call", { name: "search", arguments: { query: "カフェ" } });
    const results = (
      response as { result: { structuredContent: { results: Record<string, unknown>[] } } }
    ).result.structuredContent.results;

    expect(results[0]).toHaveProperty("id");
    expect(results[0]).toHaveProperty("title");
    expect(results[0]).toHaveProperty("url");
  });

  it("write_mode=confirm では即時実行せず承認待ちに積む(設計書 §12)", async () => {
    const response = await call("tools/call", {
      name: "set_status",
      arguments: { item_id: uuid(1), status: "planned" },
    });
    const result = (response as { result: { structuredContent: { status: string } } }).result;

    expect(result.structuredContent.status).toBe("pending_approval");
    expect(queued.map((q) => q.operation)).toEqual(["set_status"]);

    // 実際にはまだ変わっていない
    const item = await ctx.itemService.get(userId, uuid(1));
    expect(item.status).toBe("saved");
  });

  it("write_mode=auto なら即時に反映される", async () => {
    ctx.writeMode = "auto";
    await call("tools/call", {
      name: "set_status",
      arguments: { item_id: uuid(1), status: "planned" },
    });

    const item = await ctx.itemService.get(userId, uuid(1));
    expect(item.status).toBe("planned");
    expect(queued).toHaveLength(0);
  });

  it("write_mode=deny なら拒否し、承認待ちにも積まない", async () => {
    ctx.writeMode = "deny";
    const response = await call("tools/call", {
      name: "set_status",
      arguments: { item_id: uuid(1), status: "done" },
    });
    const result = (response as { result: { isError: boolean; content: { text: string }[] } })
      .result;

    expect(result.isError).toBe(true);
    expect(queued).toHaveLength(0);
  });

  it("read スコープで write ツールを呼んでも実行されない", async () => {
    const response = await call(
      "tools/call",
      { name: "save_item", arguments: { url: "https://example.com/x" } },
      READ_ONLY,
    );
    expect((response as { result: { isError: boolean } }).result.isError).toBe(true);
    expect(queued).toHaveLength(0);
  });

  it("存在しない id では、AI が回復できる案内を返す", async () => {
    const response = await call("tools/call", {
      name: "get_item",
      arguments: { item_id: uuid(99) },
    });
    const result = (response as { result: { isError: boolean; content: { text: string }[] } })
      .result;

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/search_items/);
  });

  it("ツール実行の失敗はプロトコルエラーにしない(会話を止めない)", async () => {
    const response = await call("tools/call", {
      name: "get_item",
      arguments: { item_id: "not-a-uuid" },
    });
    expect(response).not.toHaveProperty("error");
    expect((response as { result: { isError: boolean } }).result.isError).toBe(true);
  });

  it("未知のメソッドは JSON-RPC の methodNotFound", async () => {
    const response = await call("does/not/exist");
    expect((response as { error: { code: number } }).error.code).toBe(-32601);
  });

  it("confirm → 承認待ちに残る → 承認で反映、という流れが通る", async () => {
    // 本番と同じく、承認待ちを DB に積む queueWrite に差し替える
    const connections = new ConnectionRepo(db, userId);
    ctx.queueWrite = async (operation, payload, itemId) => {
      await connections.queueWrite({
        connectionId: null,
        operation,
        payload,
        itemId: itemId ?? null,
      });
    };

    await call("tools/call", {
      name: "add_note",
      arguments: { item_id: uuid(1), note: "駅から近いらしい" },
    });

    // この時点ではまだ反映されていない
    const beforeApproval = await ctx.itemService.get(userId, uuid(1));
    expect(beforeApproval.userContext.note).toBe("彼女と行きたい");

    const pending = await connections.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.operation).toBe("add_note");

    // アプリ側での承認相当(実際の適用は connections ルートが同じ Service を呼ぶ)
    await ctx.itemService.patch(userId, uuid(1), { note: "駅から近いらしい" }, "ai:claude");
    await connections.resolvePending(pending[0]!.id, "approved");

    const item = await ctx.itemService.get(userId, uuid(1));
    expect(item.userContext.note).toBe("駅から近いらしい");
    expect(await connections.listPending()).toHaveLength(0);
  });

});
