/**
 * Smart Collection のルール評価(設計書 §7.2)。
 *
 * 「実体化しない(常に動的)」が設計上の決定なので、ここは
 * `smart_rule`(jsonb)を SQL の条件式に翻訳するだけの純粋な変換に徹する。
 * 保存も更新もしない。
 *
 * **セキュリティ上の要:**
 * `smart_rule` は jsonb であり、AI 経由でも書き込まれ得る。
 * field 名をそのまま列名として扱うと SQL インジェクションの口になるため、
 * zod で語彙を列挙に閉じ、列は下の対応表からしか選ばない(文字列連結で作らない)。
 */
import { and, eq, gte, inArray, lte, not, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@soonish/db";
import { intentSchema, itemStatusSchema, itemTypeSchema } from "../types.js";

/** 入れ子の上限。無いと 1 本のルールでプランナを潰せる */
const MAX_DEPTH = 4;

const scalarFieldSchema = z.enum([
  "type",
  "status",
  "intent",
  "source_service",
  "derived.category",
  "derived.place.area",
  "derived.brand",
]);

/** 比較できる値。配列は in のときだけ */
const conditionSchema = z.union([
  z.object({ field: scalarFieldSchema, eq: z.string().max(200) }),
  z.object({ field: scalarFieldSchema, in: z.array(z.string().max(200)).min(1).max(50) }),
  z.object({
    field: z.literal("saved_at"),
    after: z.string().datetime().optional(),
    before: z.string().datetime().optional(),
  }),
]);

export type SmartCondition = z.infer<typeof conditionSchema>;

/**
 * ルール本体。`all` / `any` / `not` を入れ子にできる。
 * zod の再帰型は明示的な型注釈が要る(推論できないため)。
 */
export type SmartRule =
  | SmartCondition
  | { all: SmartRule[] }
  | { any: SmartRule[] }
  | { not: SmartRule };

export const smartRuleSchema: z.ZodType<SmartRule> = z.lazy(() =>
  z.union([
    conditionSchema,
    z.object({ all: z.array(smartRuleSchema).min(1).max(20) }),
    z.object({ any: z.array(smartRuleSchema).min(1).max(20) }),
    z.object({ not: smartRuleSchema }),
  ]),
);

/** 保存前の検証。壊れたルールを DB に入れない */
export function parseSmartRule(value: unknown): SmartRule {
  return smartRuleSchema.parse(value);
}

/**
 * DerivedContext は (item_id, kind) の縦持ちなので、値の比較は exists で書く。
 *
 * JSON パスは定数として直に書く。`sql.raw` で組み立てると、
 * あとから「パスもルールから取れるようにしよう」と手を入れたときに
 * そのまま注入口になる。増やすときはこの switch に足すこと。
 */
function derivedValueMatches(field: string, values: string[]): SQL {
  const [kind, jsonValue] = ((): [string, SQL] => {
    switch (field) {
      case "derived.category":
        return ["category", sql`${schema.derivedContexts.value} #>> '{}'`];
      case "derived.brand":
        return ["brand", sql`${schema.derivedContexts.value} #>> '{}'`];
      case "derived.place.area":
        return ["place", sql`${schema.derivedContexts.value} #>> '{area}'`];
      default:
        throw new Error(`unreachable: unknown derived field ${field}`);
    }
  })();

  // 値は 1 つずつバインドパラメータにする。配列をそのまま渡すと
  // ドライバが Postgres の配列リテラルとして解釈しようとして失敗する
  const list = sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

  return sql`exists (
    select 1 from ${schema.derivedContexts}
    where ${schema.derivedContexts.itemId} = ${schema.savedItems.id}
      and ${schema.derivedContexts.kind} = ${kind}
      and ${jsonValue} in (${list})
  )`;
}

/** 語彙 → 列。ここに無いフィールドは zod で弾かれているので到達しない */
function scalarColumn(field: string) {
  switch (field) {
    case "type":
      return schema.savedItems.type;
    case "status":
      return schema.savedItems.status;
    case "intent":
      return schema.savedItems.intent;
    case "source_service":
      return schema.savedItems.sourceService;
    default:
      return null;
  }
}

/**
 * 値の妥当性も見る。`{"field":"status","eq":"バナナ"}` のような
 * 語彙外の値は「一致しない」ではなく検証で弾く(黙って 0 件になる方が分かりにくい)。
 */
function validateScalarValues(field: string, values: string[]): void {
  const enums: Record<string, z.ZodTypeAny> = {
    type: itemTypeSchema,
    status: itemStatusSchema,
    intent: intentSchema,
  };
  const validator = enums[field];
  if (!validator) return;
  for (const value of values) validator.parse(value);
}

function conditionToSql(condition: SmartCondition): SQL {
  if (condition.field === "saved_at") {
    const parts: (SQL | undefined)[] = [
      condition.after ? gte(schema.savedItems.createdAt, new Date(condition.after)) : undefined,
      condition.before ? lte(schema.savedItems.createdAt, new Date(condition.before)) : undefined,
    ];
    const combined = and(...parts);
    // 範囲が両方省略されていたら「全件」。false ではなく true に倒す
    return combined ?? sql`true`;
  }

  const values = "eq" in condition ? [condition.eq] : condition.in;
  validateScalarValues(condition.field, values);

  const column = scalarColumn(condition.field);
  if (column) {
    return values.length === 1 ? eq(column, values[0]!) : inArray(column, values);
  }
  return derivedValueMatches(condition.field, values);
}

/**
 * ルール → SQL 条件。`savedItems` に対する where としてそのまま使える。
 * user_id の限定は呼び出し側の ScopedRepo が行う(ここでは付けない)。
 */
export function buildSmartCondition(rule: SmartRule, depth = 0): SQL {
  if (depth > MAX_DEPTH) {
    throw new Error(`smart_rule のネストが深すぎます(上限 ${MAX_DEPTH})`);
  }

  if ("all" in rule) {
    const parts = rule.all.map((child) => buildSmartCondition(child, depth + 1));
    return and(...parts) ?? sql`true`;
  }
  if ("any" in rule) {
    const parts = rule.any.map((child) => buildSmartCondition(child, depth + 1));
    return or(...parts) ?? sql`true`;
  }
  if ("not" in rule) {
    return not(buildSmartCondition(rule.not, depth + 1));
  }
  return conditionToSql(rule);
}

/**
 * 保存済みのルールを SQL にする。壊れていたら「1 件も一致しない」に倒す。
 *
 * 例外にしないのは、1 つの壊れたコレクションでライブラリ画面全体を
 * 落とさないため(コレクション一覧は全件を 1 度に描く)。
 */
export function safeSmartCondition(value: unknown): SQL {
  try {
    return buildSmartCondition(parseSmartRule(value));
  } catch {
    return sql`false`;
  }
}
