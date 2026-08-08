/**
 * 本番用の依存の組み立て。テストはここを通さず ApiDeps を直接作る。
 */
import { makeWorkerUtils, type WorkerUtils } from "graphile-worker";
import { createDatabase } from "@soonish/db";
import {
  ImportService,
  ItemService,
  OAuthService,
  ScopeService,
  SyncService,
  TokenRepo,
  UserRepo,
  type JobQueue,
  type QueryEmbedder,
} from "@soonish/domain";
import { HashEmbeddingProvider, OpenAIEmbeddingProvider, createBlobStore } from "@soonish/adapters";
import { RemoteAppleIdentityVerifier } from "./auth/apple.js";
import { isDevAuthEnabled, warnIfDevAuthEnabled } from "./auth/dev-auth.js";
import { TokenService } from "./auth/tokens.js";
import type { ApiDeps } from "./deps.js";
import type { Env } from "./env.js";

export interface Container {
  deps: ApiDeps;
  close: () => Promise<void>;
}

/** 検索のベクトル側。API キーが無い環境では語彙検索だけで動かす */
function createQueryEmbedder(env: Env): QueryEmbedder | null {
  if (env.OPENAI_API_KEY) return new OpenAIEmbeddingProvider(env.OPENAI_API_KEY);
  // ハッシュ版は意味的な近さを表現しないが、パイプラインの疎通確認には使える
  return process.env["USE_STUB_EMBEDDINGS"] === "1" ? new HashEmbeddingProvider() : null;
}

export async function createContainer(env: Env): Promise<Container> {
  warnIfDevAuthEnabled(env);
  const { db, close } = createDatabase({ url: env.DATABASE_URL });

  // ジョブ投入は Postgres 経由なので、ワーカーが動いていなくても投入自体は成功する
  const workerUtils: WorkerUtils = await makeWorkerUtils({ connectionString: env.DATABASE_URL });
  const jobs: JobQueue = {
    async add(taskName, payload, options) {
      await workerUtils.addJob(taskName, payload, {
        ...(options?.runAfterMs
          ? { runAt: new Date(Date.now() + options.runAfterMs) }
          : {}),
      });
    },
  };

  const itemService = new ItemService({ db, jobs });

  const deps: ApiDeps = {
    db,
    itemService,
    importService: new ImportService({ db, itemService }),
    blobStore: createBlobStore(),
    jobs,
    syncService: new SyncService(db),
    userRepo: new UserRepo(db),
    tokenService: new TokenService(new TokenRepo(db), env.JWT_SIGNING_SECRET),
    appleVerifier: new RemoteAppleIdentityVerifier(env.APPLE_BUNDLE_ID),
    scopeService: new ScopeService(db),
    oauthService: new OAuthService(db),
    baseUrl: env.API_BASE_URL,
    openAiAppsVerificationToken: env.OPENAI_APPS_VERIFICATION_TOKEN ?? null,
    devAuthEnabled: isDevAuthEnabled(env),
    queryEmbedder: createQueryEmbedder(env),
    revision: env.GIT_REVISION,
  };

  return {
    deps,
    close: async () => {
      await workerUtils.release();
      await close();
    },
  };
}
