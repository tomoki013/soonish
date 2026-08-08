import { makeWorkerUtils, run } from "graphile-worker";
import {
  ClaudeEnrichmentProvider,
  HashEmbeddingProvider,
  createBlobStore,
  OpenAIEmbeddingProvider,
  StubEnrichmentProvider,
  type EmbeddingProvider,
  type EnrichmentProvider,
} from "@soonish/adapters";
import { createDatabase } from "@soonish/db";
import { ImportService, ItemService, type JobQueue } from "@soonish/domain";
import type { WorkerContext } from "./context.js";
import { createTaskList } from "./tasks.js";

const connectionString = process.env["DATABASE_URL"];
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

const anthropicKey = process.env["ANTHROPIC_API_KEY"];
const openaiKey = process.env["OPENAI_API_KEY"];

// API キーが無い環境ではスタブに落とす。パイプラインの形は変えず、
// 推定結果が空になるだけ(保存・表示・同期は成立する)
const enrichment: EnrichmentProvider = anthropicKey
  ? new ClaudeEnrichmentProvider(anthropicKey, process.env["ENRICH_MODEL"] ?? "claude-opus-5")
  : new StubEnrichmentProvider();

const embedding: EmbeddingProvider = openaiKey
  ? new OpenAIEmbeddingProvider(openaiKey)
  : new HashEmbeddingProvider();

if (!anthropicKey) console.warn("[worker] ANTHROPIC_API_KEY 未設定: enrich はスタブで動作します");
if (!openaiKey) console.warn("[worker] OPENAI_API_KEY 未設定: embedding はスタブで動作します");

const { db, close } = createDatabase({ url: connectionString });
const workerUtils = await makeWorkerUtils({ connectionString });
const jobs: JobQueue = {
  async add(taskName, payload, options) {
    await workerUtils.addJob(taskName, payload, {
      ...(options?.runAfterMs ? { runAt: new Date(Date.now() + options.runAfterMs) } : {}),
    });
  },
};

// 置き場所は API と一致していなければならない。ずれるとアップロードを読めないので、
// 選択のロジックは createBlobStore に一本化してある
const blobStore = createBlobStore();
const importService = new ImportService({ db, itemService: new ItemService({ db, jobs }) });

const ctx: WorkerContext = {
  db,
  jobs,
  enrichment,
  embedding,
  objectStore: null,
  blobStore,
  importService,
};

const runner = await run({
  connectionString,
  concurrency: Number(process.env["WORKER_CONCURRENCY"] ?? 4),
  taskList: createTaskList(ctx),
});

console.log(`[worker] started (enrich=${enrichment.modelId}, embed=${embedding.modelId})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void runner
      .stop()
      .then(() => workerUtils.release())
      .then(() => close())
      .then(() => process.exit(0));
  });
}

await runner.promise;
