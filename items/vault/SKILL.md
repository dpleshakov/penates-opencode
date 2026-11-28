---
name: vault
description: >-
  Persistent cross-session memory for projects, stored outside every
  repository. Use at the start of any session that touches a project or a
  folder with real work, and again before finishing meaningful work to save
  decisions, documentation and todos. Also use to initialize or link vaults
  and to review them for stale entries.
metadata:
  author: Dmitry Pleshakov
  requires: [python3]
---

Cross-session project memory lives in the vault — a folder outside every repository,
keyed by project path. The resolver does the bookkeeping (keys, path registry, shared
vaults for repo copies); the agent only reads and writes markdown.

Resolver: `vault.py` in this skill's base directory, run with Python 3 as
`python3 <skill-dir>/vault.py <subcommand> [args]` (on Windows the launcher is
usually `python`). Subcommands: `resolve`, `init`, `review`.

The vault lives at `~/.config/opencode/vault` (override: `--vault` or `$VAULT_DIR`);
each opencode installation keeps its own.

## Read — session start

Run `resolve`. Then:

- Read every INDEX.md listed under `read:`. One line per entry there; open the topic
  file a line points to when that entry matters, not upfront.
- `found: no` — no vault yet. Do nothing unless the session turns into real work here.
- In a monorepo, also check `docs/` and `areas/<part>/` of the resolved vault when
  working on a specific part.

## Write — two moments only

Save at the end of a meaningful work chunk, and when a durable non-obvious fact appears
mid-session. Route by the paths printed under `write:`:

- decisions, corrections, project facts → `memory/`, one topic file per theme
- documentation written for an undocumented area → `docs/`, or `areas/<name>/` in a
  monorepo
- todos → `todo/`; when `member:` is set, copy-specific todos go to `todo-copy` and
  project-wide ones to `todo-shared`
- preferences and machine facts valid across projects → `global`

Rules:

- Never store what the code or `git log` shows at a glance. Never store secrets.
- Every entry starts with `YYYY-MM-DD`; INDEX.md holds one line per entry pointing at
  the topic file. Keep every INDEX.md under 200 lines: merge stale lines into topic
  files instead of growing the index.
- Todo files carry frontmatter `expires: YYYY-MM-DD`.

## Initialize and link

`init [--key SLUG] [--member NAME] [path]` creates the vault for the resolved project;
`path` defaults to the current directory. Without `--key` the key is derived from the
path.

- Register a readable name for a project: `init --key SLUG`.
- Keys derive from the path below the `roots` listed in the vault's `_paths.json`.
  When no roots are configured, ask the user for project-parent directories and
  record them there before creating further vaults; otherwise keys are long
  full-path forms.
- Second working copy of the same repo: one shared vault, per-copy state under
  `members/<copy>/`. Attach the copy with `init --key <shared-key> --member <copy>`.
- When `init` reports the same remote as another vault, ask the user whether to attach
  to that vault instead of creating a new one.

## Review

`review` lists expired todos, todos without `expires`, indexes over 200 lines, dead
registry paths and duplicate remotes. Run it when the user asks or when a vault feels
stale, then apply the fixes it points at.
