/**
 * アップロードされたファイルを FileEntry の配列にする。
 *
 * ZIP なら展開し、単体の JSON/CSV ならそのまま 1 件として扱う。
 * ユーザーに「ZIP を解いてから入れて」と言わせないために、どちらも受ける。
 */
import { unzipSync } from "fflate";
import type { FileEntry } from "./types.js";

/** ZIP 爆弾よけ。展開後の合計がこれを超えたら弾く */
const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 50_000;

export class ArchiveError extends Error {
  constructor(
    message: string,
    readonly code: "unreadable_archive" | "archive_too_large",
  ) {
    super(message);
  }
}

function isZip(bytes: Uint8Array): boolean {
  // "PK\x03\x04"(通常) / "PK\x05\x06"(空 ZIP)
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/**
 * 中身に使わないファイルは最初から捨てる。エクスポートの大半は画像で、
 * 全部メモリに載せると数 GB になる(Instagram の実物で踏む)。
 */
function isInteresting(path: string): boolean {
  if (path.endsWith("/")) return false;
  const name = path.split("/").pop() ?? "";
  if (name.startsWith(".") || path.startsWith("__MACOSX/")) return false;
  // .js が要るのは X。エクスポートが `window.YTD.like.part0 = [...]` 形式のため
  return /\.(json|csv|jsonl|ndjson|html|txt|js)$/i.test(name);
}

export function readArchive(filename: string, bytes: Uint8Array): FileEntry[] {
  if (!isZip(bytes)) {
    return [{ path: filename.split("/").pop() ?? filename, bytes }];
  }

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, { filter: (file) => isInteresting(file.name) });
  } catch (error) {
    throw new ArchiveError(
      `ZIP を展開できませんでした: ${error instanceof Error ? error.message : String(error)}`,
      "unreadable_archive",
    );
  }

  const entries: FileEntry[] = [];
  let total = 0;
  for (const [path, content] of Object.entries(unzipped)) {
    total += content.byteLength;
    if (total > MAX_UNCOMPRESSED_BYTES || entries.length >= MAX_ENTRIES) {
      throw new ArchiveError("ファイルが大きすぎます", "archive_too_large");
    }
    entries.push({ path, bytes: content });
  }
  return entries;
}
