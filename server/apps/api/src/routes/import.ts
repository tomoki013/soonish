/**
 * Import の REST(設計書 §9.1)。
 *
 * アップロードは multipart で直接受ける。署名付き URL を挟まないのは、
 * v1 のファイルが数十 MB 程度で、往復を 1 回減らした方が体験が良いため
 * (置き場所は BlobStore として抽象化してあるので、後から S3 直 PUT に替えられる)。
 */
import { Hono } from "hono";
import { z } from "zod";
import { AppError } from "@soonish/domain";
import { IMPORT_ADAPTERS } from "@soonish/adapters";
import type { ApiDeps, AppVariables } from "../deps.js";
import { parseQuery, parseUuidParam } from "../validate.js";

/** 受け付ける最大サイズ。Instagram の実物は画像込みで数 GB になるので上限は要る */
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export function importRoutes(deps: ApiDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  /** 選べる提供元。文言をアプリに焼き付けないための一覧(§9.2) */
  app.get("/providers", (c) =>
    c.json({
      providers: IMPORT_ADAPTERS.map((adapter) => ({
        provider: adapter.provider,
        label: adapter.label,
      })),
    }),
  );

  app.get("/", async (c) => {
    const { limit } = parseQuery(
      c,
      z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }),
    );
    const jobs = await deps.importService.list(c.get("userId"), limit);
    return c.json({ jobs });
  });

  /**
   * アップロード。ここではファイルを置いてジョブを作るだけで、パースはワーカーに逃がす。
   * 大きな ZIP をリクエストの中で解くと、タイムアウトで丸ごとやり直しになる。
   */
  app.post("/", async (c) => {
    const userId = c.get("userId");

    let form: Awaited<ReturnType<typeof c.req.parseBody>>;
    try {
      form = await c.req.parseBody();
    } catch {
      throw new AppError("invalid_request", "ファイルを読み取れませんでした");
    }

    const file = form["file"];
    if (!(file instanceof File)) {
      throw new AppError("invalid_request", "file フィールドにファイルが必要です");
    }
    if (file.size === 0) {
      throw new AppError("invalid_request", "ファイルが空です");
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new AppError("invalid_request", "ファイルが大きすぎます(上限 200MB)");
    }

    // ユーザーが選んだ提供元は「ヒント」。最終判定はワーカーが中身を見て行う
    const hinted = typeof form["provider"] === "string" ? form["provider"] : "generic_json";

    const bytes = new Uint8Array(await file.arrayBuffer());
    const key = `imports/${userId}/${crypto.randomUUID()}-${sanitize(file.name)}`;
    await deps.blobStore.put(key, bytes);

    const job = await deps.importService.create(userId, hinted, key);
    await deps.jobs.add("import_parse", { jobId: job.id, userId, filename: file.name });

    return c.json(job, 202);
  });

  app.get("/:id", async (c) => {
    const id = parseUuidParam(c, "id");
    return c.json(await deps.importService.get(c.get("userId"), id));
  });

  /**
   * 取り込みの確定。プレビューを見たあとにだけ押せる。
   * 既定は「全件」で、ユーザーに選ばせない(§9.1)。
   */
  app.post("/:id/commit", async (c) => {
    const id = parseUuidParam(c, "id");
    const userId = c.get("userId");

    const job = await deps.importService.get(userId, id);
    if (job.status !== "preview_ready") {
      throw new AppError("invalid_request", `このジョブはまだ取り込めません(status: ${job.status})`);
    }

    await deps.importService.markStatus(userId, id, "importing");
    await deps.jobs.add("import_commit", { jobId: id, userId });

    return c.json(await deps.importService.get(userId, id), 202);
  });

  return app;
}

/** ファイル名はそのままキーに混ぜない。パス区切りと制御文字を落とす */
function sanitize(name: string): string {
  return name.replace(/[^\w.-]+/g, "_").slice(0, 80) || "upload";
}
