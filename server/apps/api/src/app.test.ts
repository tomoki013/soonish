import { describe, expect, it } from "vitest";
import { AppError, noopJobQueue } from "@soonish/domain";
import { InMemoryBlobStore } from "@soonish/adapters";
import { createApp } from "./app.js";
import type { ApiDeps } from "./deps.js";

/** ルートの振る舞いだけを見るので、依存はすべて偽物でよい */
function fakeDeps(overrides: Partial<ApiDeps> = {}): ApiDeps {
  return {
    revision: "test-rev",
    db: {} as ApiDeps["db"],
    itemService: {} as ApiDeps["itemService"],
    importService: {} as ApiDeps["importService"],
    blobStore: new InMemoryBlobStore(),
    jobs: noopJobQueue,
    syncService: {} as ApiDeps["syncService"],
    userRepo: {} as ApiDeps["userRepo"],
    // 本物の TokenService と同じく、検証できないトークンは AppError を投げる
    tokenService: {
      async verifyAccessToken() {
        throw new AppError("unauthorized", "アクセストークンが無効か期限切れです");
      },
    } as unknown as ApiDeps["tokenService"],
    appleVerifier: {} as ApiDeps["appleVerifier"],
    scopeService: {} as ApiDeps["scopeService"],
    queryEmbedder: null,
    ...overrides,
  };
}

describe("api app", () => {
  it("/health が ok を返す", async () => {
    const res = await createApp(fakeDeps()).request("/health");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "ok", revision: "test-rev" });
  });

  it("未知のルートはエラー封筒の 404", async () => {
    const res = await createApp(fakeDeps()).request("/nope");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; retryable: boolean } };
    expect(body.error.code).toBe("not_found");
    expect(body.error.retryable).toBe(false);
  });

  it("/v1 配下は認証必須。トークンが無ければ 401", async () => {
    const res = await createApp(fakeDeps()).request("/v1/items");
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthorized");
  });

  it("未認証では /v1 配下のルートの存在を漏らさない(存在しないパスも 401)", async () => {
    const res = await createApp(fakeDeps()).request("/v1/secret-route-that-does-not-exist");
    expect(res.status).toBe(401);
  });

  it("不正な Bearer トークンは 401", async () => {
    const deps = fakeDeps();
    const res = await createApp(deps).request("/v1/items", {
      headers: { authorization: "Bearer garbage" },
    });
    expect(res.status).toBe(401);
  });
});
