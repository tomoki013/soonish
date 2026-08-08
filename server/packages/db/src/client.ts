import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export type Database = ReturnType<typeof createDatabase>["db"];

export interface DatabaseOptions {
  url: string;
  /** マイグレーション実行時など、短命な接続では 1 にする */
  maxConnections?: number;
}

export function createDatabase({ url, maxConnections = 10 }: DatabaseOptions) {
  // `create extension if not exists` の NOTICE などをエラーのように出力しない
  const sql = postgres(url, { max: maxConnections, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end() };
}
