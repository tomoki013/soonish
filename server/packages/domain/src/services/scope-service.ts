/**
 * 相談スコープのハンドル(設計書 §10.3)。
 *
 * 「この結果をもとに相談」を押したとき、結果の全件を LLM に送るのではなく、
 * **クエリ定義**を短命トークンとして発行する。AI は MCP ツールにそのトークンを
 * 渡すだけで、その範囲の中を自分で探索できる。
 *
 * 結果 ID を凍結しない理由: 相談中に保存が増えたら、その新しい保存も
 * 「このコレクション」に含まれてほしいため。
 */
import { randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { hashToken } from "../repos/token-repo.js";
import { CollectionRepo } from "../repos/collection-repo.js";

const SCOPE_TTL_MS = 24 * 60 * 60 * 1000;

export interface ScopeDefinition {
  kind: "everything" | "collection" | "query";
  collectionId?: string | undefined;
  query?: string | undefined;
}

export interface IssuedScope {
  scopeToken: string;
  expiresIn: number;
  /** AI に渡すプロンプトに埋めるための説明 */
  description: string;
}

export class ScopeService {
  constructor(private readonly db: Database) {}

  async issue(userId: string, definition: ScopeDefinition): Promise<IssuedScope> {
    if (definition.kind === "collection" && !definition.collectionId) {
      throw new AppError("invalid_request", "collection スコープには collectionId が必要です");
    }
    if (definition.kind === "query" && !definition.query) {
      throw new AppError("invalid_request", "query スコープには query が必要です");
    }

    const token = `sc_${randomBytes(24).toString("base64url")}`;
    await this.db.insert(schema.scopeTokens).values({
      userId,
      tokenHash: hashToken(token),
      kind: definition.kind,
      queryDef: {
        ...(definition.collectionId ? { collectionId: definition.collectionId } : {}),
        ...(definition.query ? { query: definition.query } : {}),
      },
      expiresAt: new Date(Date.now() + SCOPE_TTL_MS),
    });

    return {
      scopeToken: token,
      expiresIn: Math.floor(SCOPE_TTL_MS / 1000),
      description: await this.describe(userId, definition),
    };
  }

  /** トークンからクエリ定義を復元する。他人のトークンは存在しないものとして扱う */
  async resolve(userId: string, token: string): Promise<ScopeDefinition> {
    const rows = await this.db
      .select()
      .from(schema.scopeTokens)
      .where(
        and(
          eq(schema.scopeTokens.tokenHash, hashToken(token)),
          eq(schema.scopeTokens.userId, userId),
          gt(schema.scopeTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) throw AppError.notFound("scope_not_found", token);

    const def = row.queryDef as { collectionId?: string; query?: string };
    return {
      kind: row.kind as ScopeDefinition["kind"],
      collectionId: def.collectionId,
      query: def.query,
    };
  }

  /**
   * スコープが指す対象アイテムの ID。
   * everything / query は「絞り込まない」ので null を返し、検索側の条件に任せる。
   */
  async resolveItemIds(userId: string, token: string): Promise<string[] | undefined> {
    const definition = await this.resolve(userId, token);
    if (definition.kind !== "collection" || !definition.collectionId) return undefined;
    return new CollectionRepo(this.db, userId).itemIdsIn(definition.collectionId);
  }

  private async describe(userId: string, definition: ScopeDefinition): Promise<string> {
    if (definition.kind === "collection" && definition.collectionId) {
      const collection = await new CollectionRepo(this.db, userId).findById(definition.collectionId);
      return collection ? `コレクション「${collection.name}」` : "コレクション";
    }
    if (definition.kind === "query" && definition.query) {
      return `検索結果「${definition.query}」`;
    }
    return "保存したものすべて";
  }

  /** 期限切れの掃除(cleanup ジョブから呼ぶ) */
  async purgeExpired(now = new Date()): Promise<void> {
    await this.db.delete(schema.scopeTokens).where(lt(schema.scopeTokens.expiresAt, now));
  }
}
