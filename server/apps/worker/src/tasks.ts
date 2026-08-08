/**
 * バックグラウンドジョブの実装(設計書 §13)。
 *
 * 守るべき原則:
 *   - すべて冪等。再実行しても壊れない
 *   - **enrichment 系の失敗は保存の失敗にしない。** DerivedContext が無いのは正常系
 *   - ジョブ間の受け渡しは DB 経由(将来ワーカーだけ別言語に切り出せるように)
 */
import type { Task, TaskList } from "graphile-worker";
import { z } from "zod";
import {
  ArchiveError,
  MAX_IMPORT_ITEMS,
  extractMetadata,
  generatedBy,
  isGenericTitle,
  recoverTitle,
  parseArchive,
  safeFetch,
  UnsafeUrlError,
  type EmbeddingProvider,
  type EnrichmentProvider,
} from "@soonish/adapters";
import {
  CleanupService,
  ContextRepo,
  EnrichmentService,
  SavedItemRepo,
  buildDedupeKey,
  normalizeUrl,
  type ParsedImport,
} from "@soonish/domain";
import type { WorkerContext } from "./context.js";

/**
 * サーバー側 enrich を遅らせる時間。
 * 端末が先に推定を付けられるようにするための猶予(設計書 §5.5)。
 */
const ENRICH_GRACE_MS = Number(process.env["ENRICH_GRACE_MS"] ?? 5 * 60 * 1000);

const itemPayloadSchema = z.object({
  itemId: z.string().uuid(),
  userId: z.string().uuid(),
});

const embedPayloadSchema = itemPayloadSchema.extend({
  field: z.enum(["content", "user_context"]).default("content"),
});

export const TASK_NAMES = [
  "fetch_metadata",
  "cache_image",
  "enrich",
  "embed",
  "import_parse",
  "import_commit",
  "cleanup",
] as const;

// `evaluate_smart` は持たない。Smart Collection は §7.2 の決定どおり
// 実体化せず都度評価するので、更新するキャッシュが存在しない(設計書 §13)。

export type TaskName = (typeof TASK_NAMES)[number];

/**
 * URL からメタデータを取得して表示用スナップショットを埋める。
 * 取得に失敗しても enrich には進む(タイトルが無くても保存は成立している)。
 */
export function makeFetchMetadata(ctx: WorkerContext): Task {
  return async (rawPayload, helpers) => {
    const { itemId, userId } = itemPayloadSchema.parse(rawPayload);
    const items = new SavedItemRepo(ctx.db, userId);
    const contexts = new ContextRepo(ctx.db, userId);

    const item = await items.findById(itemId);
    if (!item || item.deletedAt) return;

    const source = await contexts.getSource(itemId);
    const url = source?.originalUrl;
    if (!url) {
      await ctx.jobs.add("enrich", { itemId, userId }, { runAfterMs: ENRICH_GRACE_MS });
      return;
    }

    try {
      const response = await safeFetch(url);
      const metadata = extractMetadata(response.body, response.finalUrl);

      // 提供元によっては HTML から題名が取れない(Google マップはどの地点でも
      // 「Google Maps」を返す)。その場合だけ URL から地点名を拾う
      const recovered = isGenericTitle(metadata.title)
        ? recoverTitle(response.finalUrl, response.body)
        : null;
      const title = recovered ?? metadata.title;

      // canonical が判明したら dedupe キーを貼り直す。
      // 別 URL から同じページに到達していた場合、ここで初めて重複が分かる
      const canonical = metadata.canonicalUrl ?? response.finalUrl;
      const normalized = normalizeUrl(canonical);
      const dedupeKey = buildDedupeKey({ url: canonical });

      await items.update(itemId, {
        /**
         * **`displayTitle` は毎回上書きしてよい。**
         * これは機械が作る表示用スナップショットで、ユーザーが付けた題名は
         * `titleOverride` という別の列に入る(設計書 §5)。
         * 以前は上書きを避けていたため、共有時に入った暫定の題名
         * (`maps.app.goo.gl` など)が永久に残っていた。
         */
        ...(title ? { displayTitle: title } : {}),
        ...(normalized ? { canonicalUrl: normalized } : {}),
        ...(metadata.imageUrl ? { displayImage: metadata.imageUrl } : {}),
        ...(dedupeKey && !item.dedupeKey ? { dedupeKey } : {}),
      });

      await contexts.mergeSourceMetadata(
        itemId,
        {
          og: metadata.raw,
          resolvedUrl: response.finalUrl,
          siteName: metadata.siteName,
          description: metadata.description,
          excerpt: metadata.excerpt,
        },
        { contentType: response.contentType },
      );

      if (metadata.imageUrl) {
        await ctx.jobs.add("cache_image", { itemId, userId });
      }

      // タイトルが入った時点で検索に載せる(enrich を待たない)
      await contexts.refreshSearchText(itemId);
    } catch (error) {
      // 取得できないページ(ログイン必須・SSRF ガード・タイムアウト)は珍しくない。
      // ここで失敗しても保存物は無傷なので、記録だけして次へ進む
      const reason = error instanceof UnsafeUrlError ? error.message : String(error);
      helpers.logger.info(`fetch_metadata skipped for ${itemId}: ${reason}`);
      await contexts.mergeSourceMetadata(itemId, { fetchError: reason });
    }

    await ctx.jobs.add("enrich", { itemId, userId }, { runAfterMs: ENRICH_GRACE_MS });
  };
}

/**
 * 画像をオブジェクトストレージに複製する。
 * 元サイトの画像 URL は失効するため、一覧の見た目を保つには自前で持つ必要がある。
 */
export function makeCacheImage(ctx: WorkerContext): Task {
  return async (rawPayload, helpers) => {
    const { itemId, userId } = itemPayloadSchema.parse(rawPayload);
    if (!ctx.objectStore) {
      // 保管先が未設定の環境では元 URL のまま使う(表示は成立する)
      helpers.logger.debug("object store is not configured; keeping the original image url");
      return;
    }

    const items = new SavedItemRepo(ctx.db, userId);
    const item = await items.findById(itemId);
    if (!item?.displayImage || item.deletedAt) return;
    if (item.displayImage.startsWith(ctx.objectStore.publicPrefix)) return; // 取得済み

    try {
      const stored = await ctx.objectStore.putFromUrl(`items/${itemId}`, item.displayImage);
      await items.update(itemId, { displayImage: stored });
    } catch (error) {
      helpers.logger.info(`cache_image skipped for ${itemId}: ${String(error)}`);
    }
  };
}

/** Source Context から Derived Context を生成する。User Context は入力に含めない(§5) */
export function makeEnrich(ctx: WorkerContext, provider: EnrichmentProvider): Task {
  return async (rawPayload, helpers) => {
    const { itemId, userId } = itemPayloadSchema.parse(rawPayload);
    const items = new SavedItemRepo(ctx.db, userId);
    const contexts = new ContextRepo(ctx.db, userId);

    const item = await items.findById(itemId);
    if (!item || item.deletedAt) return;

    // 端末(Apple Foundation Models)が先に付けていれば、ここは何もしない。
    // 無料・オンデバイス側を優先し、API コストを払わない(設計書 §5.5)。
    // **この判定は enrich にだけ置く。** fetch_metadata に置くと、
    // 推定済みのアイテムが題名も画像も取得されなくなる(実際に踏んだ)
    if (await new EnrichmentService(ctx.db, userId).hasDerived(itemId)) {
      helpers.logger.info(`enrich skipped for ${itemId}: 端末側で推定済み`);
      await ctx.jobs.add("embed", { itemId, userId });
      return;
    }

    const source = await contexts.getSource(itemId);
    const metadata = (source?.metadata ?? {}) as Record<string, unknown>;

    try {
      const result = await provider.enrich({
        url: source?.originalUrl ?? null,
        title: source?.rawTitle ?? item.displayTitle,
        description: asString(metadata["description"]),
        excerpt: asString(metadata["excerpt"]) ?? source?.rawText ?? null,
        siteName: asString(metadata["siteName"]),
      });

      const stamp = generatedBy(provider);
      await contexts.putDerived(itemId, stamp, {
        category: result.category,
        topics: result.topics,
        entities: result.entities,
        place: result.place,
        brand: result.brand,
        summary: result.summary,
        keywords: result.keywords,
      });
      await contexts.deleteDerivedExcept(itemId, stamp);

      // 保存時の URL ベースの暫定推定を、本文を見た結果で訂正する
      if (result.type !== item.type) {
        await items.update(itemId, { type: result.type });
      }

      // AI 推定のキーワードまで含めて語彙検索の対象にする
      await contexts.refreshSearchText(itemId);
    } catch (error) {
      // 推定できないことは失敗ではない。DerivedContext 不在のまま先へ進む
      helpers.logger.info(`enrich skipped for ${itemId}: ${String(error)}`);
    }

    await ctx.jobs.add("embed", { itemId, userId, field: "content" });
  };
}

/** 検索用ベクトルの生成。content と user_context を別々に持つ(設計書 §8) */
export function makeEmbed(ctx: WorkerContext, provider: EmbeddingProvider): Task {
  return async (rawPayload, helpers) => {
    const { itemId, userId, field } = embedPayloadSchema.parse(rawPayload);
    const items = new SavedItemRepo(ctx.db, userId);
    const contexts = new ContextRepo(ctx.db, userId);

    const item = await items.findById(itemId);
    if (!item || item.deletedAt) return;

    const text =
      field === "user_context"
        ? [item.titleOverride, item.note, item.intent].filter(Boolean).join("\n")
        : await buildContentText(contexts, item);

    if (text.trim().length === 0) return;

    try {
      const [vector] = await provider.embed([text]);
      if (vector) await contexts.putEmbedding(itemId, field, provider.modelId, vector);
    } catch (error) {
      helpers.logger.info(`embed skipped for ${itemId}: ${String(error)}`);
    }
  };
}

async function buildContentText(
  contexts: ContextRepo,
  item: { id: string; displayTitle: string | null },
): Promise<string> {
  const source = await contexts.getSource(item.id);
  const metadata = (source?.metadata ?? {}) as Record<string, unknown>;
  const derived = await contexts.listDerived(item.id);
  const summary = derived.find((row) => row.kind === "summary")?.value;
  const keywords = derived.find((row) => row.kind === "keywords")?.value;

  return [
    item.displayTitle ?? source?.rawTitle,
    asString(metadata["description"]),
    typeof summary === "string" ? summary : null,
    Array.isArray(keywords) ? keywords.join(" ") : null,
    (asString(metadata["excerpt"]) ?? source?.rawText ?? "").slice(0, 2000),
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n");
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

const importPayloadSchema = z.object({
  jobId: z.string().uuid(),
  userId: z.string().uuid(),
});

/**
 * アップロードを展開してプレビューを作る(設計書 §9.1)。
 * ここでは 1 件も取り込まない。ユーザーが件数を見て納得してから import_commit に進む。
 */
export function makeImportParse(ctx: WorkerContext): Task {
  return async (rawPayload, helpers) => {
    const { jobId, userId } = importPayloadSchema.parse(rawPayload);
    const service = ctx.importService;

    await service.markStatus(userId, jobId, "parsing");

    try {
      const parsed = await loadAndParse(ctx, userId, jobId);
      if (!parsed) {
        await service.fail(
          userId,
          jobId,
          "unsupported_format",
          "対応している形式が見つかりませんでした。エクスポートした ZIP か、JSON / CSV ファイルを選んでください。",
        );
        return;
      }
      const preview = await service.buildPreview(userId, jobId, parsed);
      helpers.logger.info(
        `import ${jobId}: ${parsed.provider} total=${preview.total} dup=${preview.duplicates}`,
      );
    } catch (error) {
      // パースの失敗はユーザーの操作ミスであることが多い。原因が分かる文言で残す
      if (error instanceof ArchiveError) {
        await service.fail(userId, jobId, error.code, error.message);
        return;
      }
      // 例外の文面はユーザーに出さない。内部のキーやパスが混ざる
      helpers.logger.error(`import ${jobId} parse failed: ${String(error)}`);
      await service.fail(
        userId,
        jobId,
        "parse_failed",
        "ファイルを読み取れませんでした。エクスポートしたファイルをそのまま選んでみてください。",
      );
    }
  };
}

/**
 * 確定。プレビューと同じファイルを読み直してパースし直す。
 * 中間結果を DB に溜めないのは、アダプタが決定的で、
 * 数万件の中間テーブルを持つより読み直す方が単純だから。
 */
export function makeImportCommit(ctx: WorkerContext): Task {
  return async (rawPayload, helpers) => {
    const { jobId, userId } = importPayloadSchema.parse(rawPayload);
    const service = ctx.importService;

    try {
      // commit がキーを外すので、消す先はその前に控えておく
      const key = await service.fileKeyOf(userId, jobId);

      const parsed = await loadAndParse(ctx, userId, jobId);
      if (!parsed) {
        await service.fail(userId, jobId, "unsupported_format", "取り込む内容がありませんでした");
        return;
      }
      const result = await service.commit(userId, jobId, parsed);
      helpers.logger.info(
        `import ${jobId}: imported=${result.imported} skipped=${result.skipped}`,
      );

      // 取り込みが終わったらアップロードは消す。個人のエクスポートを残し続けない
      await ctx.blobStore.delete(key);
    } catch (error) {
      helpers.logger.error(`import ${jobId} commit failed: ${String(error)}`);
      await service.fail(
        userId,
        jobId,
        "import_failed",
        "取り込みの途中で失敗しました。もう一度お試しください。",
      );
    }
  };
}

async function loadAndParse(
  ctx: WorkerContext,
  userId: string,
  jobId: string,
): Promise<ParsedImport | null> {
  const key = await ctx.importService.fileKeyOf(userId, jobId);
  const bytes = await ctx.blobStore.get(key);
  if (!bytes) throw new Error(`アップロードされたファイルが見つかりません: ${key}`);

  // 元のファイル名はキーの末尾に入れてある。拡張子が無いと
  // 単体 JSON/CSV のアダプタ判定が効かないので、payload ではなくキーから取る
  const filename = key.split("/").pop() ?? "upload";
  const parsed = await parseArchive(filename, bytes);
  if (!parsed || parsed.items.length === 0) return null;

  return {
    provider: parsed.adapter.provider,
    label: parsed.adapter.label,
    records: parsed.items,
    truncated: parsed.items.length >= MAX_IMPORT_ITEMS,
  };
}

/**
 * 期限切れの掃除(設計書 §13)。cron から定期実行する。
 *
 * 全ユーザー横断なので ScopedRepo を通さない。条件は CleanupService 側に
 * 閉じてあり、ここでは結果を記録するだけにする。
 */
export function makeCleanup(ctx: WorkerContext): Task {
  return async (_payload, helpers) => {
    const result = await new CleanupService(ctx.db, ctx.blobStore).run();
    helpers.logger.info(`cleanup: ${JSON.stringify(result)}`);
  };
}

export function createTaskList(ctx: WorkerContext): TaskList {
  return {
    fetch_metadata: makeFetchMetadata(ctx),
    cache_image: makeCacheImage(ctx),
    enrich: makeEnrich(ctx, ctx.enrichment),
    embed: makeEmbed(ctx, ctx.embedding),
    import_parse: makeImportParse(ctx),
    import_commit: makeImportCommit(ctx),
    cleanup: makeCleanup(ctx),
  };
}
