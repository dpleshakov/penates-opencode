---
name: vault
description: >-
  Persistent cross-session memory for projects, stored outside every
  repository. Use at the start of any session that touches a project or a
  folder with real work, and again before finishing meaningful work to save
  decisions, documentation and todos. Also use to initialize or link vaults,
  to review them for stale entries, and to dream — replay recent sessions
  and consolidate the memory — when asked, when dream pressure builds, or on
  a schedule.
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
usually `python`). Subcommands: `resolve`, `init`, `review`, `dream`.

The vault lives at `~/.config/opencode/vault` (override: `--vault` or `$VAULT_DIR`);
each opencode installation keeps its own.

## Read — session start

Run `resolve`. Then:

- Read every INDEX.md listed under `read:`. One line per entry there; open the topic
  file a line points to when that entry matters, not upfront.
- `found: no` — no vault yet. Do nothing unless the session turns into real work here.
- In a monorepo, also check `docs/` and `areas/<part>/` of the resolved vault when
  working on a specific part.
- `resolve` prints a `dream:` line when unconsolidated sessions have accumulated
  since the last dream — propose dreaming when it grows.

## Write — two moments only

Save at the end of a meaningful work chunk, and when a durable non-obvious fact appears
mid-session — a hurried entry may be rough, the next dream shapes it. Route by the paths
printed under `write:`:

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
- Every event entry starts with `YYYY-MM-DD`; INDEX.md holds one line per entry, worded as
  the event, pointing at the topic file. A topic file may open with an undated core — the
  distilled knowledge it carries, version-pinned where it describes an external system —
  above the dated events; its index line is then worded as what the file knows, dated by
  the dream that last rewrote it.
- A fact that contradicts an earlier entry replaces it: rewrite the old entry or mark
  it superseded in place. A contradiction appended below old text leaves the old text
  reading as truth.
- When an event's outcome becomes canonical — merged, released, documented in the
  repository — shrink its topic file to what the repository cannot carry: the core —
  non-obvious mechanics, rejected alternatives, reasons — and reword its index line from
  the event to what the file now knows.
- Keep every INDEX.md under 200 lines; the mechanism is distillation — dropping lines
  whose events turned canonical — never merging stale lines into topic files.
- Todo files carry frontmatter `expires: YYYY-MM-DD`.

## Dreaming

Dreaming consolidates the vault the way sleep consolidates memory: a periodic pass —
asked for, pressure-triggered, or scheduled — that replays the sessions since the last
dream and rewrites the memory. Its phases: replay, reconcile, distill, forget.

`vault.py dream` prints the program: the last dream's date, the top-level sessions since
it (read from the opencode database), new index entries, and review findings. When
session listing is unavailable, fall back to `opencode session list` from the project
directories. Run the dream in a fresh session where possible: the dreamer reads the
vault cold, the way the next working session will, and so keeps it readable for that
reader.

1. **Replay.** Walk the listed sessions in order. For each: what durable thing happened?
   Missing from memory — write it. Present as in-flight status — rewrite it as an event.
   Deep-read (`opencode session export <id>`) only where the vault seems to miss what
   the title and size promise; skim the rest.
2. **Reconcile.** Walk every vault in the root. Contradictions supersede in place;
   overlapping entries merge; porridge — many entries competing for one meaning —
   collapses into one; a lesson carried by both a project vault and `_global` merges
   into the wider one. Check reality where truth is checkable: is the branch merged,
   is the version released.
3. **Distill.** What turned canonical shrinks to gist. The shape of a topic file after
   dreaming: the core first — what is now known, undated, version-pinned where it
   describes an external system — then the dated events below it.
4. **Forget.** An index line not re-dated by the last dream either matters — rewrite it
   — or is noise — delete it; several dreams of neglect settle the question. An expired
   todo: confirm or bury. A dream that only adds is not a dream — end at the same mass
   or lighter.
5. **Report.** Stamp the log: `vault.py dream --done "what the dream did"` — one dated
   line into `_dreams.md` at the vault root; the newest line marks the last dream.

Dreams touch only the vault, never repositories or instruction files. Without a dream
log, `dream` lists every session on record: the first dream is the full cleanup of the
accumulated vault.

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
