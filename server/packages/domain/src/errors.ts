/**
 * エラー封筒(設計書 §15)。
 *
 * API が返すエラーはすべてこの形。code は安定した文字列で、
 * iOS 側は code → 日本語文言の辞書を持つ(message はデバッグ用で表示に使わない)。
 */

export const ERROR_CODES = {
  // 4xx
  invalid_request: 400,
  unauthorized: 401,
  forbidden: 403,
  item_not_found: 404,
  collection_not_found: 404,
  import_job_not_found: 404,
  scope_not_found: 404,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  // 5xx
  internal_error: 500,
  upstream_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** 再試行しても意味があるエラーだけを true にする */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "rate_limited",
  "internal_error",
  "upstream_unavailable",
]);

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    retryable: boolean;
    details?: unknown;
  };
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CODES[code];
    this.retryable = RETRYABLE.has(code);
    this.details = details;
  }

  toEnvelope(): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }

  static notFound(what: Extract<ErrorCode, `${string}_not_found`>, id: string): AppError {
    return new AppError(what, `${what.replace(/_not_found$/, "")} not found: ${id}`);
  }
}

/** 想定外の例外も必ず封筒に包む。内部メッセージは外に出さない */
export function toErrorEnvelope(error: unknown): { status: number; body: ErrorEnvelope } {
  if (error instanceof AppError) {
    return { status: error.status, body: error.toEnvelope() };
  }
  return {
    status: 500,
    body: {
      error: {
        code: "internal_error",
        message: "Internal server error",
        retryable: true,
      },
    },
  };
}
