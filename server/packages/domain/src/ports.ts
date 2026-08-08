/**
 * ドメインが外界に要求する能力(ポート)。実装は apps 側で注入する。
 *
 * こうしておくと Domain Services をインフラなしでテストでき、
 * ワーカーだけ別言語に切り出す将来の余地(設計書 §19)も保てる。
 */

/** バックグラウンドジョブの投入(設計書 §13) */
export interface JobQueue {
  add(
    taskName: string,
    payload: Record<string, unknown>,
    options?: JobOptions,
  ): Promise<void>;
}

export interface JobOptions {
  /**
   * この時間だけ待ってから実行する。
   * 端末側の AI 推定に先を譲るために使う(設計書 §5.5)。
   */
  runAfterMs?: number;
}

/** 何もしないキュー。テストと、ジョブ基盤が未接続の環境で使う */
export const noopJobQueue: JobQueue = {
  async add() {
    /* no-op */
  },
};

/**
 * アップロードされたファイルの置き場(設計書 §9.1)。
 *
 * API がここに書き、ワーカーがここから読む。両者が別プロセスなので、
 * メモリやローカル一時ファイルでは渡せない。
 */
export interface BlobStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** 記録用。誰が何をしたかを追跡する(設計書 §14) */
export type Actor = "user" | "system" | "import" | `ai:${string}`;

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};
