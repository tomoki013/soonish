/**
 * 開発用のサインイン迂回路。
 *
 * Sign in with Apple は Apple Developer アカウントと App ID / Services ID / キーが
 * 揃わないと動かせない。それを待つ間、iOS の画面実装が一切進まなくなるのを避けるための口。
 *
 * **本番で有効にならないよう、多重に閉じてある:**
 *   1. `DEV_AUTH_ENABLED=1` を明示しない限り無効(既定は無効)
 *   2. `NODE_ENV=production` なら、上記を設定していても無効
 *   3. API_BASE_URL が localhost / 127.0.0.1 でなければ無効
 *   4. 有効化時は起動ログに警告を出す(気づかず動かし続けないため)
 *
 * ここを緩めるとログイン不要で他人のデータに触れる穴になる。条件は減らさないこと。
 */
import type { Env } from "../env.js";

export function isDevAuthEnabled(env: Env, nodeEnv = process.env["NODE_ENV"]): boolean {
  if (env.DEV_AUTH_ENABLED !== "1") return false;
  if (nodeEnv === "production") return false;

  let host: string;
  try {
    host = new URL(env.API_BASE_URL).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export function warnIfDevAuthEnabled(env: Env): void {
  if (!isDevAuthEnabled(env)) return;
  console.warn(
    "[api] ⚠️  開発用サインイン(/v1/auth/dev)が有効です。" +
      "誰でも任意のユーザーとしてログインできます。ローカル以外では絶対に使わないでください。",
  );
}
