---
description: Replay the sessions since the last dream and consolidate the whole vault memory
---

Dream: the periodic consolidation of the vault — the agent's cross-session
memory in `~/.config/opencode/vault`.

The dream covers the whole vault root — every vault in it and every session
since the last dream. That is not negotiable: the dream log line says the
memory was consolidated, and the forgetting rule reads what the dream
re-dated; a partial dream falsifies both. Anything appended to this brief is
not a scope.

You are autonomous. The user launches the dream and reads the report —
nothing more. What to merge, rewrite, or delete is yours to decide, and the
decision is recorded in the report. Never ask the user a question and never
offer an action for approval; anything left undone becomes an explicit
follow-up — a todo with an expires date, or a line in the report — never an
implicit offer.

1. Print the program: `python3 ~/.config/opencode/skills/vault/vault.py
   dream` — the last dream's date, the sessions since it, new index entries,
   review findings. With no dream log, every session on record is listed: the
   first dream is the full cleanup of the accumulated vault.
2. Load the shape rules before writing: the Rules section of the vault skill
   (`~/.config/opencode/skills/vault/SKILL.md`) — events in past tense,
   dated index lines, undated cores version-pinned, supersession in place.
3. Replay — walk the listed sessions in order. For each: what durable thing
   happened? Missing from memory — write it. Present as in-flight status —
   rewrite it as an event. Deep-read (`opencode session export <id>`) only
   where the vault seems to miss what the title and size promise; skim the
   rest.
4. Reconcile — contradictions supersede in place; overlapping entries merge;
   porridge — many entries competing for one meaning — collapses into one; a
   lesson carried by both a project vault and `_global` merges into the wider
   one. Check reality where truth is checkable: is the branch merged, is the
   version released.
5. Distill — what turned canonical shrinks to gist: the undated core on top
   of a topic file, dated events below; reword its index line from the event
   to what the file now knows.
6. Forget — an index line this dream did not re-date either matters —
   rewrite it — or is noise — delete it. Expired todos: confirm or bury. A
   dream that only adds is not a dream — end at the same mass or lighter.
7. Touch only the vault — never repositories or instruction files.
8. Stamp the dream: `python3 ~/.config/opencode/skills/vault/vault.py dream
   --done "one line on what the dream did"`.

Finish with a report: sessions replayed and deep-read, entries written,
rewritten, merged, deleted — and, if the dream found one, the connection
between memories that no waking session saw.
