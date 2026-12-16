# vault

The agent's own cross-session memory for OpenCode: pockets of plain Markdown topic files stored outside every repository, read and written through plugin tools. The start view arrives in every top-level session by itself; a session that did meaningful work and closed without writing gets one nudge. This item is the opencode-v2 variant; the `vault` item is the opencode-v1 variant of the same capability. The agent protocol lives in `SKILL.md`; the five tools — `vault.read`, `vault.search`, `vault.write`, `vault.review`, `vault.dream` — run inside opencode sessions, and there is no standalone command line.

## Installed files

- `SKILL.md` → `skills/vault/SKILL.md` — the contract the agent loads before
  writing
- `README.md` → `skills/vault/README.md` — this file
- `dreaming.md` → `commands/dreaming.md` — the `/dreaming` command brief
- `plugin/core` → `plugins/vault/core` — the core: pockets, headers, views,
  search, review, dream
- `plugin/index.ts` → `plugins/vault/index.ts` — the plugin entry: wires the
  adapter, the hooks and the plugin SDK
- `plugin/adapter.ts` → `plugins/vault/adapter.ts` — the tool definitions and
  the mapping onto the core
- `plugin/hooks.ts` → `plugins/vault/hooks.ts` — the start view, the subagent
  tool carve-out, the archive nudge
- `plugin/plan.ts` → `plugins/vault/plan.ts` — the plan-mode carve-out
- `permissions.json` → `opencode.json` — the `memory → allow` element in the
  `permissions` array

The plugin directory is discovered automatically; `@opencode/plugin` resolves from the host and no `node_modules` is needed. `migrate.ts` and the test suite are not installed — run them from the item's directory in the kit checkout.

## Permissions

- The `write` and `dream` tools assert the `memory` action. Allow it — the
  kit adds the element below to `opencode.json` as a json contribution; by
  hand, add it to the `permissions` array:

  ```json
  { "action": "memory", "effect": "allow" }
  ```

- The `external_directory` and `edit` rules on the vault path stay: the dream
  reshapes topic files by hand, not through a tool.

  ```json
  { "action": "external_directory", "resource": "~/.config/opencode/vault/**", "effect": "allow" },
  { "action": "edit", "resource": "~/.config/opencode/vault/**", "effect": "allow" }
  ```

- When the script variant is retired, delete its two shell rules by hand —
  `python3 *vault.py*` and `python *vault.py*`: nothing in v2 runs the
  script.

## Recommended agent note

A `### Vault` paragraph in the global `AGENTS.md`, replacing the script-era one:

```markdown
### Vault

The vault plugin keeps the agent's cross-session memory under
`~/.config/opencode/vault`. The start view arrives in every top-level
session by itself — nothing to resolve. Load the `vault` skill before
the first `vault.write` of a session and again before finishing
meaningful work.
```

## Storage

The vault lives at `~/.config/opencode/vault`, one directory per pocket, and is machine-local by design: not committed, not synced. There is no `INDEX.md` and no registry — the views are computed, pockets are directories, topics are files. `$VAULT_DIR` moves the root: point a whole opencode instance at another vault this way, for instance at a copy when trying the plugin out.

## Migrating a script-era vault

`migrate.ts` in this item converts a v1 vault — per-pocket `INDEX.md` and `memory`/`todo`/`docs`, a registry at the root — into the flat layout the plugin reads. Both this script and the test suite run on plain node — a runtime that strips TypeScript types by default: Node 23.6 or newer, or Bun. Run from this item's directory:

    node migrate.ts <source> --dry-run         # report only, nothing written
    node migrate.ts <source> <destination>     # write into a fresh directory
    node migrate.ts --verify <source> <dest>   # old INDEX lines vs new views

The source is only ever read — every run hashes it before and after to prove it. The write goes to a directory that does not exist yet or is empty, and the run stops with a report and writes nothing when the v1 vault does not match its own INDEX. Pockets keep their names; `_global` becomes `global`. Moving the migrated copy into place is done by hand.

## Nudges

The archive nudge is always on: when a top-level session that did meaningful work is archived without a single write, one synthetic message asks it to save what it learned. The idle nudge — off by default — fires that same one nudge earlier, the first time the session sits idle after such work:

```jsonc
"plugins": [{ "package": "./plugins/vault", "options": { "idleNudge": true } }]
```

An explicit entry for the same directory takes the place of the discovered one, so the plugin still loads once and receives its options.

## Types and tests

The plugin is plain TypeScript with no build step — opencode strips the types when it loads the files. The sources carry no typecheck gate (no `tsc` runs on this setup), so the guarantee of record is the test suite: concurrency flows, refusals, header roundtrips. Run from this item's directory:

    node --test plugin/tests/

One test pins the built-in plan instruction against a local opencode checkout and skips without it; set `OPENCODE_CHECKOUT` to the checkout to include it.
