/**
 * BlobStore のローカル実装。
 *
 * v1 の Import はアップロードを一時的に置ければよく、CDN 配信も署名 URL も要らない。
 * 本番でコンテナを複数台にするときは、この差し替え先として S3/R2 実装を足す
 * (`BlobStore` のメソッドは 3 つだけなので置き換えは局所で済む)。
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { BlobStore } from "@soonish/domain";

/**
 * 既定の置き場所。
 *
 * **相対パスを cwd 基準で解決してはいけない。** API は apps/api、ワーカーは
 * apps/worker から起動されるため、同じ `./.data/blobs` が別の場所を指し、
 * ワーカーがアップロードを見つけられなくなる(実際に踏んだ)。
 * このファイルの位置から解決すれば、どちらのプロセスでも同じ場所になる。
 * 本番(コンテナ)では BLOB_STORE_PATH に絶対パスかボリュームを指定する。
 */
export function defaultBlobStoreRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".data/blobs");
}

export class LocalBlobStore implements BlobStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  /**
   * キーは内部生成だが、パス結合の前に必ず検証する。
   * ここを素通りさせると `../` でルート外に書けてしまう。
   */
  private pathFor(key: string): string {
    const full = resolve(join(this.root, key));
    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new Error(`不正なオブジェクトキーです: ${key}`);
    }
    return full;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const buffer = await readFile(this.pathFor(key));
      return new Uint8Array(buffer);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}

/** テスト用。プロセス内にだけ持つ */
export class InMemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, Uint8Array>();

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.blobs.set(key, bytes);
  }

  async get(key: string): Promise<Uint8Array | null> {
    return this.blobs.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.blobs.delete(key);
  }
}
