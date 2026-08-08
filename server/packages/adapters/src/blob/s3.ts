/**
 * S3 互換ストレージ(Cloudflare R2 / AWS S3 / MinIO)への BlobStore 実装。
 *
 * SDK を入れずに SigV4 を自前で署名しているのは、使う操作が PUT / GET / DELETE の
 * 3 つだけで、`@aws-sdk/client-s3` の依存を丸ごと抱える理由が無いため。
 * 増やすときは SDK に置き換えてよい(BlobStore の口は 3 つしかない)。
 *
 * R2 の場合:
 *   BLOB_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
 *   BLOB_S3_BUCKET=soonish-imports
 *   BLOB_S3_REGION=auto
 */
import { createHash, createHmac } from "node:crypto";
import type { BlobStore } from "@soonish/domain";

export interface S3BlobStoreOptions {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 は "auto"。S3 は "ap-northeast-1" など */
  region?: string;
}

const SERVICE = "s3";
const UNSIGNED_PAYLOAD_ALGORITHM = "AWS4-HMAC-SHA256";

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** キーの各セグメントをエスケープする。`/` は区切りとして残す */
function encodeKey(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export class S3BlobStore implements BlobStore {
  private readonly endpoint: URL;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly region: string;

  constructor(options: S3BlobStoreOptions) {
    this.endpoint = new URL(options.endpoint);
    this.bucket = options.bucket;
    this.accessKeyId = options.accessKeyId;
    this.secretAccessKey = options.secretAccessKey;
    this.region = options.region ?? "auto";
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const response = await this.send("PUT", key, bytes);
    if (!response.ok) throw await this.toError("put", key, response);
  }

  async get(key: string): Promise<Uint8Array | null> {
    const response = await this.send("GET", key);
    if (response.status === 404) return null;
    if (!response.ok) throw await this.toError("get", key, response);
    return new Uint8Array(await response.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const response = await this.send("DELETE", key);
    // 既に無いのは成功として扱う。cleanup が二重に走っても壊れないように
    if (!response.ok && response.status !== 404) {
      throw await this.toError("delete", key, response);
    }
  }

  private async toError(operation: string, key: string, response: Response): Promise<Error> {
    // 本文には署名やキーが含まれ得るので、そのままユーザーには出さない
    const body = await response.text().catch(() => "");
    return new Error(
      `S3 ${operation} failed for ${key}: ${response.status} ${body.slice(0, 200)}`,
    );
  }

  private async send(
    method: "PUT" | "GET" | "DELETE",
    key: string,
    body?: Uint8Array,
  ): Promise<Response> {
    const url = new URL(`/${this.bucket}/${encodeKey(key)}`, this.endpoint);
    const payloadHash = sha256Hex(body ?? "");
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);

    const headers: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };

    const signedHeaders = Object.keys(headers).sort();
    const canonicalHeaders = signedHeaders.map((h) => `${h}:${headers[h]}\n`).join("");
    const signedHeaderList = signedHeaders.join(";");

    const canonicalRequest = [
      method,
      url.pathname,
      "", // クエリは使わない
      canonicalHeaders,
      signedHeaderList,
      payloadHash,
    ].join("\n");

    const scope = `${dateStamp}/${this.region}/${SERVICE}/aws4_request`;
    const stringToSign = [
      UNSIGNED_PAYLOAD_ALGORITHM,
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${this.secretAccessKey}`, dateStamp), this.region), SERVICE),
      "aws4_request",
    );
    const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");

    headers["authorization"] =
      `${UNSIGNED_PAYLOAD_ALGORITHM} Credential=${this.accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaderList}, Signature=${signature}`;

    return fetch(url, {
      method,
      headers,
      ...(body ? { body } : {}),
    });
  }
}

/**
 * 環境変数から S3/R2 のストアを組み立てる。
 * 必要な変数が揃っていなければ null を返し、呼び出し側がローカル実装に落とす。
 */
export function s3BlobStoreFromEnv(env: NodeJS.ProcessEnv = process.env): S3BlobStore | null {
  const endpoint = env["BLOB_S3_ENDPOINT"];
  const bucket = env["BLOB_S3_BUCKET"];
  const accessKeyId = env["BLOB_S3_ACCESS_KEY_ID"];
  const secretAccessKey = env["BLOB_S3_SECRET_ACCESS_KEY"];

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;

  return new S3BlobStore({
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    ...(env["BLOB_S3_REGION"] ? { region: env["BLOB_S3_REGION"] } : {}),
  });
}
