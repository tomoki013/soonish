/**
 * 期限切れの掃除(設計書 §13 の `cleanup`)。
 *
 * ここだけは **ScopedRepo を通さない**。全ユーザー横断で消すジョブであり、
 * userId で絞ってしまうと目的を果たせないため。
 * その代わり「期限が切れているもの」以外には絶対に触らないこと —
 * 条件から時刻の比較を外すと、全ユーザーのデータが消える。
 */
import { and, eq, isNotNull, lt, or } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { PENDING_WRITE_TTL_MS } from "../repos/connection-repo.js";
import { systemClock, type BlobStore, type Clock } from "../ports.js";

export interface CleanupResult {
  expiredPendingWrites: number;
  deletedScopeTokens: number;
  deletedOauthGrants: number;
  deletedOauthTokens: number;
  deletedImportBlobs: number;
}

/**
 * 失効したトークンをいつまで残すか。
 * 即座に消さないのは、「なぜ切断されたのか」を追う猶予を残すため。
 */
const REVOKED_TOKEN_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

export class CleanupService {
  constructor(
    private readonly db: Database,
    private readonly blobStore: BlobStore | null = null,
    private readonly clock: Clock = systemClock,
  ) {}

  async run(): Promise<CleanupResult> {
    const now = this.clock.now();

    return {
      expiredPendingWrites: await this.expirePendingWrites(now),
      deletedScopeTokens: await this.deleteExpiredScopeTokens(now),
      deletedOauthGrants: await this.deleteExpiredGrants(now),
      deletedOauthTokens: await this.deleteDeadTokens(now),
      deletedImportBlobs: await this.deleteOrphanedImportBlobs(),
    };
  }

  /** 放置された承認待ち。消さずに expired にして履歴を残す */
  private async expirePendingWrites(now: Date): Promise<number> {
    const rows = await this.db
      .update(schema.pendingWrites)
      .set({ status: "expired", resolvedAt: now })
      .where(
        and(
          eq(schema.pendingWrites.status, "pending"),
          lt(schema.pendingWrites.createdAt, new Date(now.getTime() - PENDING_WRITE_TTL_MS)),
        ),
      )
      .returning({ id: schema.pendingWrites.id });
    return rows.length;
  }

  private async deleteExpiredScopeTokens(now: Date): Promise<number> {
    const rows = await this.db
      .delete(schema.scopeTokens)
      .where(lt(schema.scopeTokens.expiresAt, now))
      .returning({ id: schema.scopeTokens.id });
    return rows.length;
  }

  /** 認可コードは短命。使われなかったものが溜まる */
  private async deleteExpiredGrants(now: Date): Promise<number> {
    const rows = await this.db
      .delete(schema.oauthGrants)
      .where(lt(schema.oauthGrants.expiresAt, now))
      .returning({ id: schema.oauthGrants.id });
    return rows.length;
  }

  /**
   * 期限切れ、または失効から十分に経ったトークン。
   * **`expiresAt` が null のものは PAT なので消さない**(無期限が仕様)。
   */
  private async deleteDeadTokens(now: Date): Promise<number> {
    const graceCutoff = new Date(now.getTime() - REVOKED_TOKEN_GRACE_MS);

    const rows = await this.db
      .delete(schema.oauthTokens)
      .where(
        or(
          and(isNotNull(schema.oauthTokens.expiresAt), lt(schema.oauthTokens.expiresAt, now)),
          and(
            isNotNull(schema.oauthTokens.revokedAt),
            lt(schema.oauthTokens.revokedAt, graceCutoff),
          ),
        ),
      )
      .returning({ id: schema.oauthTokens.id });
    return rows.length;
  }

  /**
   * 取り込みが終わった / 失敗したまま残っているアップロード。
   *
   * ユーザーのエクスポートそのものなので、必要が無くなった時点で消す。
   * `fileKey` が残っているのに終了しているジョブが対象。
   */
  private async deleteOrphanedImportBlobs(): Promise<number> {
    if (!this.blobStore) return 0;

    const rows = await this.db
      .select({ id: schema.importJobs.id, fileKey: schema.importJobs.fileKey })
      .from(schema.importJobs)
      .where(
        and(
          isNotNull(schema.importJobs.fileKey),
          isNotNull(schema.importJobs.finishedAt),
        ),
      )
      .limit(500);

    let deleted = 0;
    for (const row of rows) {
      if (!row.fileKey) continue;
      await this.blobStore.delete(row.fileKey);
      await this.db
        .update(schema.importJobs)
        .set({ fileKey: null })
        .where(eq(schema.importJobs.id, row.id));
      deleted++;
    }
    return deleted;
  }

  /**
   * 退会ユーザーの完全削除(設計書 §14 の 30 日猶予)。
   *
   * **まだ呼び出し口を持たない。** 退会 API を実装するときにここへ繋ぐ。
   * 実装だけ先に置いてあるのは、`users` の cascade が正しく効くかを
   * テストで固定しておきたいため。
   */
  async purgeDeletedUsers(graceDays = 30): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - graceDays * 24 * 60 * 60 * 1000);
    const rows = await this.db
      .delete(schema.users)
      .where(and(isNotNull(schema.users.deletedAt), lt(schema.users.deletedAt, cutoff)))
      .returning({ id: schema.users.id });
    return rows.length;
  }
}
