/**
 * アダプタの登録簿(設計書 §9.2)。
 *
 * 順序に意味がある。**専用アダプタを先に、Generic を最後に置くこと。**
 * Instagram の ZIP には JSON が入っているので、Generic を先に評価すると
 * 常に Generic が当たってしまい、専用の正規化が効かなくなる。
 */
import { ArchiveError, readArchive } from "./archive.js";
import { genericCsvAdapter, genericJsonAdapter } from "./generic.js";
import { googleAdapter } from "./google.js";
import { instagramAdapter } from "./instagram.js";
import { xAdapter } from "./x.js";
import type { FileEntry, ImportAdapter, NormalizedItem } from "./types.js";

export const IMPORT_ADAPTERS: readonly ImportAdapter[] = [
  instagramAdapter,
  googleAdapter,
  xAdapter,
  genericJsonAdapter,
  genericCsvAdapter,
];

export function adapterFor(provider: string): ImportAdapter | undefined {
  return IMPORT_ADAPTERS.find((adapter) => adapter.provider === provider);
}

/**
 * 中身を見てアダプタを選ぶ。
 * ユーザーが選んだ provider が外れていても、実際の中身を優先する
 * (「Instagram」を選んで Google の ZIP を入れても取り込めるようにする)。
 */
export function detectAdapter(files: FileEntry[]): ImportAdapter | null {
  return IMPORT_ADAPTERS.find((adapter) => adapter.detect(files)) ?? null;
}

export interface ParsedArchive {
  adapter: ImportAdapter;
  items: NormalizedItem[];
}

/** 1 回の取り込みで扱う上限。これを超えたら先頭から切る(プレビューに件数を出す) */
export const MAX_IMPORT_ITEMS = 20_000;

export async function parseArchive(
  filename: string,
  bytes: Uint8Array,
): Promise<ParsedArchive | null> {
  const files = readArchive(filename, bytes);
  const adapter = detectAdapter(files);
  if (!adapter) return null;

  const items: NormalizedItem[] = [];
  for await (const record of adapter.parse(files)) {
    items.push(adapter.normalize(record));
    if (items.length >= MAX_IMPORT_ITEMS) break;
  }
  return { adapter, items };
}

export { ArchiveError, readArchive };
export { csvToObjects, findRecordArray, inferFieldMap, parseCsv } from "./tabular.js";
export { genericCsvAdapter, genericJsonAdapter } from "./generic.js";
export { googleAdapter } from "./google.js";
export { instagramAdapter } from "./instagram.js";
export { xAdapter } from "./x.js";
export {
  decodeText,
  fixMojibake,
  toDate,
  type FileEntry,
  type ImportAdapter,
  type NormalizedItem,
  type RawImportRecord,
} from "./types.js";
