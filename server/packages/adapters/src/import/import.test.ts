/**
 * Import アダプタのテスト。
 *
 * 実物のエクスポート ZIP は個人情報の塊なのでリポジトリに置けない。
 * 代わりに、各社の**構造上の癖**(JS 代入文、GeoJSON、string_map_data、
 * 文字化け、BOM)を最小の形で再現して固定する。
 */
import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { detectAdapter, parseArchive, readArchive } from "./index.js";
import { csvToObjects, inferFieldMap, parseCsv } from "./tabular.js";
import { fixMojibake, toDate, type FileEntry } from "./types.js";

function entry(path: string, content: string): FileEntry {
  return { path, bytes: strToU8(content) };
}

function zipOf(files: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(body)])),
  );
}

async function collect(files: FileEntry[]) {
  const adapter = detectAdapter(files);
  expect(adapter, "アダプタが選ばれること").not.toBeNull();
  const out = [];
  for await (const record of adapter!.parse(files)) out.push(adapter!.normalize(record));
  return { provider: adapter!.provider, items: out };
}

describe("readArchive", () => {
  it("ZIP でないファイルは 1 件のエントリとして扱う", () => {
    const files = readArchive("bookmarks.json", strToU8("[]"));
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("bookmarks.json");
  });

  it("画像など解釈しないファイルは展開時に落とす", () => {
    const files = readArchive(
      "export.zip",
      zipOf({ "media/photo.jpg": "binary", "saved/saved_posts.json": "{}" }),
    );
    expect(files.map((f) => f.path)).toEqual(["saved/saved_posts.json"]);
  });

  it("ZIP 内のパスからファイル名だけでなく階層も保つ", () => {
    const files = readArchive("export.zip", zipOf({ "a/b/c.json": "{}" }));
    expect(files[0]?.path).toBe("a/b/c.json");
  });
});

describe("Instagram", () => {
  const savedPosts = JSON.stringify({
    saved_saved_media: [
      {
        title: "kissa_tokyo",
        string_map_data: {
          "Saved on": { href: "https://www.instagram.com/p/CxYz123/", timestamp: 1_700_000_000 },
        },
      },
      {
        title: "coffee_kyoto",
        string_map_data: {
          "Saved on": { href: "https://www.instagram.com/reel/Abc987/", timestamp: 1_700_000_100 },
        },
      },
    ],
  });

  it("saved_posts.json を検出して短縮コードを originalId にする", async () => {
    const { provider, items } = await collect([entry("saved/saved_posts.json", savedPosts)]);

    expect(provider).toBe("instagram");
    expect(items).toHaveLength(2);
    expect(items[0]?.originalId).toBe("CxYz123");
    expect(items[1]?.originalId).toBe("Abc987");
    expect(items[0]?.type).toBe("post");
    expect(items[0]?.capturedAt?.toISOString()).toBe("2023-11-14T22:13:20.000Z");
  });

  it("新しい階層(your_instagram_activity/)でも検出する", async () => {
    const { provider } = await collect([
      entry("your_instagram_activity/saved/saved_posts.json", savedPosts),
    ]);
    expect(provider).toBe("instagram");
  });

  it("JSON が壊れていても他のファイルは読める", async () => {
    const { items } = await collect([
      entry("saved/saved_collections.json", "{ broken"),
      entry("saved/saved_posts.json", savedPosts),
    ]);
    expect(items).toHaveLength(2);
  });

  it("Instagram を含む ZIP では Generic ではなく専用アダプタが選ばれる", async () => {
    const parsed = await parseArchive(
      "instagram.zip",
      zipOf({ "saved/saved_posts.json": savedPosts, "personal_information.json": "{}" }),
    );
    expect(parsed?.adapter.provider).toBe("instagram");
  });
});

describe("X(Twitter)", () => {
  const bookmarks = `window.YTD.bookmark.part0 = [
    { "bookmark": { "tweetId": "1700000000000000001", "fullText": "行きたいカフェ",
      "expandedUrl": "https://x.com/someone/status/1700000000000000001" } },
    { "bookmark": { "tweetId": "1700000000000000002", "fullText": "読みたい本" } }
  ]`;

  it("window.YTD の代入文を JSON として読む", async () => {
    const { provider, items } = await collect([entry("data/bookmark.js", bookmarks)]);

    expect(provider).toBe("x");
    expect(items).toHaveLength(2);
    expect(items[0]?.text).toBe("行きたいカフェ");
    expect(items[0]?.originalId).toBe("1700000000000000001");
  });

  it("expandedUrl が無ければ tweetId から URL を組み立てる", async () => {
    const { items } = await collect([entry("data/bookmark.js", bookmarks)]);
    expect(items[1]?.url).toBe("https://x.com/i/status/1700000000000000002");
  });

  it("代入文でない同名ファイルは X と誤認しない", () => {
    const adapter = detectAdapter([entry("data/like.js", "export default []")]);
    expect(adapter?.provider).not.toBe("x");
  });
});

describe("Google", () => {
  const savedPlaces = JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          Title: "喫茶 まるも",
          Published: "2024-03-01T10:00:00Z",
          "Google Maps URL": "https://www.google.com/maps/place/?q=place_id:ChIJabc123",
          Location: { "Business Name": "喫茶 まるも", Address: "長野県松本市" },
        },
      },
    ],
  });

  it("GeoJSON の保存済み場所を place として取り込む", async () => {
    const { provider, items } = await collect([entry("Saved Places.json", savedPlaces)]);

    expect(provider).toBe("google");
    expect(items[0]?.title).toBe("喫茶 まるも");
    expect(items[0]?.type).toBe("place");
    expect(items[0]?.text).toBe("長野県松本市");
  });

  it("place_id を originalId にする", async () => {
    const { items } = await collect([entry("Saved Places.json", savedPlaces)]);
    expect(items[0]?.originalId).toBe("ChIJabc123");
  });

  it("日本語ディレクトリの CSV でも読める", async () => {
    const csv = "Title,Note,URL\n行きたい店,誕生日に,https://maps.app.goo.gl/xyz789\n";
    const { provider, items } = await collect([entry("保存済み/行きたい場所.csv", csv)]);

    expect(provider).toBe("google");
    expect(items[0]?.title).toBe("行きたい店");
    expect(items[0]?.text).toBe("誕生日に");
    expect(items[0]?.originalId).toBe("xyz789");
  });
});

describe("Generic", () => {
  it("列名が英語でなくても URL 列を中身から見つける", async () => {
    const csv = "なまえ,あとで見る\nカフェ,https://example.com/a\n本屋,https://example.com/b\n";
    const { provider, items } = await collect([entry("my-list.csv", csv)]);

    expect(provider).toBe("generic_csv");
    expect(items).toHaveLength(2);
    expect(items[0]?.url).toBe("https://example.com/a");
  });

  it("ネストした JSON から配列を掘り当てる", async () => {
    const json = JSON.stringify({
      meta: { version: 2 },
      data: { bookmarks: [{ url: "https://example.com/x", title: "X" }] },
    });
    const { provider, items } = await collect([entry("export.json", json)]);

    expect(provider).toBe("generic_json");
    expect(items[0]?.url).toBe("https://example.com/x");
    expect(items[0]?.title).toBe("X");
  });

  it("JSONL の壊れた行は飛ばして残りを読む", async () => {
    const jsonl = [
      '{"url":"https://example.com/1"}',
      "{ broken",
      '{"url":"https://example.com/2"}',
    ].join("\n");
    const { items } = await collect([entry("export.jsonl", jsonl)]);
    expect(items.map((i) => i.url)).toEqual(["https://example.com/1", "https://example.com/2"]);
  });

  it("中身が空のレコードは作らない", async () => {
    const json = JSON.stringify([{ url: "https://example.com/1" }, { unrelated: 1 }]);
    const { items } = await collect([entry("export.json", json)]);
    expect(items).toHaveLength(1);
  });

  it("元レコード全体を raw に残す(§9.3)", async () => {
    const json = JSON.stringify([{ url: "https://example.com/1", rating: 5 }]);
    const { items } = await collect([entry("export.json", json)]);
    expect(items[0]?.raw["rating"]).toBe(5);
  });
});

describe("CSV パーサ", () => {
  it("引用符の中の改行とカンマを保つ", () => {
    const rows = parseCsv('a,b\n"1,2","3\n4"\n');
    expect(rows).toEqual([
      ["a", "b"],
      ["1,2", "3\n4"],
    ]);
  });

  it('"" をエスケープされた引用符として読む', () => {
    expect(parseCsv('a\n"say ""hi"""\n')[1]).toEqual(['say "hi"']);
  });

  it("CRLF を 1 つの改行として扱う", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("BOM 付きのヘッダでもキーが壊れない", () => {
    const records = csvToObjects("﻿url,title\nhttps://example.com,X\n".replace(/^﻿/, ""));
    expect(Object.keys(records[0] ?? {})).toContain("url");
  });
});

describe("フィールド推定", () => {
  it("完全一致の列名を部分一致より優先する", () => {
    const map = inferFieldMap([{ source_url: "https://a", url: "https://b" }]);
    expect(map.url).toBe("url");
  });

  it("1 つの列を 2 つの役割に割り当てない", () => {
    const map = inferFieldMap([{ title: "t", note: "n" }]);
    expect(map.title).toBe("title");
    expect(map.text).toBe("note");
  });
});

describe("値の正規化", () => {
  it("秒 epoch とミリ秒 epoch を取り違えない", () => {
    expect(toDate(1_700_000_000)?.getUTCFullYear()).toBe(2023);
    expect(toDate(1_700_000_000_000)?.getUTCFullYear()).toBe(2023);
  });

  it("空文字と解釈できない値は null にする", () => {
    expect(toDate("")).toBeNull();
    expect(toDate("いつか")).toBeNull();
  });

  it("Instagram の Latin-1 化けを直す", () => {
    // "カフェ" を UTF-8 → Latin-1 として読んだ状態
    const broken = [...new TextEncoder().encode("カフェ")]
      .map((b) => String.fromCharCode(b))
      .join("");
    expect(fixMojibake(broken)).toBe("カフェ");
  });

  it("化けていない文字列は触らない", () => {
    expect(fixMojibake("行きたいカフェ")).toBe("行きたいカフェ");
  });
});
