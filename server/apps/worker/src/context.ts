/**
 * ワーカーが使う依存の束。テストでは偽物を差し込む。
 */
import type { Database } from "@soonish/db";
import type { EmbeddingProvider, EnrichmentProvider } from "@soonish/adapters";
import type { BlobStore, ImportService, JobQueue } from "@soonish/domain";

/** 画像の複製先。未設定なら元 URL のまま使う */
export interface ObjectStore {
  /** 保存済みオブジェクトの URL がこの接頭辞で始まる(取得済み判定に使う) */
  readonly publicPrefix: string;
  putFromUrl(key: string, sourceUrl: string): Promise<string>;
}

export interface WorkerContext {
  db: Database;
  jobs: JobQueue;
  enrichment: EnrichmentProvider;
  embedding: EmbeddingProvider;
  objectStore: ObjectStore | null;
  /** Import のアップロード置き場。API が書いたものをここから読む(設計書 §9.1) */
  blobStore: BlobStore;
  importService: ImportService;
}
