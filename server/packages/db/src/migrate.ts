/**
 * マイグレーション実行。
 *
 * drizzle-kit は CREATE EXTENSION を生成しないため、拡張の導入だけ先に手で行う。
 * pgvector = ベクトル検索、PGroonga = 日本語全文検索(設計書 §8)。
 */
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createDatabase } from "./client.js";

const REQUIRED_EXTENSIONS = ["vector", "pgroonga"] as const;

async function main(): Promise<void> {
  const url = process.env["DATABASE_URL"];
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }

  const { db, close } = createDatabase({ url, maxConnections: 1 });
  try {
    for (const extension of REQUIRED_EXTENSIONS) {
      await db.execute(sql.raw(`create extension if not exists "${extension}"`));
      console.log(`[migrate] extension ready: ${extension}`);
    }

    const here = dirname(fileURLToPath(import.meta.url));
    await migrate(db, { migrationsFolder: join(here, "..", "migrations") });
    console.log("[migrate] done");
  } finally {
    await close();
  }
}

await main();
