/**
 * トークンの永続化(設計書 §11, §14)。
 *
 * 平文は保存せず SHA-256 ハッシュだけを持つ。userId が確定する前に引く必要があるため
 * ScopedRepo は継承しない(この 1 ファイル以外から oauth_tokens を直接触らないこと)。
 */
import { createHash } from "node:crypto";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";

export type TokenKind = "access" | "refresh" | "pat";

export interface StoredToken {
  id: string;
  userId: string;
  clientId: string;
  kind: string;
  scopes: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class TokenRepo {
  constructor(private readonly db: Database) {}

  async store(input: {
    userId: string;
    clientId: string;
    kind: TokenKind;
    token: string;
    scopes: string[];
    expiresAt: Date | null;
  }): Promise<string> {
    const rows = await this.db
      .insert(schema.oauthTokens)
      .values({
        userId: input.userId,
        clientId: input.clientId,
        kind: input.kind,
        tokenHash: hashToken(input.token),
        scopes: input.scopes,
        expiresAt: input.expiresAt,
      })
      .returning({ id: schema.oauthTokens.id });
    return rows[0]!.id;
  }

  async findByToken(token: string): Promise<StoredToken | undefined> {
    const rows = await this.db
      .select()
      .from(schema.oauthTokens)
      .where(eq(schema.oauthTokens.tokenHash, hashToken(token)))
      .limit(1);
    return rows[0];
  }

  async revoke(id: string): Promise<void> {
    await this.db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date() })
      .where(eq(schema.oauthTokens.id, id));
  }

  /** 漏洩が疑われるときに、そのユーザーの当該種別を一括で止める */
  async revokeAllForUser(userId: string, kind: TokenKind): Promise<number> {
    const rows = await this.db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.oauthTokens.userId, userId),
          eq(schema.oauthTokens.kind, kind),
          isNull(schema.oauthTokens.revokedAt),
        ),
      )
      .returning({ id: schema.oauthTokens.id });
    return rows.length;
  }

  /** AI 接続の解除。その client 経由のトークンをすべて失効させる */
  async revokeAllForClient(userId: string, clientId: string): Promise<number> {
    const rows = await this.db
      .update(schema.oauthTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.oauthTokens.userId, userId),
          eq(schema.oauthTokens.clientId, clientId),
          isNull(schema.oauthTokens.revokedAt),
        ),
      )
      .returning({ id: schema.oauthTokens.id });
    return rows.length;
  }

  async listActivePats(userId: string): Promise<StoredToken[]> {
    return this.db
      .select()
      .from(schema.oauthTokens)
      .where(
        and(
          eq(schema.oauthTokens.userId, userId),
          eq(schema.oauthTokens.kind, "pat"),
          isNull(schema.oauthTokens.revokedAt),
        ),
      );
  }

  /** 期限切れ・失効済みの掃除(cleanup ジョブから呼ぶ) */
  async purgeExpired(before: Date): Promise<number> {
    const rows = await this.db
      .delete(schema.oauthTokens)
      .where(
        or(lt(schema.oauthTokens.expiresAt, before), lt(schema.oauthTokens.revokedAt, before)),
      )
      .returning({ id: schema.oauthTokens.id });
    return rows.length;
  }
}
