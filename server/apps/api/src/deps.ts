/**
 * ルートが依存するものを 1 箇所に集める。
 * テストではここに偽物を差し込むことで、DB なしでもルートの振る舞いを検証できる。
 */
import type { Database } from "@soonish/db";
import type {
  BlobStore,
  ImportService,
  ItemService,
  JobQueue,
  OAuthService,
  QueryEmbedder,
  ScopeService,
  SyncService,
  UserRepo,
} from "@soonish/domain";
import type { AppleIdentityVerifier } from "./auth/apple.js";
import type { TokenService } from "./auth/tokens.js";

export interface ApiDeps {
  db: Database;
  itemService: ItemService;
  importService: ImportService;
  syncService: SyncService;
  /** アップロードの置き場(設計書 §9.1) */
  blobStore: BlobStore;
  /** ワーカーへの投入。Import はパースをジョブに逃がす */
  jobs: JobQueue;
  userRepo: UserRepo;
  tokenService: TokenService;
  scopeService: ScopeService;
  /** 検索のベクトル側。未設定なら語彙検索のみで動く */
  queryEmbedder: QueryEmbedder | null;
  appleVerifier: AppleIdentityVerifier;
  oauthService: OAuthService;
  /** 発行する URL の起点(OAuth の issuer にもなる) */
  baseUrl: string;
  /** ChatGPT Apps のドメイン所有確認トークン(設計書 §10.5)。未設定なら公開しない */
  openAiAppsVerificationToken: string | null;
  /** 開発用サインインを生やすか。既定 false。本番では必ず false */
  devAuthEnabled: boolean;
  revision: string;
}

/** Hono の Variables 型。認証ミドルウェアが userId を積む */
export interface AppVariables {
  userId: string;
}
