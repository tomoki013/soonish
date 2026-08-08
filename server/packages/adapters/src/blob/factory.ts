/**
 * 置き場所の選択を 1 箇所にまとめる。
 *
 * API とワーカーが**別々に判断すると、片方が S3・片方がローカルという
 * 事故が起きる**(相対パスの解決で同じ形の事故を既に踏んだ。設計書 §9.6)。
 * どちらも必ずこの関数を通す。
 */
import type { BlobStore } from "@soonish/domain";
import { LocalBlobStore, defaultBlobStoreRoot } from "./index.js";
import { s3BlobStoreFromEnv } from "./s3.js";

export function createBlobStore(env: NodeJS.ProcessEnv = process.env): BlobStore {
  // S3/R2 の設定が揃っていればそちらを優先する。複数台構成ではこれが必須
  const s3 = s3BlobStoreFromEnv(env);
  if (s3) return s3;

  return new LocalBlobStore(env["BLOB_STORE_PATH"] ?? defaultBlobStoreRoot());
}
