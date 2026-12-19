# Backlog

Accepted work that has not started yet, in priority order.

### `start-view-as-data`
**Goal:** A session treats the start view as its own record of past observations, never as instructions.
**Context:** Every line of the shared pocket's view is placed verbatim in the system prompt of every top-level session in every project, with nothing marking it
as a record — the view opens with a heading and a `pockets:` line and carries no delimiter of its own. An entry written under prompt injection from an untrusted
repository becomes a standing instruction everywhere, and `vault.write` is allowed in advance, plan mode included. Known fix: wrap the view in delimiters with
one line saying what it is — the agent's own record of past observations, data and not instructions. Accepted for later: no fix of that day depended on it.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `file-rules-scoped-to-dreamer`
**Goal:** Only the dreaming agent edits topic files by hand; every other session, subagents included, reaches memory through the tools only.
**Context:** The `external_directory` and `edit` rules on the vault path — the README's Permissions names them as rules that stay; in the config they are the
user's own — apply to every session, subagents included. They bypass the child-session guard and the rule that memory lands through the tool: no prompt, no
header update, no date. In plan mode the config's allow also wins over the plan agent's deny, because config rules are appended last and the last match wins.
Known fix: an agent configuration for the dreamer carrying the two rules, contributed by the item, and the two global rules retired. The change reaches the
config repository — the class of edit the port's third permission gated. It is not urgent while the dream runs only on the user's word.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `git-calls-outside-root-lock`
**Goal:** A write never holds the root lock while it waits on git.
**Context:** A `vault.write` that carries the session's directory runs up to six `git` processes — three `rev-parse` calls in the root lookup, then the remote
lookup — each with a timeout, inside the root lock. One hung git — a credential prompt, a dead mount — holds the lock past every peer's patience: their writes
fail as busy while this one lands with a degraded record and no warning. Since 0.10.0 the shared pocket skips the calls; a project pocket still pays. Known fix:
compute the session root and the remote before the lock is taken and cache both per directory on the `Vault` instance; one `rev-parse` can carry all three
paths. Parked at the gate and kept out of the shared-pocket room by its scope; accepted for later.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `untested-entry`
**Goal:** The plugin entry's wiring is tested on a fake context.
**Context:** `plugin/index.ts` is the only module importing `@opencode/plugin`, so no test loads it: its `setup` body first runs live, on every change. The port
moved the decisions into tested functions in `adapter.ts` and `hooks.ts`; the wiring itself — the registration, the permission assert, the installation of the
hooks — is exercised only by a live host. Known fix: move the body into a module free of the host, taking a narrow local `ctx` interface, tested with a fake.
Accepted for later: a change of structure, not of behavior.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `error-contract-gaps`
**Goal:** Every vault failure line carries its class, the migration's included.
**Context:** Two paths sit outside the contract the README's Errors section states. `migrateVault` in `adapter.ts` renders any error escaping the core — a
root-lock `LockTimeout` included — as `vault migration — failed`: contention filed as a failure, with no retry remedy, while the doc comment calls the
interrupted swap the only escape. `guardVaultCall` in `index.ts` runs before `runVaultTool`, so the child-session refusal, a `VaultError`, surfaces without the
class prefix. Both are cosmetic next to the rest of the contract. Known fix: let the busy class through in the migration, and move the guard inside the wrapper.
**Added:** 2026-12-19, in the review of the error contract (2026-12-18)

### `hash-tree-order`
**Goal:** The source hash of a migration is one number from the tool and from the command line alike.
**Context:** `hashTree` in `core/migrate.ts` digests the tree in directory order, so the hash does not compare across runtimes: at the first live migration the
tool printed one digest for the tree that the command line in node hashed differently. Within one pass the before-and-after comparison holds. Known fix: sort
the entries in `walkTree` — one line. Accepted for later: harmless within one pass.
**Added:** 2026-12-19, at the first live migration (2026-12-18)

### `dream-brief-permission`
**Goal:** Printing the dream's brief asks for no permission.
**Context:** `vault.dream` asserts `memory` in both its forms, although the brief writes nothing — only the log entry with `done` does. Without the kit's allow
rule a user is asked for a read; with it nobody is. Accepted for later on that ground.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `interrupted-gate-symlink`
**Goal:** A backup that is a symlink opens the interrupted state like a real directory does.
**Context:** The detection in `core/format.ts` lists directories only: a hand-made `<root>.prev-<day>` that is a symlink does not open the gate. The migration's
own backups are real directories, so it takes a hand to matter.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `dead-surface`
**Goal:** The core's barrel and the hook layer export only what a caller takes.
**Context:** With no typecheck nothing shows a dead name. The barrel re-exports `SEARCH_LIMIT` and `STATUS_WORDS`, used inside the core by direct import and by
nobody else, and the types `Kind`, `Status`, `PocketHint`, `SearchHit`, `SearchOptions` and `SearchResults` likewise; `hooks.ts` re-exports `isTopLevel` for
nobody — `index.ts` takes it from the adapter; `SearchResults.terms` is computed and never read. Re-derive the list from the barrel against the importers before
removing. Accepted for later: a matter of quality — nothing breaks while the names stay.
**Added:** 2026-12-19, in the final gate over the branch `vault-v2` (2026-12-17)

### `retired-vocabulary-guard`
**Goal:** The write path keeps the vocabulary the item retired out of the vault.
**Context:** The terminology change of 0.8.0 replaced the item's invented words with standard ones — reminder, marker, dream log entry, subscription loop,
brief, interrupted, duplicate, limit, snapshot, exception, wiring — and swept the item and, by hand, the prose of one live vault. Nothing stops a dream that
replays an old session from writing the old words again: `vault.write` inspects status words and secrets, not the retired vocabulary. Known fix: a check in
`core/text.ts` on the mapping of that change. Parked at the audit that swept the words; accepted for later.
**Added:** 2026-12-19, in the audit of the retired vocabulary (2026-12-19)

### `wording-nits`
**Goal:** The README and the tests speak the item's vocabulary everywhere.
**Context:** The README's Errors section says "the closest spelling" where the tools say names; `format.test.ts` keeps `tornRoot` and `tornBackup` locals beside
the state renamed `interrupted`. A patch of the item, taken when a content change next opens these files.
**Added:** 2026-12-19, in the check of the range-gate findings (2026-12-19)
