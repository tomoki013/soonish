import { describe, expect, it, vi, afterEach } from "vitest";
import { S3BlobStore, s3BlobStoreFromEnv } from "./s3.js";
import { createBlobStore } from "./factory.js";
import { LocalBlobStore } from "./index.js";

/**
 * 実際の R2 は叩かない。fetch を差し替えて、**署名リクエストの形**だけを固定する。
 * ここが崩れると本番でだけ 403 になり、原因が分からなくなる。
 */
function captureFetch(response: Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(response.clone());
  });
  return { calls, spy };
}

function store() {
  return new S3BlobStore({
    endpoint: "https://acct123.r2.cloudflarestorage.com",
    bucket: "soonish-imports",
    accessKeyId: "AKIAEXAMPLE",
    secretAccessKey: "secret",
    region: "auto",
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("S3BlobStore の署名", () => {
  it("バケットとキーを含む URL に PUT する", async () => {
    const { calls } = captureFetch(new Response(null, { status: 200 }));
    await store().put("imports/user-1/export.zip", new Uint8Array([1, 2, 3]));

    expect(calls[0]?.url).toBe(
      "https://acct123.r2.cloudflarestorage.com/soonish-imports/imports/user-1/export.zip",
    );
    expect(calls[0]?.init.method).toBe("PUT");
  });

  it("SigV4 のヘッダを揃える", async () => {
    const { calls } = captureFetch(new Response(null, { status: 200 }));
    await store().put("a.zip", new Uint8Array([1]));

    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["authorization"]).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\//);
    expect(headers["authorization"]).toContain("SignedHeaders=host;x-amz-content-sha256;x-amz-date");
    // 本文のハッシュを署名に含める(UNSIGNED-PAYLOAD で誤魔化さない)
    expect(headers["x-amz-content-sha256"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("キーに空白や日本語が入ってもエスケープする", async () => {
    const { calls } = captureFetch(new Response(null, { status: 200 }));
    await store().put("imports/私の 保存.zip", new Uint8Array([1]));

    expect(calls[0]?.url).toContain("%E7%A7%81%E3%81%AE%20");
    // 区切りの / は残す。潰すとキーの階層が壊れる
    expect(calls[0]?.url).toContain("/soonish-imports/imports/");
  });

  it("存在しないキーの get は null(例外にしない)", async () => {
    captureFetch(new Response("not found", { status: 404 }));
    expect(await store().get("missing.zip")).toBeNull();
  });

  it("存在しないキーの delete は成功として扱う(cleanup の二重実行に耐える)", async () => {
    captureFetch(new Response(null, { status: 404 }));
    await expect(store().delete("missing.zip")).resolves.toBeUndefined();
  });

  it("その他の失敗は例外にする", async () => {
    captureFetch(new Response("AccessDenied", { status: 403 }));
    await expect(store().get("a.zip")).rejects.toThrow(/403/);
  });
});

describe("置き場所の選択", () => {
  it("S3 の設定が揃っていれば S3 を使う", () => {
    const store = createBlobStore({
      BLOB_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
      BLOB_S3_BUCKET: "b",
      BLOB_S3_ACCESS_KEY_ID: "k",
      BLOB_S3_SECRET_ACCESS_KEY: "s",
    } as NodeJS.ProcessEnv);
    expect(store).toBeInstanceOf(S3BlobStore);
  });

  it("設定が欠けていたらローカルに落とす(中途半端に S3 を使わない)", () => {
    const store = createBlobStore({
      BLOB_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
      BLOB_S3_BUCKET: "b",
      // 鍵が無い
    } as NodeJS.ProcessEnv);
    expect(store).toBeInstanceOf(LocalBlobStore);
  });

  it("環境変数が空なら null(呼び出し側が判断できる)", () => {
    expect(s3BlobStoreFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
  });
});
