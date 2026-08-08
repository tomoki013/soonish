import { describe, expect, it } from "vitest";
import { AppError, toErrorEnvelope } from "./errors.js";

describe("AppError", () => {
  it("code から HTTP ステータスを決める", () => {
    expect(new AppError("item_not_found", "x").status).toBe(404);
    expect(new AppError("rate_limited", "x").status).toBe(429);
    expect(new AppError("invalid_request", "x").status).toBe(400);
  });

  it("再試行可能なエラーだけ retryable=true", () => {
    expect(new AppError("rate_limited", "x").retryable).toBe(true);
    expect(new AppError("internal_error", "x").retryable).toBe(true);
    expect(new AppError("item_not_found", "x").retryable).toBe(false);
    expect(new AppError("invalid_request", "x").retryable).toBe(false);
  });

  it("封筒の形が設計書 §15 どおり", () => {
    const envelope = new AppError("item_not_found", "no such item").toEnvelope();
    expect(envelope).toEqual({
      error: { code: "item_not_found", message: "no such item", retryable: false },
    });
  });

  it("details は指定したときだけ含める", () => {
    const withDetails = new AppError("invalid_request", "bad", { field: "url" }).toEnvelope();
    expect(withDetails.error.details).toEqual({ field: "url" });
    expect(new AppError("invalid_request", "bad").toEnvelope().error).not.toHaveProperty("details");
  });

  it("notFound ヘルパが id を含むメッセージを作る", () => {
    const error = AppError.notFound("item_not_found", "abc");
    expect(error.status).toBe(404);
    expect(error.message).toBe("item not found: abc");
  });
});

describe("toErrorEnvelope", () => {
  it("AppError はそのまま封筒にする", () => {
    const { status, body } = toErrorEnvelope(new AppError("forbidden", "nope"));
    expect(status).toBe(403);
    expect(body.error.code).toBe("forbidden");
  });

  it("想定外の例外は内部メッセージを漏らさない", () => {
    const { status, body } = toErrorEnvelope(new Error("DB password is hunter2"));
    expect(status).toBe(500);
    expect(body.error.code).toBe("internal_error");
    expect(JSON.stringify(body)).not.toContain("hunter2");
  });
});
