# 2026-12-17-tasks-vault-format-migration.md

**Status:** Archived

## Context

Recorded on 2026-12-19, after the fact, from the work order of the port — its tasks 9 to 15 — and its review entries; the work ran on 2026-12-17 on the branch
`vault-v2`, after the eight tasks of the port (`archive/2026-12-14-tasks-vault-port.md`), in the same lead-and-worker arrangement: a fresh lead session, and a
fresh worker session per task.

The user folded the format-and-migration mechanism in as a regular capability of the item. The migration of the port was a one-off script in the kit checkout;
the vault is data with a schema — the layout has a counter of its own, and the move from the old layout is the item's own mechanism. The boundary of the
mechanism: the plugin detects and reports, and nothing migrates at a session's start — the migration runs only on the user's word. Why not at start: uneven data
needs a decision, and the migration stops on it, with nobody to ask in a hook; the tree cannot be rewritten whole under a lock while a dream edits files by
hand; the only irreversible moment is the swap of the live vault.

The marker is `_vault.json` at the root, `{"format": 1}`. Its counter belongs to the layout, not to the item's version: the item changes with every wording, the
format only when the layout or the meaning of the data moves; an added header key does not raise it. Format 1 is the plugin's first — the "2" in the branch's
item name spoke of the opencode line, not of a second format. The first write that creates a root marks it — the first pocket through `write`, the first dream
log entry — or the first write would leave the vault unmarked, that is, locked.

Seven states. `fresh`: no root or an empty one, writable, marked by the first write. `legacy`: no marker but the v1 signs — the registry at the root, an INDEX
in a pocket — format 0. `current`: the marker names this plugin's format. `older` and `newer`: the marker is behind or ahead of it. `unknown`: populated without
marker and without signs, or a marker that will not read. `interrupted`: nothing at the vault path while a `<root>.prev-<day>` backup sits beside it — added by
the review of TASK-02. Two decisions behind them: an unmarked vault counts as format 0, not as current — the user's rule, which assumes nothing silently; an
empty root is the one exception, or a first session on a new machine would migrate nothing.

The gate sits in the core, at one point, never in `index.ts` — wiring without tests takes no policy. On any state but the two open ones, `fresh` and `current`,
the start view shows a notice instead of pockets; the pocket view, search, review, write, dream and the dream brief refuse with `VaultError("vault-format")`;
the pocket and topic listings, the hint and the format read stay raw, because the migration's verify reads them. The notice carries three things: what the
format is; what the agent does — tell the user and start no migration itself, as with a dream; the price — nothing a session writes reaches memory. For `newer`
the advice is to update the item; for `unknown`, to write the marker by hand or to clear the root. The notice reaches a session twice, never more: a line in its
start view — captured once for the session, because a system prefix that shifts mid-flight drops the prompt cache — and the refusal at a write attempt; a third
repetition teaches the agent not to read the first two. The archive reminder is silenced on every locked state: it would order a write the tools refuse.

`vault.migrate` became the sixth tool: input `{ dry?: boolean }`, asserting `memory`. One call carries the safety inside — scan problems end in a report with
nothing done, a clean scan is built, verified and swapped — and `dry` is optional, not a mandatory step. Scan problems are the only place in the flow that needs
an agent: the decision is the user's, the fix is made through `edit`, and the tool never guesses. The same core pass is open to the command line through
`node migrate.ts`.

The pass runs under the root lock: the state — a root that is not a v1 layout refuses; the source hashed; the scan, which builds a plan — problems end the run
with a report and nothing written; the build path inspected — a foreign tree refuses the run, and `dry` ends here, naming a half-built tree without removing it;
on a real run its own half-built tree is removed, the new layout is built into `<root>.new` and marked, the build is verified against the plan, the source is
hashed again, and the swap follows; the report names the backup. A failed verify or a changed hash removes the build and leaves the live vault untouched. The
swap renames twice: `<root>` to `<root>.prev-<day>`, then `<root>.new` to `<root>`; if the second rename fails, the first is returned. The old layout leaves
only after the new one is verified — a failure mid-build would leave the live path empty. The backup is a rename in the same parent: instant, on the same
filesystem; deleting it is by hand.

The root lock is `<root>.lock` beside the vault, outside it — inside, it would stop the v1 scan. `write` and `dream` take it as an outer lock, the order always
root, then file; the migration holds it for the whole pass. File locks do not survive a directory rename, and a dream's hand edits through `edit` take no lock:
no dream runs during a migration. After a successful migration the captured start view of the migrating session is reset — the tools work now, and the notice
need not repeat; one prompt-cache reset in the session that moved the vault is the accepted price. The command line shrinks to a wrapper over the core:
`node migrate.ts [--dry-run] [--root <dir>]`; `--verify <old> <new>` stays, and the `<source> <destination>` mode goes — the backup does its work.

The item's version stayed 0.1.0: the item had not shipped, and the whole branch built its first version — revised on 2026-12-18 with the naming law, 0.7.0. The
live vault was not touched: on it only `--dry-run` and reads; full runs went to a copy taken with its dates (`cp -a`), since a topic's `updated` is the old
file's modification time.

The final gate over the whole branch — five reviewers and the lead's read — found nothing blocking; its warnings became TASK-05 to TASK-07 here (13 to 15 in the
order). Suggestions that contradicted settled decisions were answered from the record and changed nothing: `migrate` asserts `memory`; `updated` comes from the
file's modification time; two INDEX lines on one topic stay a refusal; the commit bodies stand as written, fixes being commits on top and never amends; the
skill calls the user a guest by design. What the gate deferred beyond the fixes is in `docs/backlog.md`.

---

### TASK-01 `format-marker`
**Description:** `plugin/core/format.ts`: the marker's file name, the current format number, the reading of the state, the marker's serialization. In `Vault`:
`format()`, the notice in the start view, the `vault-format` refusal in six methods, the marker written when a write or a dream creates the root. Exported
through the core's barrel. Tests: the states, the notice per state, each method's refusal, the marker at the first write and at the first dream log entry.
Fixtures built through `vault.write` mark themselves; hand-built ones are marked through the tests' helper — `stampRoot` on the day, `markRoot` since the
terminology change of 0.8.0.

Review round, two commits on top. `classifyFormat`: the marker decides before emptiness — `fresh` does not shadow it. `formatStamp` in `dream.ts`
(`formatTimestamp` since 0.8.0) got its name back: the task's earlier rename of it had avoided a name collision the barrel never had. And the write path:
`write` enters the root's queue as its first statement, before any await; inside it — the format gate, the input checks, the pocket and file queues. Both
properties hold: a locked vault answers "locked" to any call, and parallel writes land in call order. The lead's brief had put the gate before the input checks
for a cosmetic gain — which refusal comes first — and the asynchronous format read, placed ahead of the pocket queue, reordered writes by read completion; the
worker had warned of it in the first report; the concurrency test of call order was weakened to pass and restored by the next commit.
**Definition of done:** `node --test` green — 139 tests, 138 green, one skipped; the core's start view on the live v1 vault, read-only, shows the format 0
notice; on an empty directory, the ordinary view.
**Status:** Done

### TASK-02 `migration-in-core`
**Description:** `plugin/core/migrate.ts`: the scan, the seeds, the mapping, the build, the verify and the tree hash move from the script; added are the
stronger verify, `swap` as a pure function over a passed `rename`, and `Vault.migrate({ dry })` in the order of the Context. A private helper over
`withLock(root)` is shared by `write`, `dream` and `migrate`. A missing root is created before the lock — the lock file lies in its parent. The migration holds
the lock for the whole pass and re-reads the state under it. `migrate.ts` becomes a wrapper over the core — `--dry-run`, `--root`, `--verify` — with a
structured outcome that the CLI prints, the exit code following it. The temporary marking of TASK-01 is removed: the build marks.

Review round, one commit on top. A heartbeat in `withLock`: the holder refreshes the lock file's modification time every third of the stale window while its
task runs and the file carries its token, so that a migration of any length is not broken by a waiter; a dead holder is still broken after the stale window. An
interrupted swap enters the gate: `write` and `dream` on an empty root beside a `<root>.prev-*` directory read `fresh` and wrote silently into a new vault; the
seventh state `interrupted`, its path on the format read; the notice names the repair — the backup is renamed back by hand; every tool is closed; `migrate`
refuses through the same state. Refusals become outcomes: a foreign directory at `<root>.new` and a taken backup name return `refused` instead of throwing.
`dry` deletes nothing — a stuck build is named, and the real run removes it. `migrate` does not create the root. One definition of pockets and topics: the built
ones repeated the listings, and both pairs went into shared functions, so verify cannot drift from the reading. Declined: holding the lock's descriptor open and
touching its times through the descriptor — it closes only the race between a read token and a changed lock, whose worst effect is a few milliseconds of
freshness on a live foreign lock, at the price of a descriptor held for the whole pass. The path-based lock with the token check stays.
**Definition of done:** Tests keep every scan stop and add the swap with a backup, the rollback on a failed rename, a stuck `.new`, `dry`, `current`, `fresh`,
`newer`, `unknown`, a body changed during the build, and a changed source. On the live v1 vault `node migrate.ts --dry-run` gives the same report as the lead's
dry run of that day — seven pockets, 69 topics, 84 files — with the source hash unchanged; a full run on a dated copy leaves the backup beside and passes
`--verify` against the live vault. The lead verified the copy separately: 69 lines, 69 bodies, verified; a recursive diff of the live vault against the backup
is empty.
**Status:** Done

### TASK-03 `migrate-tool`
**Description:** `adapter.ts`: `migrateVault`, input `{ dry?: boolean }`, its description, the sixth element of `TOOL_SPECS`, asserting `memory`; `marksAsWrite`
is false for it — a migration writes no memory. The outcome is printed by `renderMigration`; on `migrated` one line is added for the agent: the tools work from
this moment, and the start view this session captured still carries the notice — do not repeat it. Nothing to catch: refusals arrive as outcomes. `hooks.ts`:
the tool's id joins the removal list; the session state carries the format; `shouldRemind` is silenced on every state but the two open ones. Resetting the
captured view after a successful migration lives in tested functions; `index.ts` only calls them: it reads the format with the view and resets the view after
`migrate`. The notice in `core/format.ts` names the tool — a locked session may not have loaded the skill.

Review round, one commit on top: the reminder is silenced on `unknown` as well. The lead's error: the phrase "an unknown format does not silence" meant a format
that was never read, and the worker read it as the state `unknown`; the ambiguity was the brief's, and the brief was reworded.
**Definition of done:** Tests green — six tools, the tool's id in the removal list, the archive reminder on a locked format: 159 tests, 158 green, one skipped;
the `index.ts` wiring read by the lead.
**Status:** Done

### TASK-04 `texts`
**Description:** `SKILL.md` gains the format section: the notice means telling the user and starting nothing by itself; after the migration the tools work at
once. `README.md`: six tools; `migrate.ts` among the installed files and how it runs; `_vault.json` in Storage; the migration section rewritten. `item.yaml`:
`plugin/migrate.ts` to `plugins/vault/migrate.ts` — the file moves from the item's root into `plugin/`, because its relative import of the core must match the
installed layout: at the root the import lived only in the kit checkout, and the installed command failed with `ERR_MODULE_NOT_FOUND` — the worker found it and
proved it by an install build; the lead's plan had missed it. The README names two refusals cleared by hand — a backup name taken the same day, and a full
`<root>.new` without the build marker, a run stopped between the verify and the swap. The format section lists the seven states and what closes each; the CLI's
three commands carry the installed path.

Review round, one commit on top: the nits of the format texts.
**Definition of done:** The README's list of installed files equals `item.yaml`; the texts pass the lead's review; the gate runs before the commit.
**Status:** Done

### TASK-05 `locks`
**Description:** Fixes from the branch gate in `withLock` (`plugin/core/fs.ts`), one commit.

- Breaking a stale lock by identity, not by path. `stat`, then remove, then create-exclusive let two waiters who both judged the holder dead remove in turn, the
  second deleting the first's fresh lock — both inside the critical section; reproduced with two processes, 45 runs of 120 with both inside. The break is a
  rename to a unique name with a token check: of two waiters one rename lands; a removed file with a foreign token is returned. The release uses the same
  procedure. The test runs two processes, not two coroutines.
- `stat` in the wait loop caught only a missing file; any other error went past the deadline and the sleep — a hot spin without a `LockTimeout`, reproduced with
  a dangling symlink on the lock's path. Other errors go through the deadline and the sleep.
- An empty lock left by a failed token write is removed before the rethrow: a file without a token nobody removes before the stale window ends.
- The stale window no longer than the patience: fifteen seconds against ten meant that the first waiter after a crash always got a `LockTimeout`, and the break
  was open only to a retry. Eight against ten.
- Margin in the heartbeat tests: the beat runs every third of the stale window, and a delay longer than a third breaks an honest holder's lock; the stale window
  raised to 900 ms at a patience of 2000, or the test waits for the lock file instead of a fixed sleep.

Review round, one commit on top: the turn after a vanished lock did not sleep — a dangling symlink on the lock's path burned a whole core for the whole
patience; the lead's measurement: 1955 ms of CPU over 2002 ms of wall, 113 ms after the fix. Now every turn sleeps but the one after its own successful break;
the test measures `process.cpuUsage`. A residual gap is accepted and recorded: a token change between the read and the grab, with three contenders and one
stalled, is inherent to the grab-and-judge scheme and orders of magnitude narrower than the one fixed; on a filesystem without hard links the return degrades to
the old rename; an orphaned aside file after a crash between the grab and the judge is inert, and no cleaner exists.
**Definition of done:** Tests green — 163, 162 green, one skipped; the two-process test on a dead lock shows mutual exclusion; the heartbeat tests pass ten runs
in a row.
**Status:** Done

### TASK-06 `refusals-and-detectors`
**Description:** Fixes from the branch gate in the core: refusals where a failure was silent, and the detectors. The task's commit carries the list below, and
two commits on top carry the review's detector fixes.

- A locked root is not raised: `write` and `dream` created the root before the gate, so on `interrupted` any refusal — an invalid call included — left an empty
  directory at the vault's path, and a manual rename of the backup back led it inside that directory. The state is read before `ensureDirectory`; only `fresh`
  is raised.
- `migrate` creates no ancestors either: on a missing deep root the missing directories were built, against "nothing built and nothing touched" of a dry run.
  Refusal before any `mkdir`.
- A root that is a symlink is refused as an outcome: `rename` moves the link itself, and the vault quietly leaves its target — proven on a fixture. `lstat`
  before the swap; `refused` names the real directory.
- Read errors become outcomes: `inspectStuck`, `hashTree` and `scanSource` threw bare errors — a file at `<root>.new`, an unreadable subdirectory — while the
  tool's description promised refusals as text; `refused` with the path and the cause. A failed rollback of the swap is an error naming the backup and the
  `interrupted` state; the tool renders unexpected errors as text.
- Verify checks the carried header fields — `expires`, `source`, `scope`, `topic`: a rewritten `expires` passed.
- Two v1 shapes the migration does not carry are refused by name, with a path to their means: `members/<copy>/todo`, the layout of a second working copy, and
  `docs/areas/<name>/`, a monorepo; both were "unknown subdirectory". The same as a paragraph in the README.
- The name limit counts bytes: 128 UTF-16 units let a CJK name longer than 255 bytes through, and it fell as a bare `ENAMETOOLONG` after directories had been
  created; `Buffer.byteLength`, with room for `.md` and `.lock`.
- The secret detector in `core/text.ts`: the lookbehind of the opaque-key rule excluded `=`, so a `KEY=value` line without a keyword stayed silent; rules for
  userinfo in a URL and for `Authorization: Basic`; a test for each miss.
- `normalizeRemote` cuts the query and the fragment: a remote ending in a token had landed in the pocket's record. A test.
- The dream log entry passes the inspection: a secret in a dream's summary had landed without a warning, unlike a write; the warnings returned and are printed
  in the adapter.
- The dream selection: an archived row without a readable `time.archived` counted as the epoch and fell out of the replay; it is read as inside the window. A
  test.

Review round, two commits on top, with the lead's measurement of the detector: a lookbehind for the opaque-key rule without `=`, and a letter boundary before
the keywords; the suffix `[_-]key` without a bare `key`, and the letter cases of the Basic scheme spelled out. A deviation from the letter of the brief was
accepted: the case-insensitive flag would have blinded the check for a mixed-case value — the worker was right.
**Definition of done:** Tests green — 178, 177 green, one skipped; the dry run of the live v1 vault gives the same report — seven pockets, 69 topics, 84 files —
with the source hash intact; a full run on a dated copy is verified, the backup beside.
**Status:** Done

### TASK-07 `wiring-and-texts`
**Description:** Fixes from the branch gate in the wiring and the texts, one commit; code only where named.

- The event subscription: `for await` over `ctx.event.subscribe` without a catch or a re-subscription — a broken transport killed the archive reminder until the
  plugin reloaded and left an unhandled rejection. A testable function in `hooks.ts`: it catches, logs, re-subscribes after a delay, and exits only on the abort
  signal; `index.ts` calls it.
- The lock notice is revisited on every call: the view had been captured again only in the session that called `vault.migrate`; other sessions — another pane,
  another tab — carried "start nothing, nothing reaches memory" for their whole life while the tools worked, and stopped writing memory. In the context hook, a
  session whose captured format is locked re-reads the format on every call and recaptures the view on a change; for a session whose captured format is
  `current` nothing changes, and the prompt cache stays whole.
- The result rule moves out of the wiring into `hooks`: applying `marksAsWrite` and the recapture lived in `index.ts`, which no test loads;
  `noteVaultResult(state, tool, input, output)` with tests.
- Two reminder texts: "the session is being archived" also went down the idle path, where nobody archives anything; an `archived` text and an `idle` text, a
  test for both. An undelivered reminder is a warning in the log, not silence.
- The inversion: `SILENCED_FORMATS` was a list of permissions — a state added later would again let the reminder into a locked vault; every state but the two
  open ones is silenced. The removal list of tool ids is derived from the tool specs, not written by hand. The `raise` option is renamed `ensureRoot`:
  `{ raise: false }` read as "do not throw".
- The kit's root README: the entry of the new item after the script item's — six tools, the start view, the migration, the tag, the installed directory; the
  script item's entry opened as the variant for opencode v1, after the done pair.
- The item's README: "every tool refuses" becomes "every vault tool but `vault.migrate`" — the same in `SKILL.md` and in a test's name; the advice for `unknown`
  says first that the path may not be a vault at all and offers the emptying only after the user's confirmation; the migration section says exactly where the
  run stops on two INDEX lines; the sentence on the locked format moves after the block it belongs to; usage and the CLI header name the command as
  `node <path to migrate.ts>`, not a path from the item's directory; a note says that a trial copy is taken with its dates.
- Comments and names: `format.ts` said "hand-editable" against "do not edit the marker by hand"; the header of `vault.ts` still sent the reader to the adapter;
  "v1 → v2" in two headers meant format 0 to format 1; the comment on `interrupted` named a backup pattern the code does not write; the barrel's header promised
  names to tests that import the modules directly; a test named "the one assert" had three.
- One fold of an error into text: `errorText` lived in four places; one function in the core, the others call it.
- Fixtures: the migration fixtures' root inside the parent temporary directory, the cleanup removing the parent — a run used to leave six directories behind; a
  real session id's prefix in a fixture replaced by an invented one; the non-English strings in the tests written as escapes, so the files stay ASCII and the
  letter checks still see Cyrillic and CJK.

**Definition of done:** Tests green — 183, 182 green, one skipped; no fixture directories remain after a run; the README's list of installed files equals
`item.yaml`; the texts pass the lead's review. The lead ran the install set again after TASK-05 to TASK-07: the command line moved a fresh copy of the live
vault — 70 lines, 70 bodies, verified — and a second run refused; on the live v1 vault the state is `legacy`, a write refuses with `vault-format`, and no lock
file stays beside.
**Status:** Done
