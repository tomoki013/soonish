/**
 * Derived Context の生成(設計書 §5)。
 *
 * 絶対に守ること: **プロンプトに User Context(note / intent / outcome)を入れない。**
 * ユーザーの言葉を見せると推定がそれに引きずられ、「AI が推定した」と
 * 「ユーザーがそう言った」の境界が曖昧になる。入力は Source Context だけ。
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { ITEM_TYPES, type ItemType } from "@soonish/domain";

/** enrich パイプラインの版。derived_contexts.generated_by に埋めて世代管理する */
export const ENRICH_PIPELINE_VERSION = "enrich-v1";

export interface EnrichInput {
  /** 取得元の生データのみ */
  title: string | null;
  description: string | null;
  excerpt: string | null;
  url: string | null;
  siteName: string | null;
}

export const enrichResultSchema = z.object({
  /** 保存時の暫定推定を訂正する */
  type: z.enum(ITEM_TYPES),
  category: z.string().max(64),
  topics: z.array(z.string().max(64)).max(8),
  entities: z.array(z.string().max(128)).max(12),
  place: z
    .object({ name: z.string().max(200).nullable(), area: z.string().max(120).nullable() })
    .nullable(),
  brand: z.string().max(120).nullable(),
  summary: z.string().max(600),
  keywords: z.array(z.string().max(48)).max(12),
});
export type EnrichResult = z.infer<typeof enrichResultSchema>;

export interface EnrichmentProvider {
  readonly modelId: string;
  enrich(input: EnrichInput): Promise<EnrichResult>;
}

/** derived_contexts に書くときの generated_by */
export function generatedBy(provider: EnrichmentProvider): string {
  return `${provider.modelId}/${ENRICH_PIPELINE_VERSION}`;
}

const JSON_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", enum: [...ITEM_TYPES] },
    category: { type: "string", description: "cafe / restaurant / news / gadget など短い分類" },
    topics: { type: "array", items: { type: "string" } },
    entities: { type: "array", items: { type: "string" }, description: "固有名詞" },
    place: {
      type: ["object", "null"],
      properties: {
        name: { type: ["string", "null"] },
        area: { type: ["string", "null"], description: "市区町村や地域名" },
      },
      required: ["name", "area"],
      additionalProperties: false,
    },
    brand: { type: ["string", "null"] },
    summary: { type: "string", description: "日本語で 1〜2 文" },
    keywords: { type: "array", items: { type: "string" } },
  },
  required: ["type", "category", "topics", "entities", "place", "brand", "summary", "keywords"],
  additionalProperties: false,
} as const;

const SYSTEM_PROMPT = `あなたは保存されたコンテンツを分類する裏方の処理です。

与えられるのは、ユーザーが保存したページから機械的に取得した情報だけです。
ユーザー自身のメモや意図は含まれていません。推測でユーザーの気持ちを補わないでください。

出力の指針:
- summary は日本語で 1〜2 文。何であるかが分かれば十分です。
- 場所を扱うページ(店・施設・観光地)なら place を埋めます。それ以外は null。
- 分からない項目は無理に埋めず、null か空配列にします。誤った断定はしないでください。
- keywords は検索で引くための語。表記ゆれを含めて構いません。`;

export class ClaudeEnrichmentProvider implements EnrichmentProvider {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    readonly modelId: string = "claude-opus-5",
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async enrich(input: EnrichInput): Promise<EnrichResult> {
    const response = await this.client.messages.create({
      model: this.modelId,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      output_config: { format: { type: "json_schema", schema: JSON_SCHEMA } },
      messages: [{ role: "user", content: renderInput(input) }],
    });

    if (response.stop_reason === "refusal") {
      throw new Error("enrichment was refused by safety classifiers");
    }

    const text = response.content.find((block) => block.type === "text");
    if (!text || text.type !== "text") {
      throw new Error("enrichment response contained no text block");
    }

    return enrichResultSchema.parse(JSON.parse(text.text));
  }
}

function renderInput(input: EnrichInput): string {
  const lines = [
    input.url ? `URL: ${input.url}` : null,
    input.siteName ? `サイト: ${input.siteName}` : null,
    input.title ? `タイトル: ${input.title}` : null,
    input.description ? `説明: ${input.description}` : null,
    input.excerpt ? `本文抜粋:\n${input.excerpt.slice(0, 3000)}` : null,
  ].filter((line): line is string => line !== null);

  return lines.length > 0 ? lines.join("\n") : "(情報なし)";
}

/**
 * API キーが無い環境(ローカル開発・CI)用。
 * 何も推定しないが、パイプラインの形は本物と同じに保つ。
 */
export class StubEnrichmentProvider implements EnrichmentProvider {
  readonly modelId = "stub";

  async enrich(input: EnrichInput): Promise<EnrichResult> {
    const title = input.title ?? "";
    return {
      type: guessType(input),
      category: "unknown",
      topics: [],
      entities: [],
      place: null,
      brand: null,
      summary: title.slice(0, 200),
      keywords: title
        .split(/[\s、。,.・]+/)
        .filter((word) => word.length > 1)
        .slice(0, 8),
    };
  }
}

function guessType(input: EnrichInput): ItemType {
  if (!input.url) return "text";
  if (/youtube\.com|youtu\.be|tiktok\.com/.test(input.url)) return "video";
  if (/instagram\.com|x\.com|reddit\.com/.test(input.url)) return "post";
  if (/\/maps|maps\.google/.test(input.url)) return "place";
  return "url";
}
