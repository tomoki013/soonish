/**
 * 重複検出キーの生成(設計書 §9.4)。
 *
 * 優先順:
 *   1. provider:original_id(例 instagram:media_123)— 最も信頼できる
 *   2. 正規化した canonical URL
 *   3. なし(text / idea / photo)→ dedupe しない
 *
 * ここは純粋関数に保つこと。Import・Share Extension 経由の保存・AI write-back の
 * すべてが同じ規則を通る必要があるため(§12)。
 */

/** 除去するトラッキングパラメータ。前方一致は TRACKING_PREFIXES で扱う */
const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "yclid",
  "twclid",
  "igshid",
  "igsh",
  "si",
  "ref",
  "ref_src",
  "ref_url",
  "source",
  "mc_cid",
  "mc_eid",
  "_ga",
  "_gl",
  "spm",
  "scid",
]);

const TRACKING_PREFIXES: readonly string[] = ["utm_", "pk_", "at_", "hsa_", "vero_"];

/** ホストごとの正規化。短縮 URL・モバイル用ドメインを正規形に寄せる */
const HOST_ALIASES: Readonly<Record<string, string>> = {
  "m.youtube.com": "youtube.com",
  "music.youtube.com": "youtube.com",
  "mobile.twitter.com": "x.com",
  "twitter.com": "x.com",
  "m.facebook.com": "facebook.com",
  "web.archive.org": "web.archive.org",
};

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  if (TRACKING_PARAMS.has(lower)) return true;
  return TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * URL を dedupe 用の正規形にする。
 * 表示用 URL は書き換えない(canonical_url とは別物として保持する)。
 */
export function normalizeUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  // scheme は https に寄せる(同一ページが両方で共有されるため)
  url.protocol = "https:";

  let host = url.hostname.toLowerCase().replace(/^www\./, "");
  host = HOST_ALIASES[host] ?? host;
  url.hostname = host;
  url.port = "";

  // フラグメントは原則ノイズ。ハッシュルーティングのサイトは取りこぼすが v1 では許容
  url.hash = "";

  for (const key of [...url.searchParams.keys()]) {
    if (isTrackingParam(key)) url.searchParams.delete(key);
  }

  // youtu.be/XXX → youtube.com/watch?v=XXX
  if (host === "youtu.be") {
    const videoId = url.pathname.replace(/^\//, "");
    if (videoId) {
      url.hostname = "youtube.com";
      url.pathname = "/watch";
      url.search = "";
      url.searchParams.set("v", videoId);
    }
  }

  // YouTube は v 以外のパラメータ(t, list, pp 等)を落とすと同一動画に収束する
  if (url.hostname === "youtube.com" && url.pathname === "/watch") {
    const videoId = url.searchParams.get("v");
    url.search = "";
    if (videoId) url.searchParams.set("v", videoId);
  }

  // 残ったパラメータは順序非依存にする
  url.searchParams.sort();

  // 末尾スラッシュを統一(ルートは残す)
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "");
  }

  return url.toString();
}

export interface DedupeKeyInput {
  /** 'instagram' | 'x' | ... — Import や provider API 由来のとき */
  provider?: string | undefined;
  /** provider 側の一意 ID */
  originalId?: string | undefined;
  url?: string | undefined;
}

/**
 * 重複判定キー。null を返した場合は「重複判定しない」を意味する
 * (テキスト・アイデア・写真は同じ内容でも別アイテムとして残す)。
 */
export function buildDedupeKey({ provider, originalId, url }: DedupeKeyInput): string | null {
  if (provider && originalId) {
    return `${provider.toLowerCase()}:${originalId}`;
  }
  if (url) {
    const normalized = normalizeUrl(url);
    if (normalized) return `url:${normalized}`;
  }
  return null;
}
