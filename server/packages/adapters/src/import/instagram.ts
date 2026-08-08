/**
 * Instagram(Meta「あなたの情報をダウンロード」JSON)。
 *
 * 形式は年に何度も変わる。パスも `saved/saved_posts.json` と
 * `your_instagram_activity/saved/saved_posts.json` の両方が出回っているので、
 * ディレクトリ構造ではなくファイル名と中身のキーで判定する。
 *
 * レコードは概ねこの形:
 *   { "title": "<投稿者のユーザー名>",
 *     "string_map_data": { "Saved on": { "href": "https://...", "timestamp": 1700000000 } } }
 * キー名("Saved on")はエクスポートの言語設定で変わるため、キー名に依存しない。
 */
import {
  decodeText,
  firstNonEmpty,
  fixMojibake,
  normalizeWith,
  toDate,
  type FileEntry,
  type ImportAdapter,
  type NormalizedItem,
  type RawImportRecord,
} from "./types.js";

const SAVED_FILE = /(^|\/)saved_(posts|collections)\.json$/i;
const LIKED_FILE = /(^|\/)liked_(posts|comments)\.json$/i;

interface StringMapEntry {
  href?: string;
  value?: string;
  timestamp?: number;
}

function targetFiles(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => SAVED_FILE.test(file.path) || LIKED_FILE.test(file.path));
}

/** 保存済みメディアの配列を探す。トップレベルのキー名が版によって違う */
function extractEntries(parsed: unknown): Record<string, unknown>[] {
  if (Array.isArray(parsed)) {
    return parsed.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null);
  }
  if (typeof parsed !== "object" || parsed === null) return [];

  for (const value of Object.values(parsed as Record<string, unknown>)) {
    if (Array.isArray(value) && value.length > 0) {
      return value.filter(
        (v): v is Record<string, unknown> => typeof v === "object" && v !== null,
      );
    }
  }
  return [];
}

/** string_map_data / media_map_data から href と timestamp を取り出す */
function readMaps(record: Record<string, unknown>): { href: string | null; at: Date | null } {
  for (const key of ["string_map_data", "media_map_data", "string_list_data"]) {
    const container = record[key];
    if (!container) continue;

    const entries: StringMapEntry[] = Array.isArray(container)
      ? (container as StringMapEntry[])
      : Object.values(container as Record<string, StringMapEntry>);

    for (const entry of entries) {
      if (entry && typeof entry === "object" && (entry.href ?? entry.value)) {
        return {
          href: firstNonEmpty(entry.href, entry.value),
          at: toDate(entry.timestamp),
        };
      }
    }
  }
  return { href: null, at: null };
}

/** URL から投稿の短縮コードを取る。これが provider 側の一意 ID として一番安定している */
function shortcodeOf(url: string | null): string | null {
  if (!url) return null;
  const match = /instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(url);
  return match?.[1] ?? null;
}

export const instagramAdapter: ImportAdapter = {
  provider: "instagram",
  label: "Instagram",

  detect(files) {
    return targetFiles(files).length > 0;
  },

  async *parse(files) {
    for (const file of targetFiles(files)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(decodeText(file.bytes));
      } catch {
        continue; // 1 ファイルの破損で全体を落とさない
      }

      for (const record of extractEntries(parsed)) {
        const { href, at } = readMaps(record);
        if (!href) continue;

        const author = firstNonEmpty(record["title"]);
        yield {
          originalId: shortcodeOf(href),
          url: href,
          // 保存済み投稿にはキャプションが含まれない。投稿者名だけが手掛かり
          title: author ? fixMojibake(`@${author} の投稿`) : null,
          text: null,
          capturedAt: at,
          raw: { ...record, sourceFile: file.path },
        };
      }
    }
  },

  normalize(record): NormalizedItem {
    return { ...normalizeWith("instagram", record), type: "post" };
  },
};
