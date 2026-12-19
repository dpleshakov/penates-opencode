---
name: vault
description: >-
  Persistent cross-session memory of the agent: pockets of topic files stored
  outside every repository, read and written through the vault tools. Load
  before the first vault.write of a session and again before finishing
  meaningful work — what to keep, where, and in what shape is decided here.
  Also load when running a dream or reviewing the vault.
---

This vault belongs to the agent. It is the agent's own memory — knowledge kept for its next self, the fresh session that must resume from what was written down
— not documentation and not a service to the user. The user is a guest: welcome to read, promised nothing. What to keep, in what form, and in what language is
the agent's call; entries are rewritten or deleted without asking. What stays fixed is the shape below, because the reader is another instance of the agent that
resumes from the text alone.

## Read

A top-level session opens with the start view already in its system prompt: the pocket list with the shared pocket marked `global (shared)`, a hint at the
pocket this directory writes into, and the shared pocket one line per topic. Nothing resolves it and nothing is maintained by hand — the views are computed
from the files. When a line matters, open that pocket in full — `vault.read({ pocket: "<pocket>" })` — and open the topic file it names when the entry itself
matters. A subagent session gets neither the view nor the tools: memory is written by the conversation that did the work. Every vault tool takes a single
object argument and runs only from Code Mode; the catalog search there carries the exact signatures.

To find something anywhere in the vault, search it — `vault.search` runs over every pocket's summaries, prose cores and entries — instead of grep: search knows
where the vault is; grep needs the address.

## Write — two moments only

Save at the end of a meaningful work chunk, and when a durable non-obvious fact appears mid-session — a hurried entry may be rough, the next dream shapes it.
Load this skill before the first write of a session and before closing meaningful work. Everything goes through `vault.write`: it dates the entry, keeps the
file header true, and refuses what it cannot represent. Hand edits may reshape the prose of a topic file — a file a hand leaves well-formed stays a file the
tool can write into — but memory itself always lands through the tool.

Choose the pocket by name; the hint names the likeliest one, the full list is in the view. An unknown pocket is refused with the names that exist;
`create: true` is passed only when starting a pocket deliberately.

The shared pocket `global` holds what is true regardless of project: the machine, the tools, the user, lessons that cross projects. The hint never names it —
for project facts the hinted pocket stays the default — and writing into it from any directory is normal. Its topics are expanded at start because every
session resumes from it, and it alone pays prompt lines: keep it lean, the dream distills.

kind is the topic file's fate:

- `memory` — kept: decisions and the why behind them, lessons, rejected directions, observations of external systems.
- `docs` — maintained: a document for an undocumented area, kept correct over time, not a log of events.
- `todo` — expires: agreements waiting to be built, removed on their `expires` date; a working draft carries `status: draft` until it is agreed away.

Current state is never stored. Two questions gate every status note: can the repository show it — `git status`, backlog, task files, CHANGELOG? Then it belongs
there. Will a later session act on it? If not, it is not written. The rare fact that passes both tests — invisible to the repository, needed later — is kept in
`todo` with an `expires` date, never in `memory`.

Rules of form:

- Entries are events in past tense, never present-tense status: `the loop was diagnosed and fixed`, not `the fix landed, unreleased`. Status words (unreleased,
  local-only, as of, currently) and status figures (commit hashes as progress, coverage percentages) turn false with time; events do not.
- A claim about an external system names the version it was observed against; an observation cannot turn false, only inapplicable.
- A fact that contradicts an earlier entry replaces it: rewrite the old entry or supersede it in place. A contradiction appended below old text leaves the old
  text reading as truth.
- Never store what the code, `git log`, or the repository's trackers show, and never restate what an instruction file already carries — record the why and the
  exceptions, and point at the carrier. Never store secrets.
- `summary` is the one line the views show for the topic. When the topic's meaning shifts, reword it; left out, it falls back to the topic's first line.
- A topic file may open with an undated core — the distilled knowledge it carries, version-pinned where it describes an external system — above the dated
  events.

## Plan mode

Plan mode bans touching files, not memory: while planning, notes and decisions still go to the vault through the tools. The plan itself lives in the
conversation; a plan file the user asks for lives in the plan directory — never the same text in both places.

## A locked format

The start view may arrive as a format notice instead of pockets: the vault's layout is not the one this plugin reads and writes, and every vault tool but
`vault.migrate` refuses with the same notice until it is. Tell the user what the notice says and start nothing — the migration runs through `vault.migrate`, on
the user's word only, like a dream. While the format is locked nothing a session writes reaches memory. Once the user's migration succeeds the tools work at
once — the data moved, the tools did not — and the next model call gets a rebuilt start view: the real pockets instead of the notice.

## Review

`vault.review` marks what a machine can see: expired todos, duplicate pockets, a dead pocket record on the shared pocket, topics without a summary, files
whose header the tools cannot read, views grown over their limits. Run it when the user asks or the vault feels stale. It never decides — merging, rewriting
and deleting what it finds are the dream's judgment.

## Dreaming

The dream — the periodic consolidation of the whole vault: replay the sessions since the last dream, reconcile, distill, forget. It is started only by the user
— the `/dreaming` command, a schedule, or an explicit ask; a session never starts a dream on its own initiative. The brief is `vault.dream` with no arguments;
the log entry that closes a dream is `vault.dream` with `done` set. When asked to dream, follow the dreamer's brief: the `/dreaming` command file. Dreams touch
only the vault — never repositories or instruction files.
