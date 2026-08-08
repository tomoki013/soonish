import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().default(8787),
  API_BASE_URL: z.string().url().default("http://localhost:8787"),
  JWT_SIGNING_SECRET: z.string().min(16),
  APPLE_BUNDLE_ID: z.string().min(1).default("io.tmkch.soonish"),
  GIT_REVISION: z.string().default("dev"),
  /**
   * Import のアップロード置き場。**API とワーカーが同じ場所を指す必要がある。**
   * 未設定なら adapters 側の既定(リポジトリ直下)。相対パスは cwd がプロセスごとに
   * 違うので使わないこと。複数台構成では S3/R2 実装に差し替える(BlobStore ポート)
   */
  BLOB_STORE_PATH: z.string().optional(),
  /**
   * S3 互換ストレージ(Cloudflare R2 など)。4 つ揃ったときだけそちらを使う。
   * 複数台構成では**必須**(ローカルディスクだとワーカーが読めない)
   */
  BLOB_S3_ENDPOINT: z.string().url().optional(),
  BLOB_S3_BUCKET: z.string().optional(),
  BLOB_S3_ACCESS_KEY_ID: z.string().optional(),
  BLOB_S3_SECRET_ACCESS_KEY: z.string().optional(),
  BLOB_S3_REGION: z.string().optional(),
  /**
   * 開発用サインインの有効化。"1" のときだけ /v1/auth/dev が生える。
   * 本番では絶対に設定しないこと(auth/dev-auth.ts の多重ガード参照)
   */
  DEV_AUTH_ENABLED: z.string().optional(),
  /** ChatGPT Apps ディレクトリのドメイン所有確認用(設計書 §10.5)。未設定なら 404 */
  OPENAI_APPS_VERIFICATION_TOKEN: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`環境変数が不正です:\n${issues}`);
  }
  return parsed.data;
}
