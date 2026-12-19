# 2026-12-19-tasks-vault-shared-pocket.md

**Status:** Archived

## Context

Recorded on 2026-12-19, the day of the work, from the room's own file and the commits; the work ran on the branch `shared-pocket`, in a lead-and-worker room
with three tasks, and landed as 0.10.0.

The defect: every `vault.write` that carried the session's directory recorded that directory's root and the repository's remote on the target pocket's
`_pocket.json` — evidence meant as "this directory writes into this pocket". The shared pocket is written from every project, so one write from a project
directory left it carrying that project's root and remote; the review then reported a false duplicate, and the hint — alphabetical on a tie — could name the
shared pocket for a project directory. The record had been cleaned by hand twice and returned with every such write.

The design, agreed with the user before the room opened:

- Role, not data. The shared pocket is a role held by the reserved name `global`: one constant and one predicate in the core. No `scope` field and no registry
  entry — the vault has no registry by design.
- The record never exists for the shared pocket. Both writers, the write path and the migration, never create it, and the pure `recordRoot` refuses the shared
  pocket loudly, so that a future path which tries to record it fails in a test, not in a vault.
- Readers decide by role. The hint never reads the shared pocket's record, a stale hand-made one included; the review's duplicate check compares project pockets
  only and marks a record found on the shared pocket as a dead file — it marks, never deletes.
- The contract carries the role in words. The start view marks the shared pocket, the skill teaches the criterion, the README states the record rule. The words
  are the only carrier of the role to an agent: the record is the tool's own bookkeeping and is never seen.
- A write to the shared pocket skips the record's git calls entirely.

Out of scope: the remote-is-last-writer semantics of a project pocket's record; git calls under the root lock — a parked follow-up, now in `docs/backlog.md`;
any explicit binding of a directory to a pocket and any redesign of the statistical hint; the line budget of the start view.

---

### TASK-01 `no-root-record`
**Description:** `plugin/core/pocket.ts` gains `SHARED_POCKET` and `isSharedPocket`, one definition, exported through the core's barrel; `recordRoot` takes the
pocket's name and refuses the shared pocket. `Vault.write` skips the root lookup, the remote lookup and the record for a shared target — no git processes and no
metadata warning on that path; the entry lands as everywhere else. The migration writes no record for the shared pocket whatever v1 carried, and its verify side
matches the build. One consequence was left as drafted: a v1 project pocket literally named `global`, with no `_global` beside it, is absorbed into the shared
role — its entries migrate intact, its remote is not carried. One commit, `vault: the shared pocket takes no root record`.
**Definition of done:** A write with a directory into `global` lands the entry and leaves no record; `recordRoot` refuses the shared pocket; a v1 shared vault
with a remote builds no record; the suite green. Met — 188 pass, 2 skipped; accepted by review.
**Status:** Done

### TASK-02 `readers-by-role`
**Description:** `Vault.hint` filters the shared pocket out before reading any record, so a stale hand-made record cannot win the hint; `duplicateFindings`
compares project pockets only, and a record on the shared pocket is a `dead-record` finding — a dead file, removed by hand; `sizeFindings` sits on the constant;
the description of `vault.review` names the finding. A consequence accepted in review: a project pocket whose name prefixes the shared pocket's is no longer
paired with it — the prefix check suspects two names for one project, and the shared pocket is not one. One commit,
`vault: the readers decide the shared pocket by role`.

The branch's gate, after the three tasks, returned four findings, none blocking; they landed as one commit on top,
`vault: mark the dead record by presence, name the role in the remaining surfaces`: the dead-record check keys on the presence of the record file, not on a
successful parse — a hand-made remote-only record parses to nothing; `Vault.review`'s doc comment and the read tool's description name the role; the dead-record
check became its own function.
**Definition of done:** A stale record on `global` sharing a project pocket's remote yields the dead-record finding and no duplicate pair; two project pockets
sharing a remote are still flagged; the hint never names the shared pocket; the suite green. Met — 190 pass, 2 skipped; accepted by review.
**Status:** Done

### TASK-03 `role-in-contract`
**Description:** The pockets line of the start view reads `global (shared)`; the pocket's header reads `## shared pocket "global"` — both rendered through one
path with the role passed in, in the start view and in the pocket's own view; no line added. `SKILL.md` carries the paragraph on the shared pocket and the
marker, and the dead-record finding in its review list; the README's Storage section states the record rule, and its migration section the fate of a v1 pocket
literally named `global`; `item.yaml` rises to 0.10.0 — a behavior change at 0.x bumps the minor. One commit,
`vault: name the shared pocket in the contract; 0.10.0`.
**Definition of done:** The view tests updated for the marker and the header; the suite green. Met — 190 pass, 2 skipped; accepted by review.
**Status:** Done
