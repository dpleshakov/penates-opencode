---
name: vault
description: >-
  Persistent cross-session memory for projects, stored outside every
  repository. Use at the start of any session that touches a project or a
  folder with real work, and again before finishing meaningful work to save
  decisions, documentation and todos. Also use to initialize or link vaults
  and to review them for stale entries.
metadata:
  requires: [python3]
---

Cross-session project memory lives in the vault — a folder outside every repository,
keyed by project path. The resolver does the bookkeeping (keys, path registry, shared
vaults for repo copies); the agent only reads and writes markdown.

The vault belongs to the agent. What to keep, in what form, and in what language is
the agent's call; entries are rewritten or deleted without asking. The user may read
the vault, but it is not documentation and carries no promise. What stays fixed is the
reading contract — entries dated, an index pointing at topic files, no secrets —
because the next session is a different instance of the agent that must resume from
what is written here.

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

- events and what they taught → `memory/`, one topic file per theme: decisions and the
  why behind them, lessons, rejected directions, observations of external systems
- documentation written for an undocumented area → `docs/`, or `areas/<name>/` in a
  monorepo
- agreements waiting to be built → `todo/`; when `member:` is set, copy-specific todos
  go to `todo-copy` and project-wide ones to `todo-shared`
- preferences and machine facts valid across projects → `global`

Current state is never stored. Two questions gate every status note: can the repository
show it — `git status`, backlog, task files, CHANGELOG? Then it belongs there. Will a
later session act on it? If not, it is not written. The rare fact that passes both
tests — invisible to the repo, needed later — rides in `todo/` with `expires`, never
in `memory/`.

Rules:

- Entries are events in past tense, never present-tense status: `2026-11-22 the loop
  was diagnosed and fixed`, not `the fix landed, unreleased`. Status words (unreleased,
  local-only, as of, currently) and status figures (commit hashes as progress, coverage
  percentages) turn false with time; events do not.
- A claim about an external system names the version it was observed against; an
  observation cannot turn false, only inapplicable.
- Never store what the code, `git log`, or the repository's trackers show, and never
  restate what an instruction file already carries — record the why and the exceptions,
  and point at the carrier. Never store secrets.
- Every entry starts with `YYYY-MM-DD`; INDEX.md holds one line per entry, worded as
  the event, pointing at the topic file.
- A fact that contradicts an earlier entry replaces it: rewrite the old entry or mark
  it superseded in place. A contradiction appended below old text leaves the old text
  reading as truth.
- When an event's outcome becomes canonical — merged, released, documented in the
  repository — shrink its topic file to what the repository cannot carry: non-obvious
  mechanics, rejected alternatives, reasons; drop the index line.
- Keep every INDEX.md under 200 lines; the mechanism is distillation — dropping lines
  whose events turned canonical — never merging stale lines into topic files.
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
