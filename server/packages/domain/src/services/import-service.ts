/**
 * Import の業務ロジック(設計書 §9)。
 *
 * 流れ: upload(API)→ parse/preview(worker)→ ユーザー確認 → commit(worker)。
 * パースそのものはこのパッケージではなく adapters 側にある。
 * ここは「パース済みの結果を受け取って DB に落とす」ところだけを持つ
 * (domain が adapters に依存すると循環するため)。
 *
 * 原則:
 *   - 1 件の失敗で取り込み全体を落とさない。落ちた件は skipped に数えて先へ進む
 *   - Import はユーザーの言葉を上書きしない。既存アイテムに当たったら Context をマージ(§9.4)
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { AppError } from "../errors.js";
import { buildDedupeKey } from "../dedupe.js";
import {
  ImportJobRepo,
  toImportJobDto,
  type ImportJobDto,
  type ImportPreview,
} from "../repos/import-job-repo.js";
import { SavedItemRepo } from "../repos/saved-item-repo.js";
import { systemClock, type Clock } from "../ports.js";
import type { ItemService } from "./item-service.js";
import type { ItemType } from "../types.js";

/**
 * パース済みレコード。adapters の `NormalizedItem` と構造的に同じ。
 * 型で結ばずに形だけ合わせているのは、依存の向きを domain → adapters にしないため。
 */
export interface ImportRecord {
  provider: string;
  originalId: string | null;
  type: ItemType | null;
  url: string | null;
  title: string | null;
  text: string | null;
  capturedAt: Date | null;
  raw: Record<string, unknown>;
}

export interface ParsedImport {
  provider: string;
  label: string;
  records: ImportRecord[];
  truncated: boolean;
}

export interface ImportServiceDeps {
  db: Database;
  itemService: ItemService;
  clock?: Clock;
}

/** 取り込み結果。プレビューの予告と突き合わせられるように同じ語彙で返す */
export interface CommitResult {
  imported: number;
  skipped: number;
}

export class ImportService {
  private readonly db: Database;
  private readonly itemService: ItemService;
  private readonly clock: Clock;

  constructor(deps: ImportServiceDeps) {
    this.db = deps.db;
    this.itemService = deps.itemService;
    this.clock = deps.clock ?? systemClock;
  }

  private repo(userId: string): ImportJobRepo {
    return new ImportJobRepo(this.db, userId);
  }

  async create(userId: string, provider: string, fileKey: string): Promise<ImportJobDto> {
    const row = await this.repo(userId).create({ provider, fileKey });
    return toImportJobDto(row);
  }

  async get(userId: string, jobId: string): Promise<ImportJobDto> {
    const row = await this.repo(userId).findById(jobId);
    if (!row) throw AppError.notFound("import_job_not_found", jobId);
    return toImportJobDto(row);
  }

  async list(userId: string, limit = 50): Promise<ImportJobDto[]> {
    const rows = await this.repo(userId).list(limit);
    return rows.map(toImportJobDto);
  }

  async markStatus(userId: string, jobId: string, status: "parsing" | "importing"): Promise<void> {
    await this.repo(userId).update(jobId, { status });
  }

  async fail(userId: string, jobId: string, code: string, message: string): Promise<void> {
    await this.repo(userId).update(jobId, {
      status: "failed",
      error: { code, message },
      finishedAt: this.clock.now(),
    });
  }

  /** ファイルキー。ワーカーが読むので DB に残す */
  async fileKeyOf(userId: string, jobId: string): Promise<string> {
    const row = await this.repo(userId).findById(jobId);
    if (!row) throw AppError.notFound("import_job_not_found", jobId);
    if (!row.fileKey) throw AppError.notFound("import_job_not_found", `${jobId}(アップロードが見つかりません)`);
    return row.fileKey;
  }

  /**
   * プレビューを作る。ここでは何も取り込まない。
   * 「243件見つかりました / 重複21 / [222件を取り込む]」を出すための数え上げ(§9.1)。
   */
  async buildPreview(userId: string, jobId: string, parsed: ParsedImport): Promise<ImportPreview> {
    const items = new SavedItemRepo(this.db, userId);
    const records = parsed.records.filter(hasContent);

    const keys = records
      .map((record) => dedupeKeyOf(record))
      .filter((key): key is string => key !== null);

    const existing = await items.existingDedupeKeys([...new Set(keys)]);

    // ファイル内での重複も数える。同じ投稿が複数リストに入っていることがある
    const seen = new Set<string>();
    let duplicates = 0;
    const byType: Record<string, number> = {};

    for (const record of records) {
      const type = record.type ?? guessType(record);
      byType[type] = (byType[type] ?? 0) + 1;

      const key = dedupeKeyOf(record);
      if (!key) continue;
      if (existing.has(key) || seen.has(key)) duplicates++;
      else seen.add(key);
    }

    const preview: ImportPreview = {
      detectedProvider: parsed.provider,
      detectedLabel: parsed.label,
      total: records.length,
      duplicates,
      importable: records.length - duplicates,
      byType,
      samples: records.slice(0, 5).map((record) => ({
        title: record.title ?? record.text?.slice(0, 80) ?? null,
        url: record.url,
      })),
      truncated: parsed.truncated,
    };

    await this.repo(userId).update(jobId, {
      // 中身から判定した provider を正とする(ユーザーの選択が外れていても取り込める)
      provider: parsed.provider,
      status: "preview_ready",
      preview,
    });

    return preview;
  }

  /**
   * 実際の取り込み。1 件ずつ ItemService.save を通すので、
   * 重複マージ・enrichment 投入・検索テキスト更新が通常保存と完全に同じ経路になる。
   */
  async commit(userId: string, jobId: string, parsed: ParsedImport): Promise<CommitResult> {
    const repo = this.repo(userId);
    let imported = 0;
    let skipped = 0;

    for (const record of parsed.records.filter(hasContent)) {
      try {
        const result = await this.itemService.save(
          userId,
          {
            id: randomUUID(),
            ...(record.type ? { type: record.type } : {}),
            ...(record.url ? { url: record.url } : {}),
            ...(record.text ? { text: record.text } : {}),
            ...(record.title ? { title: record.title } : {}),
            ...(record.capturedAt ? { capturedAt: record.capturedAt.toISOString() } : {}),
            ...(record.originalId ? { originalId: record.originalId } : {}),
            source: { method: "import", service: record.provider },
          },
          "import",
        );

        if (result.created) {
          imported++;
          // 元レコードを丸ごと残す。将来アダプタを直したときに読み直せる(§9.3)
          await this.attachRaw(result.item.id, jobId, record);
        } else {
          skipped++;
        }
      } catch {
        // 1 件の不正データで取り込み全体を止めない
        skipped++;
      }
    }

    await repo.update(jobId, {
      status: "done",
      importedCount: imported,
      skippedCount: skipped,
      finishedAt: this.clock.now(),
      // 取り込みが終わればアップロードは不要。キーを外して削除できるようにする
      fileKey: null,
    });

    return { imported, skipped };
  }

  /** SourceContext.metadata に provider ブロックを足す */
  private async attachRaw(itemId: string, jobId: string, record: ImportRecord): Promise<void> {
    await this.db
      .update(schema.sourceContexts)
      .set({
        metadata: {
          [record.provider]: record.raw,
          importJobId: jobId,
          ...(record.originalId ? { originalId: record.originalId } : {}),
        },
      })
      .where(eq(schema.sourceContexts.itemId, itemId));
  }
}

/**
 * 中身のあるレコードだけを対象にする。
 *
 * ItemService.save は zod 検証済みの入力を前提としており(検証は API 層にある)、
 * 空のレコードをそのまま渡すと「タイトルも URL も無いアイテム」が静かに増える。
 * プレビューと取り込みの両方で同じ関数を通し、件数がずれないようにする。
 */
function hasContent(record: ImportRecord): boolean {
  return Boolean(record.url ?? record.text ?? record.title);
}

function dedupeKeyOf(record: ImportRecord): string | null {
  return buildDedupeKey({
    provider: record.provider,
    originalId: record.originalId ?? undefined,
    url: record.url ?? undefined,
  });
}

/** プレビューの内訳表示用。保存時の推定と完全一致しなくてよい */
function guessType(record: ImportRecord): ItemType {
  if (record.url) return "url";
  if (record.text) return "text";
  return "idea";
}
