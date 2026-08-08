import { eq, isNull, and } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";

type UserRow = typeof schema.users.$inferSelect;

/**
 * users テーブルは user スコープの起点なので ScopedRepo を継承しない
 * (userId が確定する前に使うため)。ここ以外で users を直接触らないこと。
 */
export class UserRepo {
  constructor(private readonly db: Database) {}

  /** Sign in with Apple の subject でユーザーを引く。無ければ作る */
  async findOrCreateByAppleSub(appleSub: string, email: string | null): Promise<UserRow> {
    const existing = await this.findByAppleSub(appleSub);
    if (existing) {
      // Apple は 2 回目以降のログインでメールを返さない。既存値を消さない
      if (email && !existing.email) {
        const updated = await this.db
          .update(schema.users)
          .set({ email })
          .where(eq(schema.users.id, existing.id))
          .returning();
        return updated[0] ?? existing;
      }
      return existing;
    }

    const inserted = await this.db
      .insert(schema.users)
      .values({ appleSub, email })
      .onConflictDoNothing({ target: schema.users.appleSub })
      .returning();

    const created = inserted[0];
    if (created) {
      // 新規ユーザーには無料プランの権利行を作っておく(以後 null チェック不要)
      await this.db
        .insert(schema.entitlements)
        .values({ userId: created.id, plan: "free" })
        .onConflictDoNothing();
      return created;
    }

    // 同時ログインで競合した場合は既存を読み直す
    const raced = await this.findByAppleSub(appleSub);
    if (!raced) throw new Error("failed to create or find user");
    return raced;
  }

  async findByAppleSub(appleSub: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.appleSub, appleSub), isNull(schema.users.deletedAt)))
      .limit(1);
    return rows[0];
  }

  async findById(id: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, id), isNull(schema.users.deletedAt)))
      .limit(1);
    return rows[0];
  }

  /** 退会。実データの削除は cleanup ジョブが 30 日後に行う(設計書 §14) */
  async markDeleted(id: string): Promise<void> {
    await this.db.update(schema.users).set({ deletedAt: new Date() }).where(eq(schema.users.id, id));
  }
}
