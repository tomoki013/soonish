import { describe, expect, it } from "vitest";
import { extractMetadata } from "./extract.js";
import { isBlockedAddress } from "./safe-fetch.js";

describe("extractMetadata", () => {
  it("OGP を優先して読む", () => {
    const meta = extractMetadata(
      `<html><head>
        <title>タイトルタグ</title>
        <meta property="og:title" content="OGP タイトル">
        <meta property="og:description" content="説明文">
        <meta property="og:image" content="/img/hero.jpg">
        <meta property="og:site_name" content="Example">
       </head><body><article>本文です。</article></body></html>`,
      "https://example.com/page",
    );

    expect(meta.title).toBe("OGP タイトル");
    expect(meta.description).toBe("説明文");
    expect(meta.imageUrl).toBe("https://example.com/img/hero.jpg");
    expect(meta.siteName).toBe("Example");
    expect(meta.excerpt).toContain("本文です");
  });

  it("OGP が無ければ title タグに落ちる", () => {
    const meta = extractMetadata("<html><head><title>ただのタイトル</title></head></html>", "https://example.com/");
    expect(meta.title).toBe("ただのタイトル");
  });

  it("何も無ければ埋めない(null のまま enrich に渡す)", () => {
    const meta = extractMetadata("<html><body></body></html>", "https://example.com/");
    expect(meta.title).toBeNull();
    expect(meta.imageUrl).toBeNull();
  });

  it("canonical を絶対 URL にする", () => {
    const meta = extractMetadata(
      '<html><head><link rel="canonical" href="/正規/パス"></head></html>',
      "https://example.com/a/b",
    );
    expect(meta.canonicalUrl).toBe("https://example.com/%E6%AD%A3%E8%A6%8F/%E3%83%91%E3%82%B9");
  });

  it("http/https 以外のスキームの画像 URL は捨てる(ページ側の値を信用しない)", () => {
    for (const href of ["javascript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd"]) {
      const meta = extractMetadata(
        `<html><head><meta property="og:image" content="${href}"></head></html>`,
        "https://example.com/",
      );
      expect(meta.imageUrl, `${href} は捨てられるべき`).toBeNull();
    }
  });

  it("壊れた HTML でも落ちない", () => {
    expect(() => extractMetadata("<html><head><meta ", "https://example.com/")).not.toThrow();
  });
});

describe("isBlockedAddress(SSRF ガード)", () => {
  it("プライベート・ループバック・リンクローカルを拒否する", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "192.168.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "169.254.169.254", // クラウドのメタデータエンドポイント
      "0.0.0.0",
      "100.64.0.1",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isBlockedAddress(address), `${address} は拒否されるべき`).toBe(true);
    }
  });

  it("グローバルアドレスは通す", () => {
    for (const address of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:2800:220:1::1"]) {
      expect(isBlockedAddress(address), `${address} は許可されるべき`).toBe(false);
    }
  });

  it("IP として解釈できないものは通さない", () => {
    expect(isBlockedAddress("not-an-ip")).toBe(true);
  });
});
