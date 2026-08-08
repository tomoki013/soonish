/**
 * リモート設定(設計書 §16)。
 *
 * 外部依存(AI サービスの仕様・各社エクスポート仕様)に接する挙動はここで制御し、
 * 仕様変更や障害時にアプリのリリースなしで止められるようにする。
 *
 * グローバル既定行は user_id = GLOBAL_FLAG_USER_ID。ユーザー個別の行があればそれが勝つ。
 */
import { inArray, or, eq } from "drizzle-orm";
import { GLOBAL_FLAG_USER_ID, schema } from "@soonish/db";
import type { Database } from "@soonish/db";

/**
 * コード側の既定値。DB に行が無いときはこれを使う。
 * DB を空のまま起動しても壊れないようにするため(初期セットアップを不要にする)。
 */
export const DEFAULT_FLAGS: Record<string, unknown> = {
  // AI 接続(設計書 §10.0 の調査結果)
  "ai.chatgpt.connect": true,
  "ai.claude.connect": true,
  "ai.grok.connect": true,
  // 個人向け Gemini アプリはカスタムコネクタ非対応。対応したら true にする
  "ai.gemini.connect": false,
  "ai.gemini.reason": "platform_limitation",

  // Import(M6)
  "import.instagram": true,
  "import.google": true,
  "import.x": true,
  "import.generic": true,
  // 自動同期は Soonish Plus の将来機能。入口の表示のみ
  "import.sync.enabled": false,

  // MCP プロトコル互換の kill switch
  "mcp.protocol.2026_07_28": true,
  "mcp.legacy_sse": true,

  // その他
  "rediscover.enabled": true,
  "plus.paywall.visible": false,
};

export class FeatureFlagRepo {
  constructor(private readonly db: Database) {}

  /** ユーザー個別 → グローバル → コード既定 の順に解決する */
  async resolveAll(userId: string): Promise<Record<string, unknown>> {
    const rows = await this.db
      .select()
      .from(schema.featureFlags)
      .where(
        or(eq(schema.featureFlags.userId, userId), eq(schema.featureFlags.userId, GLOBAL_FLAG_USER_ID)),
      );

    const resolved = { ...DEFAULT_FLAGS };
    // グローバルを先に当ててから個別で上書きする
    for (const row of rows.filter((r) => r.userId === GLOBAL_FLAG_USER_ID)) {
      resolved[row.key] = row.value;
    }
    for (const row of rows.filter((r) => r.userId === userId)) {
      resolved[row.key] = row.value;
    }
    return resolved;
  }

  async resolve<T>(userId: string, key: string, fallback: T): Promise<T> {
    const all = await this.resolveAll(userId);
    return (all[key] as T | undefined) ?? fallback;
  }

  /** 管理用。グローバル既定を書き換える */
  async setGlobal(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(schema.featureFlags)
      .values({ key, userId: GLOBAL_FLAG_USER_ID, value })
      .onConflictDoUpdate({
        target: [schema.featureFlags.key, schema.featureFlags.userId],
        set: { value, updatedAt: new Date() },
      });
  }

  async clearGlobal(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.db.delete(schema.featureFlags).where(inArray(schema.featureFlags.key, keys));
  }
}
