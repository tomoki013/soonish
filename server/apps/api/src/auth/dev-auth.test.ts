import { describe, expect, it } from "vitest";
import { isDevAuthEnabled } from "./dev-auth.js";
import type { Env } from "../env.js";

/** 判定に関係する項目だけを持つ最小の Env */
function env(overrides: Partial<Env> = {}): Env {
  return {
    DATABASE_URL: "postgres://x",
    PORT: 8787,
    API_BASE_URL: "http://localhost:8787",
    JWT_SIGNING_SECRET: "0123456789abcdef",
    APPLE_BUNDLE_ID: "io.tmkch.soonish",
    GIT_REVISION: "dev",
    ...overrides,
  } as Env;
}

describe("開発用サインインのガード", () => {
  it("既定では無効(明示的に有効化しない限り生えない)", () => {
    expect(isDevAuthEnabled(env())).toBe(false);
  });

  it("DEV_AUTH_ENABLED=1 かつ localhost のときだけ有効", () => {
    expect(isDevAuthEnabled(env({ DEV_AUTH_ENABLED: "1" }))).toBe(true);
    expect(
      isDevAuthEnabled(env({ DEV_AUTH_ENABLED: "1", API_BASE_URL: "http://127.0.0.1:8787" })),
    ).toBe(true);
  });

  it("NODE_ENV=production なら、明示的に有効化していても無効", () => {
    expect(isDevAuthEnabled(env({ DEV_AUTH_ENABLED: "1" }), "production")).toBe(false);
  });

  it("localhost 以外を向いていたら無効(誤ってステージングに残しても効かない)", () => {
    for (const url of [
      "https://api.soonish.app",
      "https://staging.soonish.app",
      "http://192.168.1.10:8787",
      "https://localhost.evil.com",
    ]) {
      expect(isDevAuthEnabled(env({ DEV_AUTH_ENABLED: "1", API_BASE_URL: url })), url).toBe(false);
    }
  });

  it("'1' 以外の値では有効にならない(true や yes では開かない)", () => {
    for (const value of ["true", "yes", "on", "0", ""]) {
      expect(isDevAuthEnabled(env({ DEV_AUTH_ENABLED: value })), value).toBe(false);
    }
  });

  it("API_BASE_URL が壊れていたら無効(判定不能なら閉じる側に倒す)", () => {
    expect(isDevAuthEnabled(env({ DEV_AUTH_ENABLED: "1", API_BASE_URL: "not a url" }))).toBe(false);
  });
});
