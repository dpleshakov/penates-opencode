/**
 * The vault core: everything the tools do, with no dependency on the plugin
 * SDK. `Vault` is the entry point; the rest is what the adapter and the
 * tests need by name.
 */

export type { Entry, TopicInfo } from "./document.ts"
export { canon, detectWsl, gitRoot } from "./git.ts"
export type { LockOptions } from "./fs.ts"
export type { PocketHint } from "./pocket.ts"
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
