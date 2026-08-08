/**
 * SSRF 対策つきの HTTP 取得(設計書 §14)。
 *
 * ユーザーが共有した URL をサーバーが取りに行く以上、内部ネットワークへの
 * 踏み台にされうる。以下を必ず守る:
 *   - 名前解決した IP がプライベート/ループバック/リンクローカルなら拒否
 *   - リダイレクトは自前で追い、毎回同じ検査を通す(302 で内部に飛ばされる攻撃を防ぐ)
 *   - サイズ・時間の上限
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class UnsafeUrlError extends Error {
  constructor(reason: string) {
    super(`取得できない URL です: ${reason}`);
    this.name = "UnsafeUrlError";
  }
}

/** RFC1918 等の到達してはいけない範囲 */
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const parts = address.split(".").map(Number);
    const [a = 0, b = 0] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // ループバック
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // リンクローカル(クラウドのメタデータ含む)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // マルチキャスト・予約
    return false;
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80")) return true; // リンクローカル
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ユニークローカル
    // IPv4 射影アドレス(::ffff:10.0.0.1 など)は v4 の規則で判定する
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isBlockedAddress(mapped[1]);
    return false;
  }
  return true; // IP として解釈できないものは通さない
}

async function assertSafeUrl(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError(`許可されていないスキーム: ${url.protocol}`);
  }
  const host = url.hostname;

  // ホスト名がそのまま IP のケース
  if (isIP(host) && isBlockedAddress(host)) {
    throw new UnsafeUrlError(`到達を許可していないアドレス: ${host}`);
  }

  const resolved = await lookup(host, { all: true }).catch(() => {
    throw new UnsafeUrlError(`名前解決に失敗しました: ${host}`);
  });
  if (resolved.length === 0) throw new UnsafeUrlError(`名前解決できません: ${host}`);
  for (const entry of resolved) {
    if (isBlockedAddress(entry.address)) {
      throw new UnsafeUrlError(`内部アドレスに解決されました: ${host}`);
    }
  }
}

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string | null;
  body: string;
}

const DEFAULTS = {
  maxBytes: 2 * 1024 * 1024,
  timeoutMs: 10_000,
  maxRedirects: 5,
  userAgent: "SoonishBot/1.0 (+https://soonish.app/bot)",
} as const;

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const config = { ...DEFAULTS, ...options };
  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("URL として解釈できません");
  }

  for (let hop = 0; hop <= config.maxRedirects; hop += 1) {
    await assertSafeUrl(current);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual", // 自前で追って毎回 SSRF 検査する
        signal: controller.signal,
        headers: { "user-agent": config.userAgent, accept: "text/html,*/*;q=0.8" },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new UnsafeUrlError("リダイレクト先が示されていません");
      current = new URL(location, current);
      continue;
    }

    const contentType = response.headers.get("content-type");
    const body = await readCapped(response, config.maxBytes);
    return { finalUrl: current.toString(), status: response.status, contentType, body };
  }

  throw new UnsafeUrlError("リダイレクトが多すぎます");
}

/** 上限を超えたら途中で打ち切る。巨大なファイルでメモリを食い潰さないため */
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.slice(0, value.byteLength - (total - maxBytes)));
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}
