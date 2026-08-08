export {
  AppError,
  ERROR_CODES,
  toErrorEnvelope,
  type ErrorCode,
  type ErrorEnvelope,
} from "./errors.js";
export { ScopedRepo, type SoftDeletableTable, type UserScopedTable } from "./scoped-repo.js";
export { buildDedupeKey, normalizeUrl, type DedupeKeyInput } from "./dedupe.js";
export {
  noopJobQueue,
  systemClock,
  type Actor,
  type BlobStore,
  type Clock,
  type JobOptions,
  type JobQueue,
} from "./ports.js";

export * from "./types.js";

export {
  SavedItemRepo,
  toSavedItemDto,
  type InsertSavedItem,
  type ListItemsOptions,
  type UpdateSavedItem,
} from "./repos/saved-item-repo.js";
export { CollectionRepo, toCollectionDto } from "./repos/collection-repo.js";
export {
  buildSmartCondition,
  parseSmartRule,
  safeSmartCondition,
  smartRuleSchema,
  type SmartCondition,
  type SmartRule,
} from "./services/smart-collection.js";
export { UserRepo } from "./repos/user-repo.js";
export { TokenRepo, hashToken, type StoredToken, type TokenKind } from "./repos/token-repo.js";
export { ContextRepo } from "./repos/context-repo.js";

export {
  ItemService,
  buildAiInferred,
  inferItemType,
  inferSourceService,
  type ItemServiceDeps,
  type SaveResult,
} from "./services/item-service.js";
export {
  SyncService,
  decodeCursor,
  encodeCursor,
  type SyncCursor,
} from "./services/sync-service.js";
export {
  SearchService,
  analyzeQuery,
  type AnalyzedQuery,
  type QueryEmbedder,
  type SearchFilters,
  type SearchHit,
  type SearchQuery,
} from "./services/search-service.js";
export { DiscoveryService } from "./services/discovery-service.js";
export { CleanupService, type CleanupResult } from "./services/cleanup-service.js";
export {
  DEVICE_PIPELINE_VERSION,
  EnrichmentService,
  deviceEnrichmentSchema,
  type DeviceEnrichment,
  type EnrichmentCandidate,
} from "./services/enrichment-service.js";
export {
  ScopeService,
  type IssuedScope,
  type ScopeDefinition,
} from "./services/scope-service.js";
export {
  OAuthService,
  SUPPORTED_SCOPES,
  inferService,
  type AuthorizeRequest,
  type ClientMetadata,
  type PendingAuthorization,
} from "./services/oauth-service.js";
export {
  ConnectionRepo,
  PENDING_WRITE_TTL_MS,
  type WriteMode,
} from "./repos/connection-repo.js";
export { FeatureFlagRepo, DEFAULT_FLAGS } from "./repos/feature-flag-repo.js";
export {
  ImportJobRepo,
  toImportJobDto,
  type ImportJobDto,
  type ImportJobRow,
  type ImportPreview,
  type ImportStatus,
} from "./repos/import-job-repo.js";
export {
  ImportService,
  type CommitResult,
  type ImportRecord,
  type ImportServiceDeps,
  type ParsedImport,
} from "./services/import-service.js";
export {
  AiSetupService,
  AI_SERVICES,
  type AiService,
  type AiServiceStatus,
  type AiSetupOverview,
  type ConnectMethod,
} from "./services/ai-setup-service.js";
