import type { Context } from "hono";
import { z } from "zod";
import { AppError } from "@soonish/domain";

/** zod の失敗をエラー封筒(設計書 §15)に載せ替える */
function toAppError(error: z.ZodError): AppError {
  return new AppError("invalid_request", "リクエストの内容が不正です", {
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

export async function parseJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError("invalid_request", "JSON として解釈できませんでした");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw toAppError(parsed.error);
  return parsed.data;
}

export function parseQuery<T extends z.ZodTypeAny>(c: Context, schema: T): z.infer<T> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw toAppError(parsed.error);
  return parsed.data;
}

export function parseUuidParam(c: Context, name: string): string {
  const value = c.req.param(name);
  const parsed = z.string().uuid().safeParse(value);
  if (!parsed.success) {
    throw new AppError("invalid_request", `${name} は UUID である必要があります`);
  }
  return parsed.data;
}
