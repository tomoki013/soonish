/**
 * X(Twitter)アーカイブ。
 *
 * `data/bookmark.js` / `data/like.js` は JSON ではなく
 * `window.YTD.bookmark.part0 = [ ... ]` という JS 代入文で始まる。
 * 右辺だけを切り出して JSON として読む。
 */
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

const TARGET_FILE = /(^|\/)(bookmark|like|tweets)(-part\d+)?\.js(on)?$/i;
const ASSIGNMENT = /^\s*window\.YTD\.[A-Za-z0-9_]+\.part\d+\s*=\s*/;

function targetFiles(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => TARGET_FILE.test(file.path));
}

function parseYtd(text: string): Record<string, unknown>[] {
  const json = text.replace(ASSIGNMENT, "").trim();
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
      : [];
  } catch {
    return [];
  }
}

/** レコードは { bookmark: {...} } / { like: {...} } / { tweet: {...} } のいずれかで包まれている */
function unwrap(record: Record<string, unknown>): Record<string, unknown> {
  const values = Object.values(record);
  if (values.length === 1 && typeof values[0] === "object" && values[0] !== null) {
    return values[0] as Record<string, unknown>;
  }
  return record;
}

function tweetUrl(inner: Record<string, unknown>): string | null {
  const expanded = firstNonEmpty(inner["expandedUrl"]);
  if (expanded) return expanded;
  const id = firstNonEmpty(inner["tweetId"], inner["id_str"], inner["id"]);
  return id ? `https://x.com/i/status/${id}` : null;
}

export const xAdapter: ImportAdapter = {
  provider: "x",
  label: "X(Twitter)",

  detect(files) {
    return targetFiles(files).some((file) =>
      ASSIGNMENT.test(decodeText(file.bytes.subarray(0, 128))),
    );
  },

  async *parse(files) {
    for (const file of targetFiles(files)) {
      for (const record of parseYtd(decodeText(file.bytes))) {
        const inner = unwrap(record);
        const url = tweetUrl(inner);
        const text = firstNonEmpty(inner["fullText"], inner["full_text"], inner["text"]);
        if (!url && !text) continue;

        yield {
          originalId: firstNonEmpty(inner["tweetId"], inner["id_str"], inner["id"]),
          url,
          // ポストの本文はタイトルではない。text 側に入れて、表示名は保存側の推定に任せる
          title: null,
          text,
          capturedAt: toDate(inner["created_at"] ?? inner["createdAt"]),
          raw: { ...inner, sourceFile: file.path },
        };
      }
    }
  },

  normalize(record): NormalizedItem {
    return { ...normalizeWith("x", record), type: "post" };
  },
};
