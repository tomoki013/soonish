/**
 * ページの HTML からは題名が取れない提供元の救済(設計書 §13)。
 *
 * Google マップがまさにこれで、どの地点を開いても `<title>` は「Google Maps」、
 * OGP の説明文も共通の宣伝文になる。地点名は JavaScript で描かれるので、
 * HTML を取得しただけでは出てこない。
 *
 * **ただし地点名は URL のパスに入っている。** `/maps/place/東京タワー/@35.6,139.7`
 * そこから取る。スクレイピングより壊れにくく、相手に負荷もかけない。
 */

/** 題名として使い物にならない、提供元共通の文言 */
const GENERIC_TITLES = new Set(["google maps", "google マップ", "maps"]);

export function isGenericTitle(title: string | null): boolean {
  if (!title) return true;
  return GENERIC_TITLES.has(title.trim().toLowerCase());
}

function isGoogleMapsHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^www\./, "");
  return (
    normalized === "google.com" ||
    normalized.startsWith("google.") ||
    normalized === "maps.google.com" ||
    normalized.endsWith(".google.com")
  );
}

/** 座標や place_id は地点名ではない */
function looksLikeName(value: string): boolean {
  if (!value) return false;
  if (/^@?-?\d+\.\d+,/.test(value)) return false;          // 35.6,139.7
  if (/^place_id:/i.test(value)) return false;
  if (/^data=/.test(value)) return false;
  if (value.length > 120) return false;
  return true;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " ")).trim();
  } catch {
    return value.replace(/\+/g, " ").trim();
  }
}

/**
 * Google マップの URL から地点名を取る。
 * 取れなければ null(無理に埋めない)。
 */
export function googleMapsPlaceName(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!isGoogleMapsHost(url.hostname)) return null;

  // /maps/place/<地点名>/@... が一番よくある形
  const fromPath = /\/maps\/place\/([^/@]+)/.exec(url.pathname);
  if (fromPath?.[1]) {
    const name = decode(fromPath[1]);
    if (looksLikeName(name)) return name;
  }

  // ?q=<地点名> は検索リンクから来る
  const query = url.searchParams.get("q");
  if (query) {
    const name = decode(query);
    if (looksLikeName(name)) return name;
  }

  return null;
}

/**
 * 短縮リンクがリダイレクトされず、中継ページが返ってきたときの保険。
 *
 * `maps.app.goo.gl` は Firebase Dynamic Links で、環境によっては
 * 302 ではなく中継 HTML を返す。その本文に本来の行き先が入っている。
 */
export function googleMapsUrlInBody(body: string): string | null {
  const match = /https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\/[^"'\s\\<>]+/.exec(body);
  if (!match) return null;

  // HTML エンティティとして書かれていることがある
  return match[0].replace(/&amp;/g, "&");
}

/**
 * 取得結果から、より良い題名を導く。
 * 見つからなければ null を返し、呼び出し側は元の題名のままにする。
 */
export function recoverTitle(finalUrl: string, body: string): string | null {
  const direct = googleMapsPlaceName(finalUrl);
  if (direct) return direct;

  // リダイレクトされていない短縮リンク経由
  const embedded = googleMapsUrlInBody(body);
  return embedded ? googleMapsPlaceName(embedded) : null;
}
