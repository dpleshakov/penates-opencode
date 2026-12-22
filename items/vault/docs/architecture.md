# Architecture

What the tools do for the agent is specified by `SKILL.md` and `README.md` and is not repeated here. This document carries what they do not: the module map, the
facts about the host the item rests on, the decisions behind the core's invariants, and the method of verification. The plugin is plain TypeScript with no build
step; opencode strips the types when it loads the files, and the command line and the tests run on node with type stripping by default.

## Module map

- `plugin/core/` is the core: everything the tools do, importing nothing from the plugin SDK. `Vault` in `core/vault.ts` is the entry point — pockets, headers,
  entries, views, search, the hint, the dream log, the review, the format marker and the migration; the other modules of the directory are what it is built of,
  and `core/index.ts` is the barrel.
- `plugin/adapter.ts`, `plugin/hooks.ts` and `plugin/plan.ts` are the testable halves of the wiring: the tool contracts as data and the mapping of a call onto
  the core; the session state and the hook decisions; the plan-mode text transform. None imports the SDK, and the tests run them on plain node.
- `plugin/index.ts` is the only module that imports `@opencode/plugin`. It registers the tools, asserts the permission, installs the hooks and calls the tested
  functions. Policy stays out of it: no test loads this file.
- `plugin/migrate.ts` is the migration's command line, a wrapper over the core.

Dependencies run one way: `index.ts` imports the three modules above it; the adapter and the hooks import the core, `plan.ts` imports nothing, and the core
never names the host.

## Host facts

Observed against the opencode source and the plugin SDK of 2026-12-13 to 2026-12-18, version 2.5.1, except the bullets that name their own version;
a change of the host line re-derives them. Bullets marked Pinned are held by tests that skip without a local checkout (`OPENCODE_CHECKOUT`);
Verification says what a pin is worth.

- A local plugin is discovered from `plugins/<name>/` with no wiring in `opencode.json`, and `@opencode/plugin` resolves from the host.
- A session that carries a `parentID` is a child — a subagent. The `context` hook receives the session's toolset and may remove tools from it; the Code Mode
  catalog is built elsewhere, so the guard against a child's call is carried by the hook and by the tool's `execute` body as well.
- `ctx.session.list` validates the query on the TypeScript side: `parentID` must be a real `null` and `archived` a real boolean, not the strings the wire format
  suggests. Pinned.
- An archived session processes a synthetic message — the archive reminder is sent as one — and the message survives a restart.
- A permission rule without `resource` is dropped at config load; the kit's rule carries `"resource": "*"`.
- The built-in plan agent assigns its `instructions` wholesale and loads before user plugins: a plugin may append to the text or replace a sentence in it, never
  assign the whole. A `plan` agent in the user's `opencode.json` applies after both and wins. Pinned.
- At the boundary between turns the runner calls `experimental.idle` again: an unconditional idle reminder would loop paid turns. The idle reminder is therefore
  behind a flag, off.
- Config permission rules are appended after the plan plugin's own, and the last match wins: an `edit` allow on the vault path opens the vault to hand edits in
  plan mode as well as to the tools.
- Observed at 2.6.6. The server a plugin runs in may have no console: the background service the TUI uses by default is created detached on Windows,
  and a console program started from a console-less process gets a console window of its own unless it is created without one, which is what `windowsHide: true`
  asks for. The plugin starts processes in one place, `core/git.ts`, and every call there carries the flag; a test with a stand-in runner sees to it.
  opencode's own children carry the flag too, which is why only a plugin's spawn flashes. `opencode --standalone` gives the server a hidden console instead,
  and the same spawn shows no window there.

## A write's path

`Vault.write` enters the root's queue as its first statement, before any await, so that concurrent writes keep their call order. Inside the queue it takes the
root lock and proceeds in a fixed order:

1. the format gate, refusing every state but `fresh` and `current`;
2. the input checks — names, `kind`, `status`, `expires`, the text and its date — all before anything touches the disk, so a refusal leaves no pocket and no
   file;
3. the pocket, created only under `create: true`, with the marker landing just before it on a fresh root;
4. the file under its own lock — the header merged, the entry appended, the file replaced atomically;
5. the pocket's record, for a project pocket only.

Warnings never refuse: the entry lands and the warning names what to look at. The format read was once placed ahead of the queue — for the cosmetic gain of
which refusal comes first — and reads completing out of order reordered writes; a concurrency test caught it. The gate still answers before the input checks:
entering the queue first and reading the format inside it keeps both.

## Concurrency

Two levels arbitrate writes. In a process, `exclusive(key)` runs tasks one at a time per key. Between processes — two panes of a peer room are two plugin
instances writing one pocket — `withLock` puts a lock file beside the target, `<path>.lock`, carrying its holder's token. A holder refreshes the file's
modification time every third of the stale window; a lock older than that window belongs to a dead holder and is broken. Both the break and the release first
rename the file aside under a unique name and then judge it by the token: the rename lands for exactly one contender, so two waiters cannot both end up inside.
A holder whose lock was broken finds a foreign token and returns the file instead of removing a live lock. The defaults keep the stale window under the
patience, so the first waiter after a crash breaks the dead lock within its own wait; every waiting turn sleeps.

The lock order is always root, then file. `write`, `dream` and `migrate` take the root lock — the migration for its whole pass. A hand edit through `edit` takes
no lock: a file a hand leaves well-formed stays writable, but no dream runs during a migration.

## Pockets and the hint

A pocket is a directory. `_pocket.json` in a project pocket records binding evidence: the roots the pocket was written from, counted per day, and the remote —
written after the entry lands, so a failed record is a warning, never a failed write. The hint — "this directory looks like pocket X" — goes to the pocket with
the most days for the directory's root; a tie goes to the name first in alphabetical order. Git is a label here, never an identity: a folder without git is its
own root.

The shared pocket `global` is a role held by a reserved name, not a record: it takes no `_pocket.json`, the hint never reads one, and the review marks a record
found on it as a dead file. The role reaches an agent through words only — the marker in the start view, the paragraph in the skill.

## Views

Views are computed from the files on each call and never stored, under line limits that announce what they cut: 40 for the start view, which shows the pockets
and the shared pocket one line per topic; 200 for the view of one pocket, which shows every topic with its summary and the three most recent entries. The plugin
captures the start view once per session and returns the same text on every later call — a system prefix that shifts mid-flight drops the prompt cache. One case
recaptures it: a session whose captured view is a format notice re-reads the format on every model call, and a change — the migration done in this or in another
session — recaptures the view.

## The format marker

`_vault.json` at the root carries the layout counter, `{"format": 1}`. The counter belongs to the layout, not to the item's version: the item changes with every
wording, the format only when the layout or the meaning of the data moves. The seven states are listed in `README.md` (Vault format); the decisions behind them:

- An unmarked vault with the v1 signs counts as format 0, not as current; without them it is `unknown`. The rule assumes nothing silently.
- An empty root is `fresh`, the one exception — or a first session on a new machine would migrate nothing.
- The marker decides before emptiness: a root that holds only a foreign marker is not fresh.

The gate is `requireFormat`, one point in the core and never `index.ts`: no test loads the wiring, and policy does not go where no test looks. The raw reads —
the listings, the hint, the format read — stay ungated, because the migration's verify reads them. The notice reaches a session twice, as a line of its start
view and as a refusal at a write; a third repetition would teach the agent not to read the first two. The archive reminder is silenced on every locked state: it
would order a write the tools refuse.

## The migration

Format 0 to 1 is a mechanism of the item, not a one-off script: the plugin detects and reports, and the move runs only on the user's word, through
`vault.migrate` or the command line, both over one pass of the core. The move does not run at a session's start because:

- uneven data needs a decision, and the scan stops on it with nobody to ask in a hook;
- the tree cannot be rewritten under a lock while a dream edits files by hand;
- the swap of the live vault is the only irreversible moment.

The pass runs under the root lock, the state re-read under it:

1. a root that is not a v1 layout refuses;
2. the source is hashed;
3. the scan builds a plan — any problem ends the run with a report and nothing written;
4. the build path is inspected — a foreign tree refuses the run, and `dry` ends here, naming a half-built tree without removing it;
5. a real run removes its own half-built tree, builds the new layout into `<root>.new` and marks it;
6. the build is verified against the plan — the old INDEX lines with the new views, the bodies and `_dreams.md` byte for byte, each record and the file set with
   the plan, exactly the files it names, the marker included;
7. the source is hashed again — a changed hash, like a failed verify, removes the build and leaves the live vault untouched;
8. the swap; the report names the backup.

What the scan stops on, and the two refusals a hand clears, are in `README.md` (Migrating a script-era vault).

The swap renames twice — `<root>` to `<root>.prev-<day>`, then `<root>.new` to `<root>` — and a failed second rename returns the first. The old layout is not
removed before the new one is proven: a failure mid-build would leave the live path empty. Deleting the backup is the user's job.

Three decisions with their reason:

- `updated` of a migrated topic is the old file's modification time, truer than the INDEX line: a file edited after a dream stays marked. `README.md` draws the
  consequence for a trial copy.
- A root that is a symlink is refused: `rename` would move the link and the vault would leave its target.
- The name limit counts UTF-16 units and bytes both — 128 characters and 218 bytes in UTF-8 — so that no name passes here and fails later on a bare
  `ENAMETOOLONG`, nor leaves a lock file that can no longer be moved aside.

Refusals are outcomes rendered as text — the one exception to the error contract, by design: the migration is a report to the user's agent, and a refusal is
part of the report, not a failure of the call.

## Hooks and reminders

The start view and the reminders go to top-level sessions only — those without a `parentID`; the hooks themselves see every session. The `context` hook captures
the start view and pushes it into the system prompt, and for a child removes the vault tools from the toolset. Work is counted mechanically in `execute.after`:
one mutating call (`edit`, `write`, `patch`) or five `shell` calls pass the threshold. The reminder — one per session — fires when such a session is archived
without a write, through a synthetic message; the idle path, behind a flag, fires the first time such a session sits idle, with its own text, because on that
path nobody archives anything. A landed write — `write`, or `dream` with `done` — clears the reminder; reads and the migration do not. The subscription renews
itself after a broken transport; only the plugin's teardown ends the loop; an undelivered reminder is logged, never silent.

## Plan mode

`plan.ts` holds a pure transform: the built-in sentence banning file changes is replaced by itself plus an exception for memory writes through the tools. The
ban stays — the conflict was one of meaning, not of wording. When upstream rewrites the sentence, the transform appends its own and warns; the pin test is the
early warning.

## The dream

The brief is computed from the session rows the adapter lists natively, paged to the end — once with the archive filter, once without. A row is closed when its
listing answered archived; `time.archived` only dates it for the window since the last dream, so a session merely touched after the last dream never poses as
work, and an archived row whose archive time did not read still replays. Sessions never archived are listed separately, shown and not counted. The log
`_dreams.md` carries each dream's `source`; the brief subtracts the logged sessions and its own caller. The selection is pure, the listing is the adapter's, and
the tests assert the host's shapes of the listing.

## The error contract

`runVaultTool` labels every failure with its class — a `VaultError` a refusal, a `LockTimeout` contention, anything else an internal failure; the classes and
the next step each line carries are defined in `README.md` (Errors). The line is thrown, never rendered as a success. Two gaps are known and are in the backlog:
the child-session guard runs before the wrapper, and the migration tool renders any error escaping the core as a failure.

## Text checks

`core/text.ts` holds the names, the dates and the checks every write passes: secrets by pattern and status words by one exported list. Findings are warnings — a
secret-looking entry is written and named; the dream's log line passes the same inspection. The review follows the same rule: a finding must be certain before
it is mechanical. The `undated-entry` finding was removed after one run on the live vault flagged 33 lawful list lines in 69 files.

## Verification

- The suite is the guarantee: no typecheck runs, and a signature change travels through every caller by hand.
- Two tests pin host facts against a local checkout and skip without it. A pin is a tripwire, the live run the proof: the dream's session listing failed at its
  first live call with every test green, because the tests mocked the listing and asserted the walker's own shapes.
- `index.ts` is first exercised live. When reading it, look for a body shared by calls of different meaning: the `execute` body once marked every call as a
  write.
- A json contribution is checked by the consumer's own parser at the installed version; the kit's first one shipped without `resource` and passed every gate.
- A mechanical check proposed for the review is a hypothesis: run it on the live vault before it enters a brief.

The gaps found and deferred are in `docs/backlog.md`.
