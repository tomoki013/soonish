/**
 * Google Takeout。v1 では「保存した場所(マップ)」と「ブックマーク」を扱う。
 *
 * マップの保存済みは 2 形式が現役:
 *   - `Saved Places.json` — GeoJSON FeatureCollection
 *   - `保存済み/<リスト名>.csv` — Title, Note, URL の 3 列
 * ディレクトリ名が言語で変わるので、パスではなく中身で判定する。
 */
import { csvToObjects } from "./tabular.js";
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

interface GeoFeature {
  type?: string;
  properties?: {
    Title?: string;
    Published?: string;
    Updated?: string;
    Location?: {
      "Business Name"?: string;
      Address?: string;
      "Geo Coordinates"?: unknown;
    };
    "Google Maps URL"?: string;
  };
}

function savedPlacesJson(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => /\.json$/i.test(file.path) && looksLikeGeoJson(file));
}

function looksLikeGeoJson(file: FileEntry): boolean {
  // 全部読まずに先頭だけ見る。Takeout の JSON は数十 MB になることがある
  const head = decodeText(file.bytes.subarray(0, 512));
  return head.includes("FeatureCollection");
}

function savedPlacesCsv(files: FileEntry[]): FileEntry[] {
  return files.filter((file) => {
    if (!/\.csv$/i.test(file.path)) return false;
    const head = decodeText(file.bytes.subarray(0, 256)).toLowerCase();
    return head.includes("url") && (head.includes("title") || head.includes("タイトル"));
  });
}

function isMapsUrl(value: unknown): boolean {
  return typeof value === "string" && /(google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(value);
}

/** Maps URL の place id / cid。これがあれば再エクスポートしても同じ ID になる */
function placeIdOf(url: string | null): string | null {
  if (!url) return null;
  // `?cid=123` と `?q=place_id:ChIJ...` の両方が出回っている
  const query = /(?:[?&](?:cid|ftid|place_id)=|place_id:)([^&]+)/.exec(url);
  if (query?.[1]) return decodeURIComponent(query[1]);
  const short = /maps\.app\.goo\.gl\/([A-Za-z0-9_-]+)/.exec(url);
  return short?.[1] ?? null;
}

export const googleAdapter: ImportAdapter = {
  provider: "google",
  label: "Google マップの保存済み",

  detect(files) {
    return savedPlacesJson(files).length > 0 || savedPlacesCsv(files).length > 0;
  },

  async *parse(files) {
    for (const file of savedPlacesJson(files)) {
      let parsed: { features?: GeoFeature[] };
      try {
        parsed = JSON.parse(decodeText(file.bytes)) as { features?: GeoFeature[] };
      } catch {
        continue;
      }

      for (const feature of parsed.features ?? []) {
        const props = feature.properties ?? {};
        const url = firstNonEmpty(props["Google Maps URL"]);
        const title = firstNonEmpty(props.Location?.["Business Name"], props.Title);
        if (!url && !title) continue;

        yield {
          originalId: placeIdOf(url),
          url,
          title,
          text: firstNonEmpty(props.Location?.Address),
          capturedAt: toDate(props.Published ?? props.Updated),
          raw: { ...(feature as Record<string, unknown>), sourceFile: file.path },
        };
      }
    }

    for (const file of savedPlacesCsv(files)) {
      // リスト名をメモ代わりに残す。「行きたい店」等がファイル名になっている
      const listName = (file.path.split("/").pop() ?? "").replace(/\.csv$/i, "");

      for (const record of csvToObjects(decodeText(file.bytes))) {
        const url = firstNonEmpty(record["URL"], record["url"], record["リンク"]);
        const title = firstNonEmpty(record["Title"], record["タイトル"], record["Name"]);
        if (!url && !title) continue;

        yield {
          originalId: placeIdOf(url),
          url,
          title,
          text: firstNonEmpty(record["Note"], record["メモ"], record["Comment"]),
          capturedAt: null,
          raw: { ...record, list: listName, sourceFile: file.path },
        };
      }
    }
  },

  normalize(record): NormalizedItem {
    return {
      ...normalizeWith("google", record),
      // マップ以外の URL が混ざることがあるので、場所だと言い切れるときだけ place にする
      type: isMapsUrl(record.url) ? "place" : null,
    };
  },
};
