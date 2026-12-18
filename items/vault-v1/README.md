# vault

Persistent cross-session memory for OpenCode, stored outside every repository.
A project's notes — decisions, documentation for undocumented areas, todos —
survive sessions and never enter the repository itself.

## Install

1. Copy `SKILL.md`, `README.md` and `vault.py` to
   `~/.config/opencode/skills/vault/`, and `dreaming.md` to
   `~/.config/opencode/commands/dreaming.md`.
2. Allow the resolver and the vault in `opencode.json` permissions:

   ```json
   { "action": "external_directory", "resource": "~/.config/opencode/vault/**", "effect": "allow" },
   { "action": "edit", "resource": "~/.config/opencode/vault/**", "effect": "allow" },
   { "action": "shell", "resource": "python3 *vault.py*", "effect": "allow" }
   ```

   On Windows the launcher is usually `python`; add a matching rule.
3. Recommended: a line in `~/.config/opencode/AGENTS.md` telling the agent to
   invoke the `vault` skill at the start of sessions in projects.

Python 3.10+ and git are expected; projects without git work with reduced key
precision.

## Concepts

- **Vault** — `~/.config/opencode/vault/`, one per opencode installation,
  created on first `init`. Machine-local by design: not committed, not synced.
  Its content belongs to the agent: what to keep and in what form is the agent's
  choice; the user may read it, but it is not documentation.
- **Key** — derived from the project root path: the git repository root (a
  linked worktree maps to its main checkout) or, without git, the folder
  itself. `roots` in `_paths.json` lists project-parent directories; the key is
  the path below them, so `dev/external/foo` becomes `external_foo`. Configure
  roots before the first `init` — with empty roots keys are long full-path
  forms, and later changes to roots orphan the vaults created before them.
- **Registry** — the `paths` map in `_paths.json` links non-git folders and
  readable slugs to keys, and attaches working copies to shared vaults.
- **Cluster** — several working copies of one repository share a vault;
  copy-specific state (todos, WIP notes) lives under `members/<copy>/`. `init`
  suggests joining when two projects report the same git remote.
- **Global** — `_global/` holds cross-project facts; its INDEX is read in every
  session alongside the project's.
- **Dreaming** — the periodic consolidation of the whole vault: replay the
  sessions since the last dream, reconcile, distill, forget. Started only by
  the user through the `/dreaming` command (run it in a fresh session — the
  dreamer works over the whole vault, and its work streams where you can
  watch it) or by a schedule; the dream is autonomous — it decides, acts,
  and reports, asking nothing, and sessions report dream pressure but never
  start a dream. `vault.py dream` prints the program (last dream, sessions,
  new entries, findings; sessions listed from the opencode database,
  `~/.local/share/opencode`, read-only, falling back to `opencode session
  list`) and `dream --done "summary"` stamps `_dreams.md` at the vault root —
  one dated line per dream, the newest marking the last. The dreamer's brief
  lives in the command file `commands/dreaming.md`.

## Usage

The agent protocol lives in `SKILL.md`: resolve and read at session start,
write at the end of meaningful work, `review` to prune stale entries. Dreams
start with the `/dreaming` command; run one in a fresh session. Manual use:

    python3 vault.py resolve [path]
    python3 vault.py init [path] [--key SLUG] [--member NAME]
    python3 vault.py review
    python3 vault.py dream [--done "summary"]

`--vault` or `$VAULT_DIR` overrides the storage location.
