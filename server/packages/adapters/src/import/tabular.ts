/**
 * CSV とフィールドマッピングの推定。
 *
 * 「どの列が URL か」をユーザーに選ばせない(設計書 §0「ユーザーにやらせない」)。
 * 列名と中身の両方を見て推定し、外れても保存自体は成立するようにしてある。
 */

/** RFC 4180 準拠の最小パーサ。引用符内の改行とエスケープを扱う */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      // CRLF は 1 つの改行として扱う
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // 末尾の空行を落とす
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export function csvToObjects(input: string): Record<string, unknown>[] {
  const rows = parseCsv(input);
  const header = rows.shift();
  if (!header) return [];

  return rows.map((row) => {
    const record: Record<string, unknown> = {};
    header.forEach((key, index) => {
      const name = key.trim();
      if (name) record[name] = row[index] ?? "";
    });
    return record;
  });
}

/** 列名の候補。左ほど優先 */
const FIELD_HINTS = {
  url: ["url", "link", "href", "uri", "permalink", "address", "web", "リンク", "url欄"],
  title: ["title", "name", "label", "headline", "subject", "タイトル", "名前", "件名"],
  text: ["text", "note", "description", "body", "content", "comment", "caption", "メモ", "説明"],
  id: ["id", "uuid", "guid", "identifier", "original_id", "item_id", "tweet_id", "media_id"],
  date: ["date", "created", "created_at", "timestamp", "time", "saved_at", "added", "日時", "日付"],
} as const;

export type FieldRole = keyof typeof FIELD_HINTS;

function scoreKey(key: string, role: FieldRole): number {
  const lower = key.toLowerCase().replace(/[\s_-]/g, "");
  const hints = FIELD_HINTS[role];
  for (let i = 0; i < hints.length; i++) {
    const hint = hints[i]!.replace(/[\s_-]/g, "");
    if (lower === hint) return 100 - i;
    if (lower.includes(hint)) return 50 - i;
  }
  return 0;
}

function looksLikeUrl(value: unknown): boolean {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim());
}

/**
 * レコード群から役割 → キー名の対応を推定する。
 * URL だけは列名が外れていても中身で拾う(「Bookmarks」のような無名列がよくある)。
 */
export function inferFieldMap(records: Record<string, unknown>[]): Partial<Record<FieldRole, string>> {
  const sample = records.slice(0, 50);
  const keys = new Set<string>();
  for (const record of sample) for (const key of Object.keys(record)) keys.add(key);

  const map: Partial<Record<FieldRole, string>> = {};
  const taken = new Set<string>();

  for (const role of Object.keys(FIELD_HINTS) as FieldRole[]) {
    let best: { key: string; score: number } | null = null;
    for (const key of keys) {
      if (taken.has(key)) continue;
      const score = scoreKey(key, role);
      if (score > 0 && (!best || score > best.score)) best = { key, score };
    }
    if (best) {
      map[role] = best.key;
      taken.add(best.key);
    }
  }

  if (!map.url) {
    // 列名で見つからないので中身で探す。過半数が URL の列を採用する
    for (const key of keys) {
      if (taken.has(key)) continue;
      const values = sample.map((record) => record[key]).filter((v) => v != null && v !== "");
      if (values.length === 0) continue;
      const hits = values.filter(looksLikeUrl).length;
      if (hits / values.length > 0.5) {
        map.url = key;
        taken.add(key);
        break;
      }
    }
  }

  return map;
}

/**
 * ネストした JSON から配列を 1 本掘り当てる。
 * `{"bookmarks": [...]}` のようにキー名が読めるものを優先し、
 * 読めなければ最も長い配列を採る。
 */
export function findRecordArray(value: unknown, depth = 0): Record<string, unknown>[] | null {
  if (depth > 6) return null;

  if (Array.isArray(value)) {
    return value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null);
  }

  if (typeof value !== "object" || value === null) return null;

  let best: Record<string, unknown>[] | null = null;
  for (const nested of Object.values(value as Record<string, unknown>)) {
    const found = findRecordArray(nested, depth + 1);
    if (found && (!best || found.length > best.length)) best = found;
  }
  return best;
}
