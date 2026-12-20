# Concept

Vault is the agent's own cross-session memory: pockets of topic files stored outside every repository, read and written through plugin tools. A top-level
session opens with a view of the memory already in its system prompt; a session that did meaningful work and closed without a write gets one reminder; a dream
consolidates the whole vault on the user's word. The behavior is specified by the installed `SKILL.md` and `README.md`; this document carries the reasoning the
installed texts do not.

## The owner

The vault is the agent's own store, not the user's — the stance the skill opens with. The permission `memory → allow` is its formal expression: the user grants
the agent autonomy over the space. For the design the stance has two consequences. That the user can read the vault is a bonus, never a reason for a format
decision. A view is written for the reader that resumes from it, not for an outside audience.

## Mechanics never answers semantic questions

What to keep, what is relevant, and which pocket a memory belongs to are the agent's judgments. The tools keep the mechanics: dates, headers, views, hints,
safeguards. The first layout violated the principle by deriving "which project a memory belongs to" from git — anchors, automatic attachment, rules for
container repositories — and the conditions multiplied with every special case. Pockets named by the agent in each call replaced it: the tool keeps a hint over
the roots a pocket was written from, and nothing in correctness depends on the hint. The same principle bounds `vault.review`: it marks what a machine can see —
an expired todo, two pockets with one remote — and the dream decides what to do about it.

## Events, not state

An entry is a past-tense event, never a status note. The first protocol stored "facts"; the wording produced present-tense status snapshots that went false in
place and left contradictions readable as truth, and the register was redefined to events. The rules this yields — where current state belongs, how a claim
about an external system is worded — are in the skill's Write section.

## One file per topic, views computed

The layout follows the reader that resumes from the text: one file per topic, one directory per pocket, a flat header, dated entries below an optional undated
core. Markdown with frontmatter was chosen for editability — distillation is the rewriting of prose — and for portability between harnesses. The header's fields
belong to the file, not to the entry; the kind is the file's fate — kept, maintained, or removed on `expires` — so a topic has one address. There is no INDEX
file: the first layout kept one line per entry by hand, and the lines drifted from the files they indexed. The views are computed from the files on demand.

## A mechanical trigger, the agent's content

Memory systems under opencode divide into two groups. The automatic ones capture and inject without the agent; their real strength is a structural guarantee
that the event happened, which solves execution, not content. The transparent ones keep the agent in charge of every read and write. The vault takes from both:
the trigger is mechanical — the start view arrives by itself, the reminder comes at the archive — and the content is the agent's own judgment.

## Boundaries

opencode carries a built-in per-user memory: a shared workspace of memory, documents, scripts and skills with a daily maintenance session over the
conversations, kept in the user's interest. The line drawn against it: the vault is the agent's memory of the work; the built-in space is the user's workspace.
Without the line the two would compete for the same documents. The storage is machine-local and is not synced: entries are full of paths, keys and projects that
exist on one machine, which is an argument against synchronization by default; a separate question only on a concrete need.

## Lineage

The vault was born on 2026-10-27 as a skill with a Python resolver — `vault-v1` in the kit, its record in `items/vault-v1/docs/`. The design session of
2026-12-13 turned it into a plugin with tools; the work ran on a branch to 2026-12-17, and the item landed as `vault` on 2026-12-18, with the first live
migration run through `vault.migrate`. The work is recorded in the archived task files under `docs/archive/`. `vault-v1` stays in the kit as the migration's
source format, available for a machine on the opencode v1 line; the naming law that makes the v2 form the norm and the v1 form the exotic is recorded in
`items/done/docs/concept.md`.

The plugin's structure, its invariants and the host facts it rests on are in `docs/architecture.md`.
