# 2026-12-14-tasks-vault-port.md

**Status:** Archived

## Context

Recorded on 2026-12-19, after the fact, from the work order the lead kept in the agent's vault and from its review entries; the work ran from 2026-12-14 to
2026-12-16 on the branch `vault-v2`. The room had a lead and a worker: the lead decomposed, reviewed every commit and accepted; the worker wrote and committed,
a fresh session per task; a review finding went back as the next brief, and its fix landed as a commit on top.

The port turned vault from a skill with a Python resolver into a plugin with tools. One division of labor held through all eight tasks: the skill carries the
contract — when to read, what and where to write, the shape of an entry, the owner's stance — and the tools carry the mechanics, selecting no fact: the start
view is computed from what the agent wrote, and which of it matters is the agent's own decision.

Decisions taken before the first task:

- A new item `vault-v2` at 0.1.0 beside the script-era `vault`, after the precedent of the done pair: the kit's rules ask for one item per variant, and on a
  machine with opencode v1 the old item had to keep working. Revised on 2026-12-18, when the plugin took the bare id `vault` at 0.7.0 and the script item became
  `vault-v1`.
- The idle reminder stays behind a flag, off. At the boundary between turns the runner calls the idle hook again, so an unconditional reminder would loop paid
  turns; the moment is poor as well — a session goes idle after every answer, and the reminder would arrive ahead of the user's next message.
- `memory → allow` goes into `opencode.json` as the kit's first json contribution. Without the rule, the archive reminder in a session the user never opened
  would hang a question nobody sees.
- No CHANGELOG: a new item at 0.1.0 has no history to log.

Three permissions gated the live configuration, each on the user's explicit word: G1, an installation into the live config; G2, replacing the live vault with
the migrated copy; G3, edits to the files of the config repository. On 2026-12-16 the user ordered the change: tasks 7 and 8 to completion first, leaving a
finished item that is ready to apply and not applied, with the smoke test and the permissions to install after. The permissions closed on 2026-12-18;
`archive/2026-12-18-tasks-vault-landing.md` records how.

---

### TASK-01 `core`
**Description:** A TypeScript core under `plugin/`, importing nothing from the plugin SDK:

- pockets; the header of a topic file; dated entries; the views — the start view and the view of one pocket; text search;
- the pocket hint over a weighted set of git roots; the `kind`/`expires`/`status` rules on a file;
- the refusals — an unknown pocket answered with the pockets that exist and the nearest names, a `kind` that does not match the file's — and `create` after the
  text checks, so a refused call leaves no empty pocket;
- the secret and status-word warnings; the atomic write — a temporary file and a rename — behind a lock file shared between processes, because two panes of a
  peer room are two plugin instances writing one pocket.

Tests run on `node --test`, concurrency flows included; the port source is the repository copy of the resolver, the installed one being older.

Decisions that held for the rest of the port:

- The flat layout `<pocket>/<topic>.md`: the kind is a property of the file, a directory per kind would repeat it, and the migration flattens `memory/`, `todo/`
  and `docs/` accordingly.
- The remote is written to the pocket's record together with the roots, opportunistically, since the review has no other source for duplicate candidates.
- A folder without git is its own root — otherwise a sandbox and a hidden configuration directory are never hinted.
- The status words sit in one exported list, the skill's four words first.

The core began as a draft written before the room settled on a single writer; the worker took it as a draft. No `tsc` ran on the machine and none could be
installed from the network: the types are stripped at runtime, the tests are the guarantee, and the README says so. The fallback of `decodeScalar` for a broken
double quote was fixed — it could return an empty string instead of `undefined`.
**Definition of done:** `node --test` is green from the item's directory; no module of the core imports `@opencode/plugin`.
**Status:** Done

### TASK-02 `plugin-adapter`
**Description:** `index.ts` with `Plugin.define`, registering `read`, `search` and `write` through `ctx.tool.transform` in the `vault` namespace, available from
Code Mode; the `memory` action asserted by `write` and `dream` only; the description of `write` carrying the hard rules of form, because a rule reaches a
session that may not have loaded the skill; a top-level session recognized by an empty `parentID`; the pocket hint taken from the git root of the session's
directory.
**Definition of done:** The code reviewed by the lead; the smoke load in opencode waited for permission G1 and happened at the live installation on 2026-12-18,
when the tools appeared in an open session without a reload.
**Status:** Done

### TASK-03 `hooks`
**Description:** The `context` hook puts the start view into the system prompt of top-level sessions only, captured once for the session, with the shared
pocket's part under a limit of 30–40 lines; the vault tools are removed from the toolset of child sessions — those with a `parentID`. A subscription to
`session.archived` sends one reminder through `ctx.session.synthetic` when the session state is `{wrote: false, reminded: false}` and a mechanical threshold of
meaningful work is met: a counter in `tool.hook("execute.after")` — one mutating call (`edit`, `write` or `patch`) or at least five `shell` calls. The idle
reminder is wired behind a flag, off, as the Context decided.

A defect of this task surfaced at TASK-05: the shared `execute` body marked the session as having written after every vault call, reads included, so the
reminder never came after a read. TASK-05's review round fixed it with `marksAsWrite` in the adapter, tested over every tool.
**Definition of done:** A smoke test in an installed opencode: the start view present for a top-level session and absent for a subagent; `/done` after edits
without a write gives exactly one reminder, after a write none. The smoke test was never run as written: on 2026-12-18 the user chose the permanent installation
directly, without a smoke test on a copy. The start view was seen in a top-level session; the removal of the tools from subagents and the reminder were not
exercised.
**Status:** Done

### TASK-04 `plan-mode`
**Description:** An agent transform replaces, sentence for sentence, the plan agent's built-in file ban: the ban stands, and a memory write through the vault
tools is named as no file modification. When the sentence is not found, the transform falls back to appending its own sentence and warns in the log — the
instruction is the host's; a plugin may append to it or replace a sentence in it, never assign the whole. The conflict was one of meaning, not of wording: the
built-in sentence forbids creating records unasked, while plan mode's own rule sends notes and decisions to the vault.

A pure function does the replacement, tested. A second test pins the built-in sentence against a local opencode checkout through `OPENCODE_CHECKOUT` and skips
without it: a rewording upstream must fail loudly, and the transform then falls back.
**Definition of done:** Tests green; in a plan-mode session the plan agent's instruction carries the replacement. Observed on 2026-12-19 in a live plan-mode
session.
**Status:** Done

### TASK-05 `review-and-dream`
**Description:** `vault.review` asserts nothing and marks what a machine can see: expired todos; duplicate pockets — the same remote, or a name that prefixes
another's, read from the pockets' records; files disagreeing with their representation — a topic without a summary, a file whose header will not parse, a `todo`
without `expires`; views over their limits. `vault.dream` asserts `memory` in both its forms: without `done` it prints the dream's brief; with `done` it appends
a line to `_dreams.md` at the vault root — the standing format plus `source`, the dreaming session's id.

The selection is pure over session rows the adapter lists natively through `ctx.session.list`, paged to the end — without `limit` the newest fifty arrive.
Sessions closed since the last dream count by `time.archived`, because archiving is the one "closed" signal and a session merely touched never poses as work;
sessions still open are listed separately, the decision left to the dream agent; the dream's own sessions are subtracted by the `source` ids of the log. Without
a log every session is listed: the first dream is the full cleanup. `dreaming.md` is rewritten on the tools.

Review round, commits on top: the `undated-entry` finding was removed — on the live vault it flagged 33 lawful list lines in 69 files, and mechanics cannot tell
a forgotten date from a list bullet; `wrote` is set only by the writers, through `marksAsWrite` — the defect of TASK-03; step 6 of `dreaming.md` was made to say
that the entry is mandatory.
**Definition of done:** `review` on the live vault, read-only, matches a manual check — met with 12 findings, six INDEX files each without a header and without
a summary, all confirmed against the files; the dream's selection leaves out the three phantom sessions its tests describe (`plugin/tests/dream.test.ts`): a
session archived before the window and merely viewed since, the previous dream's own session, and the dreaming session itself.
**Status:** Done

### TASK-06 `migration-script`
**Description:** `migrate.ts` at the item's root, run by node and importing the core: names checked through `nameProblem`, the header built only by the core's
frontmatter serializer, so the tools read it back. Three modes: `--dry-run` writes nothing and prints a report; a write always goes to a new or empty
destination and never touches the source; `--verify <old> <new>` sets the old INDEX lines against the new views.

What it did to a v1 vault: a vault directory becomes a pocket of the same name, `_global` becomes `global`; `memory/`, `todo/` and `docs/` flatten into
`<pocket>/<topic>.md`; `INDEX.md`, `vault.json` and `_paths.json` are not carried; `_dreams.md` is copied as is. The header: `scope`, `topic` and `kind` from
the old subdirectory; `summary` — the INDEX line's text between the date and the pointer to the file; an old todo frontmatter (`expires`, `source`) carried
over, `source` never invented; `created` omitted; `updated` — the old file's modification time, truer than the INDEX line, since a file edited after a dream
stays marked. The body byte for byte. The pocket's record: the remote from `vault.json`, and roots seeded from the registry's registrations.

The script stopped with a report in every mode, writing nothing: an INDEX line without a file; a file without a line; two lines on one topic — the live shared
vault carried one, and the lead merged the lines before the first clean dry run; one topic name in two subdirectories of a pocket; an invalid name; an unknown
file or subdirectory; a `todo` without `expires`. Two stops beyond that list were accepted in review — frontmatter on a memory or docs file, and todo header
keys beyond `expires` and `source`: both guard against silent text loss. The script was superseded on 2026-12-17 by the migration in the core, which kept its
scan rules — `archive/2026-12-17-tasks-vault-format-migration.md`.
**Definition of done:** The first dry run stops exactly on the duplicate line; after the INDEX fix, a clean dry run; the copy written to a staging directory
outside the live root — inside it, the pocket listing would have taken it for a pocket; `--verify` reproduces every old INDEX line in the new view; the source's
hashes are equal before and after; tests on a v1 fixture cover the success and every stop. Met with 68 files and 68 lines, verified 68 of 68; the lead checked
the copy independently with the core: bodies byte for byte, seven pockets, every topic with a `summary` and an `updated`.
**Status:** Done

### TASK-07 `skill-readme-permissions`
**Description:** `SKILL.md` as the contract, not the mechanics: the owner's stance in the first paragraph — the agent's store, knowledge for its next self, the
user a guest; the start view arrives by itself; the skill loads before the first write and before closing meaningful work; a pocket is read in full when a line
matters; search instead of grep; the two moments of writing; routing by fate — `memory` kept, `docs` maintained, `todo` removed on `expires`, a draft marked
`status: draft`; `global` for what holds regardless of project; the pocket chosen by name, `create: true` only deliberately; the rules of form; plan mode —
memory through the tools is allowed; only the user starts a dream. The resolver's vocabulary retired with it: `resolve`, `init`, `--key`, `--member`, roots,
INDEX, members.

`README.md`: what the item is and what it installs; `memory → allow`; the `external_directory` and `edit` rules on the vault path — the dream reshapes topic
files by hand; the migration in three steps; `VAULT_DIR`; the idle flag; an honest note on types: no `tsc` on the machine, the types stripped at runtime, the
tests the guarantee, and how to run them. Drafts for G3 waited in the README for the user's review: a `### Vault` paragraph for AGENTS.md, the `memory → allow`
element for `opencode.json`, and the resolver's two shell rules to be removed by hand.

Review round, commits on top: the start view arrives in top-level sessions only, not in every session; the runtime named for the migration and the tests — node
with type stripping by default, 23.6 or newer, or Bun; the README reflowed to one line per paragraph, as the writing skill asks — undone two days later by the
kit's restyle to the line limit.
**Definition of done:** The texts pass the lead's review; the drafts apply after G3. The drafts closed otherwise on 2026-12-18: the paragraph was dropped from
the item in 0.7.1 and never applied — `archive/2026-12-18-tasks-vault-landing.md`.
**Status:** Done

### TASK-08 `kit-item`
**Description:** `item.yaml` for `vault-v2`: 0.1.0, the tags `[skill, plugin, opencode-v2]`, no variables; contributions to the same targets as the script-era
`vault` — `skills/vault/SKILL.md`, `skills/vault/README.md`, `commands/dreaming.md` — so the two variants exclude each other through ownership; the plugin's
files without its tests; and the kit's first json contribution, `permissions.json` into `opencode.json` with the `memory → allow` element in the `permissions`
array — which put `opencode.json` into the kit's `shared` list. The migration script was not installed at this point: the README said to run it from the kit
checkout. The old `vault` was marked in `item.yaml` as the v1 variant, with a patch bump to 0.6.1 — content and version change together. The README's list of
installed files equals `item.yaml`.

Readiness without installing, by the penates skill: `penates show` — the item read, the contributions in place; `penates install --dry-run` — the expected
ownership refusal naming `vault`, since three shared files belonged to the installed script item. The plan did not reach the plugin's files or the json
contribution; a real apply shows them, after v1 is removed.
**Definition of done:** `show` is clean; the dry run gives a plan or the expected ownership refusal; the tests are green. Met with the refusal. The lead's final
check of the branch read all eleven commits from main, the core line by line, and ran an install set built in a temporary directory — nineteen files without the
tests: write, read, the start view, review and search worked from the installed layout; 130 tests, 129 green, one skipped. Three nits landed as one commit on
top.
**Status:** Done
