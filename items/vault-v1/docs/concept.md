# Concept

Vault-v1 is the script-era form of the vault: the agent's cross-session memory as a Python resolver plus a skill protocol, for the opencode v1 line. The
capability, its owner and its rules of form are recorded in `items/vault/docs/concept.md`; this document carries what was specific to the first form and why it
was replaced.

## What it was

The vault was born on 2026-10-27 in the opencode configuration repository and moved into the kit on 2026-11-28. Cross-session project memory lived outside every
repository, keyed by project path. The resolver did the bookkeeping — keys derived from the path under configured roots, a registry of paths and readable slugs,
one shared vault for several working copies of a repository, with per-copy state — and the agent read and wrote Markdown under a protocol: an `INDEX.md` with
one line per entry, and topic files with an undated core above dated events.

## What it taught

- Events, not state (0.2.0). The first protocol stored "facts"; the wording produced present-tense status snapshots that went false in place, and the register
  was redefined to past-tense events.
- The dream (0.3.0 to 0.5.0). Consolidation was added as a pass over the sessions since the previous one. Its trigger moved out of the skill into a command: the
  skill's own description had licensed sessions to start a dream when "dream pressure" built, and that was the leak. The first dream exposed a defect of a
  command run as a subagent — the dreamer worked in a hidden child session while the parent, holding no brief, turned a leftover into a question to the user —
  and the dream was made to run in the session where the command is typed, asking nothing.
- The owner's stance and the rules of form were set here and carried over unchanged: the vault belongs to the agent, the user may read it and is promised
  nothing; current state is never stored; a claim about an external system names its version.

## Why it was replaced

The binding of memory to a project was derived from paths — anchors, automatic attachment, rules for container repositories — and the conditions multiplied with
every special case. The agent had to load the skill and run the resolver at the start of every session to learn where its memory was; the start view was the
INDEX, maintained by hand, and its lines drifted from the files they indexed. The design session of 2026-12-13 chose pockets named by the agent in each call and
views computed from the files, delivered by a plugin: `items/vault`.

## What it is now

The item stays in the kit as `vault-v1`, tagged `opencode-v1`, available rather than installed: it belongs on a machine of the opencode v1 line, and its layout
stays defined as the migration's source format — `vault.migrate` and the command line of `items/vault` read it, and the README of that item describes the move.
The pair follows the naming law recorded in `items/done/docs/concept.md`: the v2 form is the norm, the v1 form the exotic.
