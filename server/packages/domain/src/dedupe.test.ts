import { describe, expect, it } from "vitest";
import { buildDedupeKey, normalizeUrl } from "./dedupe.js";

describe("normalizeUrl", () => {
  it("トラッキングパラメータを除去する", () => {
    expect(
      normalizeUrl("https://example.com/article?utm_source=twitter&utm_medium=social&id=42"),
    ).toBe("https://example.com/article?id=42");
  });

  it("fbclid / igshid / si を除去する", () => {
    expect(normalizeUrl("https://example.com/p?fbclid=abc&igshid=def&si=ghi")).toBe(
      "https://example.com/p",
    );
  });

  it("www とスキームと既定ポートを正規化する", () => {
    expect(normalizeUrl("http://www.Example.com:80/Path/")).toBe("https://example.com/Path");
  });

  it("パス末尾のスラッシュを落とすが、ルートは残す", () => {
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com/");
    expect(normalizeUrl("https://example.com/a/b/")).toBe("https://example.com/a/b");
  });

  it("クエリの順序に依存しない", () => {
    expect(normalizeUrl("https://example.com/s?b=2&a=1")).toBe(
      normalizeUrl("https://example.com/s?a=1&b=2"),
    );
  });

  it("フラグメントを除去する", () => {
    expect(normalizeUrl("https://example.com/doc#section-3")).toBe("https://example.com/doc");
  });

  it("youtu.be の短縮 URL を watch 形式に展開する", () => {
    expect(normalizeUrl("https://youtu.be/dQw4w9WgXcQ?t=42")).toBe(
      "https://youtube.com/watch?v=dQw4w9WgXcQ",
    );
  });

  it("YouTube の再生位置やプレイリストを無視して同一動画に収束させる", () => {
    expect(normalizeUrl("https://m.youtube.com/watch?v=abc123&list=PL1&t=90")).toBe(
      "https://youtube.com/watch?v=abc123",
    );
  });

  it("twitter.com と x.com を同一視する", () => {
    expect(normalizeUrl("https://mobile.twitter.com/user/status/1")).toBe(
      normalizeUrl("https://x.com/user/status/1"),
    );
  });

  it("大文字小文字が違うパスは別物として扱う", () => {
    expect(normalizeUrl("https://example.com/Path")).not.toBe(
      normalizeUrl("https://example.com/path"),
    );
  });

  it("URL でない文字列や非 http スキームは null", () => {
    expect(normalizeUrl("not a url")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("mailto:a@example.com")).toBeNull();
  });
});

describe("buildDedupeKey", () => {
  it("provider と originalId があればそれを最優先する", () => {
    expect(
      buildDedupeKey({ provider: "Instagram", originalId: "media_123", url: "https://x.com/a" }),
    ).toBe("instagram:media_123");
  });

  it("provider がなければ正規化 URL を使う", () => {
    expect(buildDedupeKey({ url: "https://www.example.com/a?utm_source=x" })).toBe(
      "url:https://example.com/a",
    );
  });

  it("同じページの別表記が同じキーになる", () => {
    const a = buildDedupeKey({ url: "http://www.example.com/post/?utm_campaign=spring" });
    const b = buildDedupeKey({ url: "https://example.com/post" });
    expect(a).toBe(b);
  });

  it("URL も provider もなければ null(重複判定しない)", () => {
    expect(buildDedupeKey({})).toBeNull();
    expect(buildDedupeKey({ url: "ただのメモ" })).toBeNull();
  });

  it("originalId だけでは provider キーにならない", () => {
    expect(buildDedupeKey({ originalId: "123" })).toBeNull();
  });
});
