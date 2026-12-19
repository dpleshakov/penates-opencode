/**
 * The vault core: everything the tools do, with no dependency on the plugin
 * SDK. `Vault` is the entry point; the rest is what the adapter, the
 * hooks, the entry file and the CLI need by name.
 */

export type { Entry, TopicInfo } from "./document.ts"
export type {
  DreamBrief,
  DreamSelection,
  DreamLogEntry,
  DreamTopicRef,
  SessionRow,
} from "./dream.ts"
export {
  DREAMS_FILE,
  DREAM_LOG_TEMPLATE,
  dreamSourceIds,
  formatTimestamp,
  lastDream,
  parseDreamLog,
  renderDreamBrief,
  selectDreamSessions,
  serializeDreamEntry,
  dreamEntryMillis,
  dreamEntryTime,
} from "./dream.ts"
export { LockTimeout, type LockOptions } from "./fs.ts"
export type { FormatRead, FormatState } from "./format.ts"
export {
  VAULT_FORMAT,
  FORMAT_FILE,
  classifyFormat,
  formatMessage,
  formatNotice,
  parseFormatMarker,
  readFormatState,
  serializeFormatMarker,
  writeFormatMarker,
} from "./format.ts"
export type { MigrateOutcome, Plan, SourceHash, VerifyResult } from "./migrate.ts"
export {
  errorText,
  MigrationRefusal,
  MigrationInterrupted,
  buildMigration,
  hashTree,
  renderMigration,
  runMigration,
  scanSource,
  swapMigration,
  verifyMigration,
  verifyPlan,
} from "./migrate.ts"
export { canon, detectWsl, gitRoot } from "./git.ts"
export { SHARED_POCKET, isSharedPocket, type PocketHint } from "./pocket.ts"
export type { ReviewFinding, ReviewInput, ReviewPocket, ReviewCode } from "./review.ts"
export { renderReview, reviewFindings } from "./review.ts"
export { SEARCH_LIMIT, renderSearch, type SearchHit, type SearchOptions, type SearchResults } from "./search.ts"
export { KINDS, STATUSES, STATUS_WORDS, type Kind, type Status } from "./text.ts"
export {
  Vault,
  VaultError,
  defaultVaultRoot,
  type StartViewOptions,
  type VaultErrorCode,
  type VaultOptions,
  type WriteInput,
  type WriteResult,
  type WriteWarning,
  type WriteWarningKind,
} from "./vault.ts"
export {
  POCKET_VIEW_LINES,
  RECENT_ENTRIES,
  START_VIEW_LINES,
  renderPocketView,
  renderStartView,
  type ViewOptions,
} from "./view.ts"
