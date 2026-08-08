/**
 * MCP のディスパッチャ(設計書 §10.1)。
 *
 * トランスポート(HTTP)から切り離してあるので、
 * リクエスト 1 本 → レスポンス 1 本の純粋な関数として単体テストできる。
 * サーバー状態を持たないのはここが要で、どの仕様世代でも同じ実装が動く。
 */
import {
  JSON_RPC_ERRORS,
  LATEST_PROTOCOL_VERSION,
  SERVER_INFO,
  SUPPORTED_PROTOCOL_VERSIONS,
  jsonRpcError,
  negotiate,
  shapeResult,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type NegotiatedContext,
} from "./protocol.js";
import { allTools, findTool, type ToolContext } from "./tools.js";

export interface HandleOptions {
  /** MCP-Protocol-Version ヘッダ(旧世代のヒント) */
  headerVersion?: string | null;
  /** 認可されたスコープ。write ツールの可否を決める */
  scopes: string[];
}

/** 通知(id 無し)には応答しない。null を返したら本文を返さないという意味 */
export async function handleMcpRequest(
  request: JsonRpcRequest,
  ctx: ToolContext,
  options: HandleOptions,
): Promise<JsonRpcResponse | null> {
  const negotiated = negotiate(request, options.headerVersion ?? null);
  const id = request.id ?? null;
  const isNotification = request.id === undefined || request.id === null;

  try {
    switch (request.method) {
      // ---- 2026-07-28: 能力の告知。ステートレスなのでいつ呼ばれてもよい ----
      case "server/discover":
        return ok(id, {
          protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
          serverInfo: SERVER_INFO,
          capabilities: { tools: { listChanged: false } },
        });

      // ---- 旧世代のハンドシェイク。応答は返すが状態は持たない ----
      case "initialize":
        return ok(id, {
          protocolVersion: negotiated.version,
          serverInfo: SERVER_INFO,
          capabilities: { tools: { listChanged: false } },
          instructions:
            "Soonish はユーザーが保存したもの(店・記事・商品・アイデア)の個人的な保管庫です。" +
            "ユーザーが過去に保存した情報に触れたら search_items で探してください。",
        });

      case "notifications/initialized":
      case "notifications/cancelled":
        return null; // 状態が無いので受け流す

      case "ping":
        return ok(id, {});

      case "tools/list":
        return okShaped(
          id,
          negotiated,
          { tools: listTools(options.scopes) },
          { cacheable: true },
        );

      case "tools/call":
        return await callTool(id, negotiated, request, ctx, options);

      // 提供しない機能は、あることを匂わせず素直に未実装で返す
      case "resources/list":
      case "prompts/list":
        return okShaped(
          id,
          negotiated,
          request.method === "resources/list" ? { resources: [] } : { prompts: [] },
          { cacheable: true },
        );

      default:
        if (isNotification) return null;
        return jsonRpcError(id, JSON_RPC_ERRORS.methodNotFound, `unknown method: ${request.method}`);
    }
  } catch (error) {
    return jsonRpcError(
      id,
      JSON_RPC_ERRORS.internalError,
      error instanceof Error ? error.message : "internal error",
    );
  }
}

function ok(id: string | number | null, result: Record<string, unknown>): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function okShaped(
  id: string | number | null,
  ctx: NegotiatedContext,
  result: Record<string, unknown>,
  options: { cacheable?: boolean } = {},
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result: shapeResult(ctx, result, options) };
}

/**
 * 認可スコープに応じてツールを絞る。
 * read しか許可されていない接続に write ツールを見せない
 * (見せてから断るより、最初から無い方が AI の挙動が安定する)。
 */
function listTools(scopes: string[]): Record<string, unknown>[] {
  const canWrite = scopes.includes("soonish:write");
  return allTools()
    .filter((tool) => tool.scope === "read" || canWrite)
    .map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      /**
       * ツールの性質の申告(MCP のツール注釈)。
       *
       * **これが無いとコネクタディレクトリの審査で落ちる。**
       * クライアント側も、読み取り専用かどうかで確認ダイアログの出し方を変える。
       * あくまでヒントであって権限ではない — 実際の制限は scope で行う。
       */
      annotations: {
        title: tool.title,
        readOnlyHint: tool.scope === "read",
        destructiveHint: tool.destructive ?? false,
        // 同じ引数で 2 回呼んでも増えない(保存はクライアント生成 id で冪等)
        idempotentHint: tool.scope === "read" || tool.name === "save_item",
        openWorldHint: false,
      },
    }));
}

async function callTool(
  id: string | number | null,
  negotiated: NegotiatedContext,
  request: JsonRpcRequest,
  ctx: ToolContext,
  options: HandleOptions,
): Promise<JsonRpcResponse> {
  const name = request.params?.["name"];
  if (typeof name !== "string") {
    return jsonRpcError(id, JSON_RPC_ERRORS.invalidParams, "tools/call には name が必要です");
  }

  const tool = findTool(name);
  if (!tool) {
    return jsonRpcError(id, JSON_RPC_ERRORS.invalidParams, `unknown tool: ${name}`);
  }
  if (tool.scope === "write" && !options.scopes.includes("soonish:write")) {
    return okShaped(id, negotiated, {
      isError: true,
      content: [{ type: "text", text: "この接続には書き込み権限がありません" }],
    });
  }

  const args = (request.params?.["arguments"] ?? {}) as Record<string, unknown>;

  try {
    const result = await tool.handler(ctx, args);
    return okShaped(id, negotiated, {
      // 構造化データと、それを読めないクライアント向けのテキストの両方を返す
      structuredContent: result,
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      isError: false,
    });
  } catch (error) {
    // ツール実行の失敗はプロトコルエラーにしない。
    // AI が自分で回復できるように、次に何をすべきかを文面に含める(設計書 §15)
    const message = error instanceof Error ? error.message : String(error);
    return okShaped(id, negotiated, {
      isError: true,
      content: [{ type: "text", text: recoveryHint(name, message) }],
    });
  }
}

function recoveryHint(toolName: string, message: string): string {
  if (/not found/i.test(message)) {
    return `${message}。search_items で検索し直して、返ってきた id を使ってください。`;
  }
  if (/uuid/i.test(message)) {
    return `${toolName} の引数が不正です(${message})。id は search_items が返した値をそのまま渡してください。`;
  }
  return message;
}
