import { describe, expect, it } from "vitest";
import { googleMapsPlaceName, googleMapsUrlInBody, isGenericTitle, recoverTitle } from "./site-title.js";

describe("提供元共通の題名の判定", () => {
  it("Google マップの共通題名を「使えない」と見なす", () => {
    expect(isGenericTitle("Google Maps")).toBe(true);
    expect(isGenericTitle("Google マップ")).toBe(true);
    expect(isGenericTitle(null)).toBe(true);
  });

  it("普通の題名は残す", () => {
    expect(isGenericTitle("東京タワー - Wikipedia")).toBe(false);
  });
});

describe("Google マップの URL から地点名を取る", () => {
  it("/maps/place/<名前> から取る", () => {
    expect(
      googleMapsPlaceName("https://www.google.com/maps/place/東京タワー/@35.65,139.74,17z"),
    ).toBe("東京タワー");
  });

  it("URL エンコードされていても戻す", () => {
    expect(
      googleMapsPlaceName(
        "https://www.google.com/maps/place/%E5%96%AB%E8%8C%B6%E3%81%BE%E3%82%8B%E3%82%82/@36.2,137.9",
      ),
    ).toBe("喫茶まるも");
  });

  it("?q= の検索リンクからも取る", () => {
    expect(googleMapsPlaceName("https://maps.google.com/?q=喫茶まるも")).toBe("喫茶まるも");
  });

  it("座標や place_id は地点名として扱わない", () => {
    // ここを弾かないと「35.6,139.7」が題名になる
    expect(googleMapsPlaceName("https://www.google.com/maps/place/@35.65,139.74,17z")).toBeNull();
    expect(
      googleMapsPlaceName("https://www.google.com/maps/place/?q=place_id:ChIJabc"),
    ).toBeNull();
  });

  it("Google マップ以外の URL には触らない", () => {
    expect(googleMapsPlaceName("https://example.com/maps/place/x")).toBeNull();
  });
});

describe("短縮リンクの中継ページ", () => {
  it("本文に埋まっている行き先を拾う", () => {
    const body = `<html><script>window.location="https://www.google.com/maps/place/東京タワー/@35.6,139.7"</script></html>`;
    expect(googleMapsUrlInBody(body)).toContain("/maps/place/");
    expect(recoverTitle("https://maps.app.goo.gl/abc", body)).toBe("東京タワー");
  });

  it("行き先が無ければ null(無理に埋めない)", () => {
    expect(recoverTitle("https://maps.app.goo.gl/abc", "<html>Dynamic Link Not Found</html>")).toBeNull();
  });
});

describe("住所を落として店名だけにする", () => {
  it("共有リンクの「郵便番号 + 住所 + 店名」から店名を取る", () => {
    // 実際の共有 URL がこの形だった
    const url =
      "https://www.google.com/maps?q=" +
      encodeURIComponent("〒171-0051 東京都豊島区長崎２丁目１−９ 東鮨");
    expect(googleMapsPlaceName(url)).toBe("東鮨");
  });

  it("住所が無ければそのまま", () => {
    expect(googleMapsPlaceName("https://maps.google.com/?q=喫茶まるも")).toBe("喫茶まるも");
  });

  it("判断がつかないものを消しすぎない", () => {
    const url = "https://maps.google.com/?q=" + encodeURIComponent("東京タワー");
    expect(googleMapsPlaceName(url)).toBe("東京タワー");
  });
})
