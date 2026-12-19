# Backlog

Accepted work that has not started yet, in priority order.

### `design-docs`
**Goal:** The vault item documents its own design in `docs/`: `concept.md` records what the item is for and the principles its behavior rests on, and
`architecture.md` records how it is built — so a session or a contributor changing the item reads the design before the code.
**Context:** Both documents are written from the code, not from an earlier design. The concept carries the reasoning the installed texts do not: the vault is
the agent's own store; mechanics never answers the semantic questions of what to keep and which pocket a memory belongs to — those are the agent's judgments;
the vault keeps its boundary against the host's built-in per-user memory; storage stays machine-local. The behavior itself is already specified by the installed
SKILL.md and README.md and is not repeated. The architecture carries the module map and the dependency direction (the core knows no host — only
`plugin/index.ts` imports the plugin SDK), the invariants (the root lock, the format marker and its states, the three failure classes of the tool calls), and
the known risks (no typecheck — the test suite is the guarantee of record). Most of this reasoning is recorded nowhere in the repository; this entry is the
accepted path in.
**Added:** 2026-12-19, in the structure discussion
