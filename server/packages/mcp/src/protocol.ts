/**
 * MCP のプロトコル層(設計書 §10.1)。
 *
 * 設計の要:
 *   **コアは常にステートレス。** 2026-07-28 でセッションが廃止されたので、
 *   その形に合わせて実装しておけば最新仕様と自然に一致する。
 *   旧世代クライアント(ChatGPT / Claude の一部)は `initialize` を送ってくるので、
 *   応答は返すが**サーバー側に状態は持たない**(見せかけのセッション)。
 *   継続が必要な情報は scope_token のようなハンドルとしてツール引数で受け渡す。
 */

/** サポートするプロトコル世代。新しい順に並べる */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
] as const;

export type ProtocolVersion = (typeof SUPPORTED_PROTOCOL_VERSIONS)[number];

export const LATEST_PROTOCOL_VERSION: ProtocolVersion = "2026-07-28";

/** 2026-07-28 でステートレス化・resultType 必須化などが入った境界 */
export function isStatelessGeneration(version: ProtocolVersion): boolean {
  return version >= "2026-07-28";
}

// ---- JSON-RPC ----

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcFailure {
  jsonrpc: "2.0";
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

/**
 * エラーコード。
 * -32020〜-32099 は 2026-07-28 で MCP 仕様に予約された範囲。
 */
export const JSON_RPC_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  unsupportedProtocolVersion: -32022,
} as const;

export function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcFailure {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } };
}

// ---- バージョン折衝 ----

const META_PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_INFO = "io.modelcontextprotocol/clientInfo";

export interface NegotiatedContext {
  version: ProtocolVersion;
  /** クライアント名。ログとレート制御の識別に使う */
  clientName: string | null;
  stateless: boolean;
}

/**
 * リクエストから世代を判定する。
 *
 * - 2026-07-28 以降: `_meta` にプロトコル版が入る
 * - 旧世代: `initialize` の params.protocolVersion、以降のリクエストにはヒントが無いので
 *   ヘッダ(MCP-Protocol-Version)にフォールバックし、それも無ければ最古の互換値にする
 */
export function negotiate(
  request: JsonRpcRequest,
  headerVersion: string | null,
): NegotiatedContext {
  const meta = (request.params?.["_meta"] ?? {}) as Record<string, unknown>;
  const fromMeta = asString(meta[META_PROTOCOL_VERSION]);
  const fromInitialize =
    request.method === "initialize" ? asString(request.params?.["protocolVersion"]) : null;
  const raw = fromMeta ?? fromInitialize ?? headerVersion;

  const clientInfo = (meta[META_CLIENT_INFO] ?? request.params?.["clientInfo"] ?? {}) as {
    name?: unknown;
  };

  return {
    version: pickVersion(raw),
    clientName: asString(clientInfo.name),
    stateless: isStatelessGeneration(pickVersion(raw)),
  };
}

/**
 * 未知のバージョンが来たら、こちらが話せる中で最も近いものに寄せる。
 * 仕様上は UnsupportedProtocolVersionError を返す選択肢もあるが、
 * 「接続できない AI がある」ことの方がユーザーにとって重い障害なので、
 * 会話を成立させる方を優先する(設計書 §0: ユーザーにやらせない)。
 */
function pickVersion(raw: string | null): ProtocolVersion {
  if (!raw) return "2025-06-18"; // ヒントが無い旧クライアント向けの安全側
  const known = SUPPORTED_PROTOCOL_VERSIONS.find((v) => v === raw);
  if (known) return known;
  const older = SUPPORTED_PROTOCOL_VERSIONS.find((v) => v < raw);
  return older ?? SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1]!;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

// ---- 結果の整形 ----

export const SERVER_INFO = {
  name: "soonish",
  title: "Soonish",
  version: "1.0.0",
} as const;

/**
 * 世代に応じて result を整える。
 * 2026-07-28 は `resultType` 必須、list 系は `ttlMs` / `cacheScope` 必須。
 * 旧世代にこれらを付けても無視されるだけだが、混乱を避けて付けない。
 */
export function shapeResult(
  ctx: NegotiatedContext,
  result: Record<string, unknown>,
  options: { cacheable?: boolean } = {},
): Record<string, unknown> {
  if (!ctx.stateless) return result;

  return {
    ...result,
    resultType: "complete",
    ...(options.cacheable ? { ttlMs: 3_600_000, cacheScope: "private" } : {}),
    _meta: {
      "io.modelcontextprotocol/serverInfo": SERVER_INFO,
    },
  };
}
