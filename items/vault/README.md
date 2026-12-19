# vault

The agent's own cross-session memory for OpenCode: pockets of plain Markdown topic files stored outside every repository, read and written through plugin tools.
The start view arrives in every top-level session by itself; a session that did meaningful work and closed without writing gets one reminder. This item needs
the opencode v2 plugin API; `vault-v1` in the kit is the same capability for machines on the opencode v1 line. The agent protocol lives in `SKILL.md`; the six
tools — `vault.read`, `vault.search`, `vault.write`, `vault.review`, `vault.dream`, `vault.migrate` — run inside opencode sessions, and the migration also has a
command line of its own.

## Installed files

- `SKILL.md` → `skills/vault/SKILL.md` — the contract the agent loads before writing
- `README.md` → `skills/vault/README.md` — this file
- `dreaming.md` → `commands/dreaming.md` — the `/dreaming` command brief
- `plugin/core` → `plugins/vault/core` — the core: pockets, headers, views, search, review, dream, the format marker, the migration
- `plugin/index.ts` → `plugins/vault/index.ts` — the plugin entry: wires the adapter, the hooks and the plugin SDK
- `plugin/adapter.ts` → `plugins/vault/adapter.ts` — the tool definitions and the mapping onto the core
- `plugin/hooks.ts` → `plugins/vault/hooks.ts` — the start view, the subagent tool removal, the archive reminder, the event subscription loop
- `plugin/plan.ts` → `plugins/vault/plan.ts` — the plan-mode exception
- `plugin/migrate.ts` → `plugins/vault/migrate.ts` — the migration's command line: a wrapper over the core, runs on plain node
- `permissions.json` → `opencode.json` — the `memory → allow` element in the `permissions` array

The plugin directory is discovered automatically; `@opencode/plugin` resolves from the host and no `node_modules` is needed. The test suite is not installed —
run it from the item's directory in the kit checkout.

## Permissions

- The `write`, `dream` and `migrate` tools assert the `memory` action. Allow it — the kit adds the element below to `opencode.json` as a json contribution:

  ```json
  { "action": "memory", "resource": "*", "effect": "allow" }
  ```

- The `external_directory` and `edit` rules on the vault path stay: the dream reshapes topic files by hand, not through a tool.

  ```json
  { "action": "external_directory", "resource": "~/.config/opencode/vault/**", "effect": "allow" },
  { "action": "edit", "resource": "~/.config/opencode/vault/**", "effect": "allow" }
  ```

- When `vault-v1` is retired, delete its two shell rules by hand — `python3 *vault.py*` and `python *vault.py*`: nothing in this item runs the script.

## Storage

The vault lives at `~/.config/opencode/vault`, one directory per pocket, and is machine-local by design: not committed, not synced. There is no `INDEX.md` and
no registry — the views are computed, pockets are directories, topics are files. A `_vault.json` marker at the root carries the layout counter — the format the
plugin reads and writes. `$VAULT_DIR` moves the root: point a whole opencode instance at another vault this way, for instance at a copy when trying the plugin
out.

The shared pocket `global` is every project's and takes no `_pocket.json`: a pocket record is binding evidence for a project pocket alone. A record found on
the shared pocket — the writer never makes one — is a dead file: the review marks it, a hand removes it.

## Vault format

The marker decides what the vault will take. Only a `fresh` or a `current` vault writes; in every other state the start view shows a format notice instead of
pockets, every vault tool but `vault.migrate` refuses with the same notice, and the notice's standing instruction is: tell the user. The states, in the plugin's
own words:

- `fresh` — no vault yet, or an empty root: writable, and the first write marks it.
- `current` — the marker names the format this plugin writes: everything open.
- `legacy` — a v1 layout — `_paths.json` at the root, or `INDEX.md` in a pocket — with no marker: format 0, closed until migrated.
- `older` — the marker is behind this plugin's format: closed until migrated.
- `newer` — the marker is ahead of it: closed until the item is updated; never edit the marker by hand.
- `unknown` — a populated root with no marker and no v1 signs, or a marker that will not read: closed. The path may not be a vault at all — `$VAULT_DIR` points
  wherever it points; the user looks and decides. Writing the missing marker is one repair, emptying the root the other — and the emptying waits for the user's
  confirmation that nothing of theirs is in it.
- `interrupted` — the vault path holds nothing while a `<root>.prev-<day>` backup sits beside it: the last migration stopped between its two renames; closed
  until the backup is renamed back by hand.

## Migrating a script-era vault

`vault.migrate` converts a v1 vault — per-pocket `INDEX.md` and `memory`/`todo`/`docs`, a registry at the root — into the flat layout the plugin reads, and the
same pass is available as a command line for runs outside a session; both drive one core. The migration runs on the user's word, like a dream. The command line
and the test suite run on plain node — a runtime that strips TypeScript types by default: Node 23.6 or newer, or Bun. Three commands; `<path to migrate.ts>` is
the file's path — `plugin/migrate.ts` in the item, `~/.config/opencode/plugins/vault/migrate.ts` in the installed copy:

    node <path to migrate.ts> --dry-run              # report only, nothing written
    node <path to migrate.ts>                        # migrate in place, a backup kept beside
    node <path to migrate.ts> --verify <old> <new>   # old INDEX lines vs the new vault

The file ships in the installed copy, so the migration is reachable without the kit checkout.

Without `--root <dir>` the root is `$VAULT_DIR`, else under the opencode config. The migration takes the root lock for the whole pass and reads the source only
— every run hashes it before and after to prove that. It stops with a report and nothing written when the v1 vault does not match its own INDEX; one stop has
its own name: two INDEX lines on one topic. The v1 protocol lets a topic carry two lines — two events between dreams — and the migration refuses to choose one
of them for the summary; merge the lines in the INDEX by hand, then run again. A clean scan is built beside the vault into `<root>.new`, verified line by line
and byte for byte against the old INDEX, then swapped in: the old layout moves aside as `<root>.prev-<day>`, and the report names it — deleting a backup is the
user's job. Pockets keep their names; `_global` becomes `global`. A v1 pocket literally named `global` — no `_global` beside it — lands in the shared role: its
entries migrate intact, its remote and seeds are not carried; the collision of both `_global` and `global` stays a refusal. A copy taken for a trial keeps its
dates only if taken with them — `cp -a`: a migrated topic's `updated` header is the old file's mtime, and a copy taken without them dates every topic with the
day of the copying.

Two refusals are cleared by hand. The backup's name for today is taken — an earlier run today left its `<root>.prev-<day>`: delete or move it, then run again. A
full `<root>.new` carries no build marker — a run stopped between the verify and the swap: remove it by hand if it is yours, since the run removes only its own
half-built trees.

Two v1 shapes are refused by name and carried by no run: a `members/` directory in a pocket — the layout of a second working copy, `members/<copy>/…` — and an
`areas/` directory under a pocket's `docs/` — the monorepo layout, `docs/areas/<name>/`. Both stop the scan with that name in the report; whether their content
moves into the flat layout is a manual decision, made on the user's word.

The migration moves the data only. Two script-era leftovers in the target are removed by hand, once, and nothing replaces them: the `### Vault` paragraph in
`AGENTS.md`, whose work the start view and the skill's description now carry, and the resolver's two shell rules named under Permissions.

## Reminders

The archive reminder is always on: when a top-level session that did meaningful work is archived without a single write, one synthetic message asks it to save
what it learned. The idle reminder — off by default — fires that same one reminder earlier, the first time the session sits idle after such work:

```jsonc
"plugins": [{ "package": "./plugins/vault", "options": { "idleReminder": true } }]
```

An explicit entry for the same directory takes the place of the discovered one, so the plugin still loads once and receives its options. On a locked format
neither fires — there is nothing to write into.

## Errors

A failure line is written for the session that has not loaded the skill: it names the class first, then the fault, and — where the call cannot fix itself — the
next step, naming who acts. A refusal (`vault write — refused: …`) is the call's own fault, and the fix belongs to the message: an unknown pocket is answered
with the pockets that exist, the closest spelling, and the way to make one; a locked format tells the session to bring the state to the user and start nothing.
Contention (`— busy: …`) is no one's fault: the line itself ends with the remedy — retry the same call unchanged. An internal failure (`— internal failure: …`)
is the tool's or the host's: the line ends by sending the session to the user, not into a retry. The original error rides along as the cause. Refusals travel as
errors, never as successful text — a write that did not land must not read as one that did. The migration is the one exception, by design: its refusals are
outcomes and come back as text.

## Types and tests

The plugin is plain TypeScript with no build step — opencode strips the types when it loads the files. The sources carry no typecheck gate (no `tsc` runs on
this setup), so the guarantee of record is the test suite: concurrency flows, refusals, header roundtrips. Run from this item's directory:

    node --test plugin/tests/

Two tests pin against a local opencode checkout and skip without it: the built-in plan instruction, and the session-list query dialect the dream's session walk
speaks. Set `OPENCODE_CHECKOUT` to the checkout to include them.
