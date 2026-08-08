/**
 * Import ジョブのデータアクセス(設計書 §9.5)。
 * ScopedRepo 経由なので、他人のジョブ ID を渡されても見えない。
 */
import { desc, eq } from "drizzle-orm";
import { schema } from "@soonish/db";
import type { Database } from "@soonish/db";
import { ScopedRepo } from "../scoped-repo.js";

export type ImportJobRow = typeof schema.importJobs.$inferSelect;

export type ImportStatus =
  | "uploaded"
  | "parsing"
  | "preview_ready"
  | "importing"
  | "done"
  | "failed";

/** プレビューの中身。プレビュー画面と履歴の両方がこれを読む */
export interface ImportPreview {
  /** 中身から判定した provider。ユーザーの選択と食い違うことがある */
  detectedProvider: string;
  detectedLabel: string;
  total: number;
  /** 既存と重複していて取り込まれない件数 */
  duplicates: number;
  /** 実際に取り込まれる件数 = total - duplicates */
  importable: number;
  byType: Record<string, number>;
  /** 最初の数件。ユーザーが「これで合ってる」と確認するためだけに使う */
  samples: { title: string | null; url: string | null }[];
  /** 上限で打ち切ったか(§9 の MAX_IMPORT_ITEMS) */
  truncated: boolean;
}

export interface ImportJobDto {
  id: string;
  provider: string;
  status: ImportStatus;
  preview: ImportPreview | null;
  importedCount: number;
  skippedCount: number;
  error: { code: string; message: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export function toImportJobDto(row: ImportJobRow): ImportJobDto {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status as ImportStatus,
    preview: (row.preview as ImportPreview | null) ?? null,
    importedCount: row.importedCount,
    skippedCount: row.skippedCount,
    error: (row.error as ImportJobDto["error"]) ?? null,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

export class ImportJobRepo extends ScopedRepo {
  async create(input: { provider: string; fileKey: string }): Promise<ImportJobRow> {
    const [row] = await this.db
      .insert(schema.importJobs)
      .values({
        userId: this.userId,
        provider: input.provider,
        mode: "file",
        status: "uploaded",
        fileKey: input.fileKey,
      })
      .returning();
    if (!row) throw new Error("import job insert returned no row");
    return row;
  }

  async findById(id: string): Promise<ImportJobRow | undefined> {
    const [row] = await this.db
      .select()
      .from(schema.importJobs)
      .where(this.owned(schema.importJobs, eq(schema.importJobs.id, id)))
      .limit(1);
    return row;
  }

  async list(limit = 50): Promise<ImportJobRow[]> {
    return this.db
      .select()
      .from(schema.importJobs)
      .where(this.owned(schema.importJobs))
      .orderBy(desc(schema.importJobs.createdAt))
      .limit(limit);
  }

  async update(
    id: string,
    patch: Partial<{
      provider: string;
      status: ImportStatus;
      preview: ImportPreview;
      importedCount: number;
      skippedCount: number;
      error: { code: string; message: string } | null;
      finishedAt: Date | null;
      fileKey: string | null;
    }>,
  ): Promise<ImportJobRow | undefined> {
    const [row] = await this.db
      .update(schema.importJobs)
      .set(patch)
      .where(this.owned(schema.importJobs, eq(schema.importJobs.id, id)))
      .returning();
    return row;
  }
}
