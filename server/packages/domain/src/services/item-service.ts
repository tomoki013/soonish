/**
 * 保存アイテムの業務ロジック。REST と MCP の両方がここを呼ぶ(設計書 §4)。
 *
 * 設計上の要:
 *   - 保存は絶対に失敗させない。メタデータ取得も enrichment も後続ジョブに逃がす(§0)
 *   - 重複はキーで弾き、既存があれば Context をマージして新規作成しない(§9.4)
 *   - ユーザー入力(note/intent/outcome)は AI や Import に上書きさせない(§5)
 */
import { eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { buildDedupeKey, normalizeUrl } from "../dedupe.js";
import { ContextRepo } from "../repos/context-repo.js";
import { SavedItemRepo, toSavedItemDto } from "../repos/saved-item-repo.js";
import { systemClock, type Actor, type Clock, type JobQueue } from "../ports.js";
import type {
  ItemType,
  PatchItemInput,
  SaveItemInput,
  SavedItemDetailDto,
  SavedItemDto,
} from "../types.js";

export interface SaveResult {
  item: SavedItemDto;
  /** false なら既存アイテムに Context をマージした(重複) */
  created: boolean;
}

export interface ItemServiceDeps {
  db: Database;
  jobs: JobQueue;
  clock?: Clock;
  /**
   * サーバー側 enrich を遅らせる時間。端末(Apple Foundation Models)が
   * 先に推定を付けられるように猶予を置く(設計書 §5.5)。
   * 端末が付けていればサーバー側は何もせず終わる。
   */
  enrichGraceMs?: number;
}

/**
 * 保存時点で分かる範囲の種類推定。
 * ここでの推定は暫定であり、M2 の enrich ジョブが DerivedContext を見て精緻化する。
 */
export function inferItemType(input: {
  type?: ItemType | undefined;
  url?: string | undefined;
  text?: string | undefined;
}): ItemType {
  if (input.type) return input.type;
  if (input.url) {
    const host = safeHost(input.url);
    if (host?.includes("youtube.com") || host?.includes("youtu.be")) return "video";
    if (host?.includes("instagram.com") || host === "x.com") return "post";
    if (host?.includes("google.com") && input.url.includes("/maps")) return "place";
    return "url";
  }
  if (input.text) return "text";
  return "idea";
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** 共有元アプリの推定。判別できないときは null(無理に埋めない) */
export function inferSourceService(url: string | undefined, declared?: string): string | null {
  if (declared) return declared.toLowerCase();
  const host = url ? safeHost(url) : null;
  if (!host) return null;
  if (host.includes("instagram.com")) return "instagram";
  if (host === "x.com" || host.includes("twitter.com")) return "x";
  if (host.includes("youtube.com") || host.includes("youtu.be")) return "youtube";
  if (host.includes("tiktok.com")) return "tiktok";
  if (host.includes("reddit.com")) return "reddit";
  if (host.includes("google.com")) return "google";
  return "web";
}

/** 既定の猶予。端末が起動していれば数秒で終わるが、余裕を見て 5 分 */
export const DEFAULT_ENRICH_GRACE_MS = 5 * 60 * 1000;

export class ItemService {
  private readonly db: Database;
  private readonly jobs: JobQueue;
  private readonly clock: Clock;
  private readonly enrichGraceMs: number;

  constructor(deps: ItemServiceDeps) {
    this.db = deps.db;
    this.jobs = deps.jobs;
    this.clock = deps.clock ?? systemClock;
    this.enrichGraceMs = deps.enrichGraceMs ?? DEFAULT_ENRICH_GRACE_MS;
  }

  private repo(userId: string): SavedItemRepo {
    return new SavedItemRepo(this.db, userId);
  }

  /**
   * 保存。クライアント生成 UUID により再送しても重複しない。
   * 別 id でも同じ対象なら dedupeKey で既存へマージする。
   */
  async save(userId: string, input: SaveItemInput, actor: Actor = "user"): Promise<SaveResult> {
    const repo = this.repo(userId);

    const dedupeKey = buildDedupeKey({
      provider: input.source.service ?? undefined,
      originalId: input.originalId,
      url: input.url,
    });

    // 同じ対象が既にあればマージ(新規作成しない)。ただし同一 id の再送は
    // insertIfAbsent 側で吸収されるので、ここで拾うのは「別 id・同じ対象」のケース
    if (dedupeKey) {
      const duplicate = await repo.findByDedupeKey(dedupeKey);
      if (duplicate && duplicate.id !== input.id) {
        await this.mergeContext(userId, duplicate.id, input);
        const merged = await repo.findById(duplicate.id);
        return { item: toSavedItemDto(merged ?? duplicate), created: false };
      }
    }

    const type = inferItemType(input);
    const canonicalUrl = input.url ? normalizeUrl(input.url) : null;

    const { row, created } = await repo.insertIfAbsent({
      id: input.id,
      type,
      note: input.note ?? null,
      intent: input.intent ?? null,
      displayTitle: input.title ?? null,
      canonicalUrl,
      sourceService: inferSourceService(input.url, input.source.service),
      dedupeKey,
      ...(input.capturedAt ? { createdAt: new Date(input.capturedAt) } : {}),
    });

    if (created) {
      await this.db.insert(schema.sourceContexts).values({
        itemId: row.id,
        originalUrl: input.url ?? null,
        rawTitle: input.title ?? null,
        rawText: input.text ?? null,
        provenance: {
          method: input.source.method,
          ...(input.source.service ? { provider: input.source.service } : {}),
          ...(input.originalId ? { originalId: input.originalId } : {}),
        },
        ...(input.capturedAt ? { capturedAt: new Date(input.capturedAt) } : {}),
      });

      // タイトルやメモがあれば、この時点で検索に載る
      await new ContextRepo(this.db, userId).refreshSearchText(row.id);

      await this.log(userId, actor, "item.saved", row.id, { method: input.source.method });

      // メタデータ取得は保存とは切り離す。失敗しても保存は無傷(設計書 §13)
      if (input.url) {
        await this.jobs.add("fetch_metadata", { itemId: row.id, userId });
      } else {
        await this.jobs.add(
          "enrich",
          { itemId: row.id, userId },
          { runAfterMs: this.enrichGraceMs },
        );
      }
    } else if (input.note ?? input.intent) {
      // 同一 id の再送で、あとから任意入力だけ届いたケース(Share Extension の +1 操作)
      await this.mergeContext(userId, row.id, input);
    }

    const latest = created ? row : ((await repo.findById(row.id)) ?? row);
    return { item: toSavedItemDto(latest), created };
  }

  /**
   * 既存アイテムへの Context マージ。
   * ユーザーが既に書いた note / intent は上書きしない(後から来た Import や
   * AI の推定でユーザーの記述を消さないため)。
   */
  private async mergeContext(userId: string, itemId: string, input: SaveItemInput): Promise<void> {
    const repo = this.repo(userId);
    const existing = await repo.findById(itemId);
    if (!existing) return;

    const patch: Parameters<SavedItemRepo["update"]>[1] = {};
    if (input.note && !existing.note) patch.note = input.note;
    if (input.intent && !existing.intent) patch.intent = input.intent;
    if (input.title && !existing.displayTitle) patch.displayTitle = input.title;

    if (Object.keys(patch).length > 0) {
      await repo.update(itemId, patch);
      await new ContextRepo(this.db, userId).refreshSearchText(itemId);
    }
    await this.log(userId, "system", "item.merged", itemId, { source: input.source.method });
  }

  async get(userId: string, id: string): Promise<SavedItemDetailDto> {
    const repo = this.repo(userId);
    const row = await repo.findById(id);
    if (!row || row.deletedAt) throw AppError.notFound("item_not_found", id);

    const [source] = await this.db
      .select()
      .from(schema.sourceContexts)
      .where(eq(schema.sourceContexts.itemId, id))
      .limit(1);

    const derived = await this.db
      .select()
      .from(schema.derivedContexts)
      .where(eq(schema.derivedContexts.itemId, id));

    return {
      ...toSavedItemDto(row),
      originalUrl: source?.originalUrl ?? null,
      aiInferred: derived.length > 0 ? buildAiInferred(derived) : null,
      relatedItems: [],
    };
  }

  async patch(
    userId: string,
    id: string,
    input: PatchItemInput,
    actor: Actor = "user",
  ): Promise<SavedItemDto> {
    const repo = this.repo(userId);
    const existing = await repo.findById(id);
    if (!existing || existing.deletedAt) throw AppError.notFound("item_not_found", id);

    const now = this.clock.now();
    const patch: Parameters<SavedItemRepo["update"]>[1] = {};

    if (input.titleOverride !== undefined) patch.titleOverride = input.titleOverride;
    if (input.note !== undefined) patch.note = input.note;
    if (input.intent !== undefined) patch.intent = input.intent;
    if (input.outcome !== undefined) patch.outcome = input.outcome;
    if (input.plannedAt !== undefined) {
      patch.plannedAt = input.plannedAt ? new Date(input.plannedAt) : null;
    }
    if (input.archived !== undefined) {
      patch.archivedAt = input.archived ? now : null;
    }

    // 状態遷移に応じて時刻を自動で埋める。ユーザーに日付を入力させない
    if (input.status !== undefined) {
      patch.status = input.status;
      if (input.status === "done" && !existing.doneAt) patch.doneAt = now;
      if (input.status === "planned" && !existing.plannedAt && input.plannedAt === undefined) {
        patch.plannedAt = now;
      }
      if (input.status === "saved") {
        patch.doneAt = null;
        patch.plannedAt = null;
      }
    }

    const updated = await repo.update(id, patch);
    if (!updated) throw AppError.notFound("item_not_found", id);

    await this.log(userId, actor, "item.updated", id, { fields: Object.keys(patch) });

    // ユーザーの言葉が変わったら、検索テキストと user_context の embedding を貼り直す
    if (
      input.note !== undefined ||
      input.intent !== undefined ||
      input.titleOverride !== undefined
    ) {
      await new ContextRepo(this.db, userId).refreshSearchText(id);
      await this.jobs.add("embed", { itemId: id, userId, field: "user_context" });
    }

    return toSavedItemDto(updated);
  }

  async delete(userId: string, id: string, actor: Actor = "user"): Promise<void> {
    const deleted = await this.repo(userId).softDelete(id);
    if (!deleted) throw AppError.notFound("item_not_found", id);
    await this.log(userId, actor, "item.deleted", id, {});
  }

  async listRecent(userId: string, limit = 20): Promise<SavedItemDto[]> {
    const rows = await this.repo(userId).list({ limit });
    return rows.map(toSavedItemDto);
  }

  private async log(
    userId: string,
    actor: Actor,
    action: string,
    itemId: string | null,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await this.db.insert(schema.activityLog).values({ userId, actor, action, itemId, detail });
  }
}

type DerivedRow = typeof schema.derivedContexts.$inferSelect;

/**
 * DerivedContext 行を AI 向けの 1 オブジェクトにまとめる。
 * `confidenceNote` を必ず添えて、受け取った LLM がユーザーの発言と混同しないようにする。
 */
export function buildAiInferred(rows: DerivedRow[]): SavedItemDetailDto["aiInferred"] {
  const byKind = new Map<string, unknown>();
  for (const row of rows) byKind.set(row.kind, row.value);

  return {
    ...(byKind.has("category") ? { category: byKind.get("category") as string } : {}),
    ...(byKind.has("topics") ? { topics: byKind.get("topics") as string[] } : {}),
    ...(byKind.has("entities") ? { entities: byKind.get("entities") as string[] } : {}),
    ...(byKind.has("place")
      ? { place: byKind.get("place") as { name?: string; area?: string } }
      : {}),
    ...(byKind.has("brand") ? { brand: byKind.get("brand") as string } : {}),
    ...(byKind.has("summary") ? { summary: byKind.get("summary") as string } : {}),
    ...(byKind.has("keywords") ? { keywords: byKind.get("keywords") as string[] } : {}),
    confidenceNote: "AI推定値。ユーザー自身の発言ではありません",
  };
}
