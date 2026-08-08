/**
 * 判定できなかったファイルの受け皿(設計書 §9.2)。
 * ここに落ちても「取り込めません」で終わらせない。列を推定して拾えるだけ拾う。
 */
import {
  csvToObjects,
  findRecordArray,
  inferFieldMap,
  type FieldRole,
} from "./tabular.js";
import {
  decodeText,
  firstNonEmpty,
  normalizeWith,
  toDate,
  type FileEntry,
  type ImportAdapter,
  type NormalizedItem,
  type RawImportRecord,
} from "./types.js";

function pick(record: Record<string, unknown>, map: Partial<Record<FieldRole, string>>, role: FieldRole): unknown {
  const key = map[role];
  return key ? record[key] : undefined;
}

function toRecords(
  records: Record<string, unknown>[],
): RawImportRecord[] {
  const map = inferFieldMap(records);
  return records.map((record) => ({
    originalId: firstNonEmpty(pick(record, map, "id")),
    url: firstNonEmpty(pick(record, map, "url")),
    title: firstNonEmpty(pick(record, map, "title")),
    text: firstNonEmpty(pick(record, map, "text")),
    capturedAt: toDate(pick(record, map, "date")),
    raw: record,
  }));
}

/** 中身が空のレコードまで作らない。URL もタイトルも本文も無いものは捨てる */
export function hasContent(record: RawImportRecord): boolean {
  return Boolean(record.url ?? record.title ?? record.text);
}

function jsonFiles(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => /\.(json|jsonl|ndjson)$/i.test(file.path));
}

function csvFiles(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => /\.csv$/i.test(file.path));
}

/** JSON / JSONL のどちらでも読む。判別は中身で行う */
function parseJsonLike(text: string): Record<string, unknown>[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  try {
    const parsed: unknown = JSON.parse(trimmed);
    return findRecordArray(parsed) ?? [];
  } catch {
    // JSONL(1 行 1 レコード)
    const records: Record<string, unknown>[] = [];
    for (const line of trimmed.split("\n")) {
      const value = line.trim();
      if (!value) continue;
      try {
        const parsed: unknown = JSON.parse(value);
        if (typeof parsed === "object" && parsed !== null) {
          records.push(parsed as Record<string, unknown>);
        }
      } catch {
        // 壊れた行は飛ばす。1 行のために全体を失敗させない
      }
    }
    return records;
  }
}

export const genericJsonAdapter: ImportAdapter = {
  provider: "generic_json",
  label: "JSON ファイル",

  detect(files) {
    return jsonFiles(files).length > 0;
  },

  async *parse(files) {
    for (const file of jsonFiles(files)) {
      const records = parseJsonLike(decodeText(file.bytes));
      if (records.length === 0) continue;
      for (const record of toRecords(records)) {
        if (hasContent(record)) yield record;
      }
    }
  },

  normalize(record): NormalizedItem {
    return normalizeWith("generic_json", record);
  },
};

export const genericCsvAdapter: ImportAdapter = {
  provider: "generic_csv",
  label: "CSV ファイル",

  detect(files) {
    return csvFiles(files).length > 0;
  },

  async *parse(files) {
    for (const file of csvFiles(files)) {
      const records = csvToObjects(decodeText(file.bytes));
      if (records.length === 0) continue;
      for (const record of toRecords(records)) {
        if (hasContent(record)) yield record;
      }
    }
  },

  normalize(record): NormalizedItem {
    return normalizeWith("generic_csv", record);
  },
};
