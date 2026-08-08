/**
 * HTML から表示に必要な最小限のメタデータを取り出す。
 * 取れないものは無理に埋めない(null のまま enrich に渡す)。
 */
import { parse } from "node-html-parser";

export interface PageMetadata {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
  canonicalUrl: string | null;
  /** 本文の抜粋。enrich と embedding の入力に使う */
  excerpt: string | null;
  /** 元の og:* などを丸ごと保持しておく(将来の再解釈のため) */
  raw: Record<string, string>;
}

const MAX_EXCERPT_LENGTH = 4000;

export function extractMetadata(html: string, baseUrl: string): PageMetadata {
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false } });

  const meta: Record<string, string> = {};
  for (const element of root.querySelectorAll("meta")) {
    const key = element.getAttribute("property") ?? element.getAttribute("name");
    const content = element.getAttribute("content");
    if (key && content) meta[key.toLowerCase()] = content;
  }

  const canonicalHref = root.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;
  const documentTitle = root.querySelector("title")?.text?.trim() ?? null;

  const title =
    meta["og:title"] ?? meta["twitter:title"] ?? (documentTitle || null);
  const description =
    meta["og:description"] ?? meta["twitter:description"] ?? meta["description"] ?? null;
  const image = meta["og:image"] ?? meta["twitter:image"] ?? meta["og:image:url"] ?? null;

  // 本文らしき要素から抜粋を作る。取れなければ description で代替
  const article = root.querySelector("article") ?? root.querySelector("main") ?? root.querySelector("body");
  const bodyText = article?.text.replace(/\s+/g, " ").trim() ?? "";
  const excerpt = bodyText.length > 0 ? bodyText.slice(0, MAX_EXCERPT_LENGTH) : description;

  return {
    title: clean(title),
    description: clean(description),
    imageUrl: absolutize(image, baseUrl),
    siteName: clean(meta["og:site_name"] ?? null),
    canonicalUrl: absolutize(canonicalHref, baseUrl),
    excerpt: clean(excerpt),
    raw: meta,
  };
}

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 相対 URL を絶対化する。
 * ページ側が入れてきた値なので信用せず、http/https 以外は捨てる
 * (javascript: や data: をそのまま displayImage に保存しないため)。
 */
function absolutize(href: string | null | undefined, baseUrl: string): string | null {
  if (!href) return null;
  try {
    const url = new URL(href, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
