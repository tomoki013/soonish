/**
 * MCP ツールの定義と実装(設計書 §10.2)。
 *
 * 削除・一括変更は提供しない(Brief §13)。
 * description には「いつ呼ぶべきか」を書く — 最近のモデルは説明に書かれた
 * 発動条件をよく守るため、機能説明だけより呼ばれ方が安定する。
 */
import { z } from "zod";
import type { Database } from "@soonish/db";
import {
  AppError,
  CollectionRepo,
  DiscoveryService,
  ItemService,
  ScopeService,
  SearchService,
  intentSchema,
  itemStatusSchema,
  outcomeSchema,
  type QueryEmbedder,
  type SavedItemDto,
} from "@soonish/domain";

export interface ToolContext {
  db: Database;
  userId: string;
  itemService: ItemService;
  scopeService: ScopeService;
  queryEmbedder: QueryEmbedder | null;
  /** 接続ごとの書き込み方針(設計書 §12) */
  writeMode: "confirm" | "auto" | "deny";
  /** どの AI サービスからの呼び出しか。監査に残す */
  service: string;
  /** confirm のときに承認待ちへ積む */
  queueWrite: (operation: string, payload: Record<string, unknown>, itemId?: string) => Promise<void>;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  scope: "read" | "write";
  /**
   * 破壊的な操作か。既定は false。
   *
   * Soonish の write ツールは追記か状態変更で、消すものは無い
   * (delete は MCP に公開していない。設計書 §14)。
   * ここを正しく申告することがコネクタ審査の要件になっている。
   */
  destructive?: boolean;
  /** ChatGPT 互換のためのエイリアスは一覧の後ろに置く */
  alias?: boolean;
  handler: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

// ============================================================
// 共通の整形
// ============================================================

/**
 * 検索結果は軽量表現で返す。詳細は get_item で個別に取らせる。
 * 全件の本文を LLM に送らないための基本方針(Brief §10)。
 */
function toSearchResult(item: SavedItemDto): Record<string, unknown> {
  return {
    id: item.id,
    title: item.displayTitle ?? item.userContext.titleOverride ?? "(無題)",
    url: item.canonicalUrl,
    type: item.type,
    status: item.status,
    source: item.sourceService,
    // ユーザーが自分で書いたメモだけは、判断材料として一覧にも出す
    user_note: item.userContext.note,
    saved_at: item.createdAt,
  };
}

// ============================================================
// Read ツール
// ============================================================

const searchArgs = z.object({
  query: z.string().min(1).max(500),
  scope_token: z.string().max(128).optional(),
  type: z.string().max(32).optional(),
  status: itemStatusSchema.optional(),
  intent: intentSchema.optional(),
  limit: z.number().int().min(1).max(30).default(10),
});

async function runSearch(ctx: ToolContext, raw: Record<string, unknown>) {
  const args = searchArgs.parse(raw);
  const itemIds = args.scope_token
    ? await ctx.scopeService.resolveItemIds(ctx.userId, args.scope_token)
    : undefined;

  const hits = await new SearchService(ctx.db, ctx.userId, ctx.queryEmbedder).search({
    text: args.query,
    limit: args.limit,
    ...(itemIds ? { itemIds } : {}),
    filters: {
      ...(args.status ? { status: args.status } : {}),
      ...(args.intent ? { intent: args.intent } : {}),
    },
  });

  return { results: hits.map((hit) => toSearchResult(hit.item)) };
}

export const READ_TOOLS: ToolDefinition[] = [
  {
    name: "search_items",
    title: "保存物を検索",
    scope: "read",
    description:
      "ユーザーが Soonish に保存したもの(店・記事・商品・アイデアなど)を自然文で検索する。" +
      "ユーザーが「前に保存した」「ブックマークした」「気になってたやつ」など、" +
      "過去に自分が残した情報に言及したら、答える前に必ずこれを呼ぶこと。" +
      "結果は概要のみなので、内容を詳しく見たいときは get_item を続けて呼ぶ。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "自然文の検索クエリ。日本語でよい" },
        scope_token: {
          type: "string",
          description: "特定のコレクションや検索結果に絞るときのトークン。無ければ全体を探す",
        },
        status: { type: "string", enum: ["saved", "planned", "done"] },
        intent: { type: "string", description: "want_to_go / read_later など" },
        limit: { type: "number", description: "既定 10、最大 30" },
      },
      required: ["query"],
    },
    handler: runSearch,
  },
  {
    name: "get_item",
    title: "保存物の詳細",
    scope: "read",
    description:
      "保存物 1 件の詳細を取得する。search_items で見つけた id を渡す。" +
      "user_context はユーザー自身が書いた内容、ai_inferred は Soonish が推定した内容で、" +
      "**推定値をユーザーの発言として扱ってはいけない**。",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string", description: "search_items が返した id" } },
      required: ["item_id"],
    },
    handler: async (ctx, raw) => {
      const { item_id } = z.object({ item_id: z.string().uuid() }).parse(raw);
      return ctx.itemService.get(ctx.userId, item_id);
    },
  },
  {
    name: "list_collections",
    title: "コレクション一覧",
    scope: "read",
    description:
      "ユーザーが作ったコレクション(テーマ別のまとまり)の一覧。" +
      "「旅行の計画」「カフェ」のようなまとまりで探したいときに、まずこれで名前と id を確認する。",
    inputSchema: { type: "object", properties: {} },
    handler: async (ctx) => ({
      collections: await new CollectionRepo(ctx.db, ctx.userId).listWithCounts(),
    }),
  },
  {
    name: "search_in_collection",
    title: "コレクション内を検索",
    scope: "read",
    description:
      "特定のコレクションの中だけを検索する。list_collections で得た collection_id を渡す。",
    inputSchema: {
      type: "object",
      properties: {
        collection_id: { type: "string" },
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["collection_id", "query"],
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({
          collection_id: z.string().uuid(),
          query: z.string().min(1).max(500),
          limit: z.number().int().min(1).max(30).default(10),
        })
        .parse(raw);

      const hits = await new SearchService(ctx.db, ctx.userId, ctx.queryEmbedder).search({
        text: args.query,
        limit: args.limit,
        filters: { collectionId: args.collection_id },
      });
      return { results: hits.map((hit) => toSearchResult(hit.item)) };
    },
  },
  {
    name: "find_related_items",
    title: "関連する保存物",
    scope: "read",
    description:
      "ある保存物と近いものを探す。「これに似たお店」「同じ系統の記事」を聞かれたときに使う。",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string" }, limit: { type: "number" } },
      required: ["item_id"],
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({ item_id: z.string().uuid(), limit: z.number().int().min(1).max(10).default(5) })
        .parse(raw);
      const items = await new DiscoveryService(ctx.db, ctx.userId).related(args.item_id, args.limit);
      return { results: items.map(toSearchResult) };
    },
  },
];

/**
 * ChatGPT のコネクタは `search` / `fetch` という名前のツールを要求する。
 * **このエイリアスを削除しないこと**(設計書 §10.0 / §20.5)。
 */
export const CHATGPT_ALIAS_TOOLS: ToolDefinition[] = [
  {
    name: "search",
    title: "検索",
    scope: "read",
    alias: true,
    description: "Soonish に保存されたものを検索する(search_items と同じ)。",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    handler: async (ctx, raw) => {
      const { results } = (await runSearch(ctx, raw)) as {
        results: Record<string, unknown>[];
      };
      // ChatGPT の deep research が期待する形(id / title / url)
      return {
        results: results.map((r) => ({
          id: r["id"],
          title: r["title"],
          url: r["url"] ?? `https://soonish.app/items/${String(r["id"])}`,
        })),
      };
    },
  },
  {
    name: "fetch",
    title: "取得",
    scope: "read",
    alias: true,
    description: "search が返した id の中身を取得する(get_item と同じ)。",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    handler: async (ctx, raw) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(raw);
      const detail = await ctx.itemService.get(ctx.userId, id);
      return {
        id: detail.id,
        title: detail.displayTitle ?? "(無題)",
        text: [detail.userContext.note, detail.aiInferred?.summary]
          .filter(Boolean)
          .join("\n\n"),
        url: detail.canonicalUrl ?? detail.originalUrl,
        metadata: { type: detail.type, status: detail.status },
      };
    },
  },
];

// ============================================================
// Write ツール(設計書 §12)
// ============================================================

/** 承認待ちに積んだときに AI へ返す文面。確定的に返して会話を止めない */
const QUEUED_MESSAGE =
  "リクエストを受け付けました。Soonish アプリで承認されると反映されます。" +
  "ユーザーには「承認待ちにした」と伝えてください。";

/** write_mode に応じて、即時実行するか承認待ちへ積むかを決める */
async function applyWrite(
  ctx: ToolContext,
  operation: string,
  payload: Record<string, unknown>,
  itemId: string | undefined,
  execute: () => Promise<unknown>,
): Promise<unknown> {
  if (ctx.writeMode === "deny") {
    throw new AppError("forbidden", "この接続では Soonish への書き込みが許可されていません");
  }
  if (ctx.writeMode === "confirm") {
    await ctx.queueWrite(operation, payload, itemId);
    return { status: "pending_approval", message: QUEUED_MESSAGE };
  }
  return { status: "applied", result: await execute() };
}

export const WRITE_TOOLS: ToolDefinition[] = [
  {
    name: "save_item",
    title: "Soonish に保存",
    scope: "write",
    description:
      "新しいものを Soonish に保存する。ユーザーが「これ Soonish に入れといて」" +
      "「あとで見たいから保存して」と言ったときに使う。URL かテキストのどちらかは必要。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        text: { type: "string" },
        title: { type: "string" },
        note: { type: "string", description: "ユーザーが言った保存理由をそのまま入れる" },
        intent: { type: "string" },
      },
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({
          url: z.string().max(4096).optional(),
          text: z.string().max(50_000).optional(),
          title: z.string().max(1024).optional(),
          note: z.string().max(10_000).optional(),
          intent: intentSchema.optional(),
        })
        .refine((v) => Boolean(v.url ?? v.text ?? v.title), {
          message: "url / text / title のいずれかが必要です",
        })
        .parse(raw);

      return applyWrite(ctx, "save_item", args, undefined, () =>
        ctx.itemService.save(
          ctx.userId,
          {
            id: crypto.randomUUID(),
            ...args,
            source: { method: "ai", service: ctx.service },
          },
          `ai:${ctx.service}`,
        ),
      );
    },
  },
  {
    name: "add_note",
    title: "メモを追加",
    scope: "write",
    description: "保存物にユーザーのメモを足す。ユーザーが言ったことをそのまま記録する用途。",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string" }, note: { type: "string" } },
      required: ["item_id", "note"],
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({ item_id: z.string().uuid(), note: z.string().min(1).max(10_000) })
        .parse(raw);
      return applyWrite(ctx, "add_note", args, args.item_id, () =>
        ctx.itemService.patch(
          ctx.userId,
          args.item_id,
          { note: args.note },
          `ai:${ctx.service}`,
        ),
      );
    },
  },
  {
    name: "set_status",
    title: "予定・完了にする",
    scope: "write",
    description:
      "保存物を「予定」または「完了」にする。" +
      "「じゃあ土曜ここ行く」→ planned、「昨日行ってきた」→ done のように使う。",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        status: { type: "string", enum: ["planned", "done"] },
        planned_at: { type: "string", description: "ISO 8601。分かるときだけ" },
      },
      required: ["item_id", "status"],
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({
          item_id: z.string().uuid(),
          status: z.enum(["planned", "done"]),
          planned_at: z.string().datetime().optional(),
        })
        .parse(raw);
      return applyWrite(ctx, "set_status", args, args.item_id, () =>
        ctx.itemService.patch(
          ctx.userId,
          args.item_id,
          {
            status: args.status,
            ...(args.planned_at ? { plannedAt: args.planned_at } : {}),
          },
          `ai:${ctx.service}`,
        ),
      );
    },
  },
  {
    name: "save_outcome",
    title: "感想を記録",
    scope: "write",
    description: "完了したものに簡単な感想を残す。loved / good / ok / not_for_me のいずれか。",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string" }, outcome: { type: "string" } },
      required: ["item_id", "outcome"],
    },
    handler: async (ctx, raw) => {
      const args = z.object({ item_id: z.string().uuid(), outcome: outcomeSchema }).parse(raw);
      return applyWrite(ctx, "save_outcome", args, args.item_id, () =>
        ctx.itemService.patch(
          ctx.userId,
          args.item_id,
          { outcome: args.outcome },
          `ai:${ctx.service}`,
        ),
      );
    },
  },
  {
    name: "add_to_collection",
    title: "コレクションに追加",
    scope: "write",
    description:
      "保存物をコレクションに入れる。collection_id か collection_name のどちらかを指定する。",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        collection_id: { type: "string" },
        collection_name: { type: "string" },
      },
      required: ["item_id"],
    },
    handler: async (ctx, raw) => {
      const args = z
        .object({
          item_id: z.string().uuid(),
          collection_id: z.string().uuid().optional(),
          collection_name: z.string().max(120).optional(),
        })
        .refine((v) => Boolean(v.collection_id ?? v.collection_name), {
          message: "collection_id か collection_name が必要です",
        })
        .parse(raw);

      return applyWrite(ctx, "add_to_collection", args, args.item_id, async () => {
        const repo = new CollectionRepo(ctx.db, ctx.userId);
        let collectionId = args.collection_id;
        if (!collectionId && args.collection_name) {
          const existing = await repo.findByName(args.collection_name);
          const created =
            existing ?? (await repo.create({ id: crypto.randomUUID(), name: args.collection_name }));
          collectionId = created.id;
        }
        if (!collectionId) throw new AppError("invalid_request", "コレクションを特定できません");
        await repo.addItem(collectionId, args.item_id, "ai");
        return { collectionId };
      });
    },
  },
];

/** 一覧は決定的な順序で返す(2026-07-28 のキャッシュ効率のため) */
export function allTools(): ToolDefinition[] {
  return [...READ_TOOLS, ...WRITE_TOOLS, ...CHATGPT_ALIAS_TOOLS];
}

export function findTool(name: string): ToolDefinition | undefined {
  return allTools().find((tool) => tool.name === name);
}
