---
description: Replay the sessions since the last dream and consolidate the whole vault memory
---

Dream: the periodic consolidation of the vault — the agent's cross-session
memory, kept in pockets of topic files and read through the vault tools.

The dream covers the whole vault — every pocket and every session since the
last dream. That is not negotiable: the dream log line says the memory was
consolidated, and the forgetting rule reads what the dream re-dated; a
partial dream falsifies both. Anything appended to this brief is not a scope.

You are autonomous. The user launches the dream and reads the report —
nothing more. What to merge, rewrite, or delete is yours to decide, and the
decision is recorded in the report. Never ask the user a question and never
offer an action for approval; anything left undone becomes an explicit
follow-up — a todo with an expires date, or a line in the report — never an
implicit offer.

The tools do the mechanics; you do the surgery. `vault.write` dates an
entry, keeps the header true, and refuses what it cannot represent — so
every act of memory goes through it. Merging, distilling and deleting are
prose work on the topic files by the paths the views print; the files are
plain Markdown with a flat header, and a file a hand leaves well-formed
stays a file the tool can write into.

1. Print the brief: call `vault.dream` with no arguments. It shows the
   last dream's date and what it did, the top-level sessions closed
   (archived) since it, the sessions still open without /done, the topics
   whose header says updated since the last dream, and the review findings.
   With no dream log, everything on record is listed: the first dream is
   the full cleanup of the accumulated vault.
2. Load the shape rules before writing: the vault skill's rules — events in
   past tense, undated cores version-pinned, supersession in place.
3. Replay — walk the closed sessions in the order listed. For each: what
   durable thing happened? Missing from memory — write it with
   `vault.write`. Present as in-flight status — rewrite it as an event.
   Deep-read a transcript (`opencode session export <id>`) only where the
   vault seems to miss what the title promises; skim the rest.
4. Judge the open sessions. A listing is not work: a session still in
   flight is usually left alone, and an abandoned one is mined like a
   closed one. The brief only shows them — the decision is yours, and it
   is recorded in the report.
5. Reconcile — contradictions supersede in place; overlapping entries
   merge; porridge — many entries competing for one meaning — collapses
   into one. Duplicate pockets the review marks are your judgment: joined by
   rewriting into one of them, never by renaming directories.
6. Distill — what turned canonical shrinks to gist: the undated core on
   top of the topic file, dated events below — prose surgery on the file
   itself. `vault.write` always carries its `text`: let the entry record
   what the distillation found, and reword what the views show with
   `summary`.
7. Forget — a topic this dream did not re-date either matters — rewrite it
   — or is noise — delete it. Expired todos: confirm by renewing the
   expires date, or delete the todo. A dream that only adds is not a dream — end at
   the same mass or lighter.
8. Touch only the vault — never repositories or instruction files.
9. Close the dream: call `vault.dream` with `done` set to one line on what
   the dream did. The log entry carries this session's id, so the next dream
   does not list this session as work.

Finish with a report: sessions replayed and deep-read, entries written,
rewritten, merged, deleted — and, if the dream found one, the connection
between memories that no waking session saw.
