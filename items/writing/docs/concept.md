# Concept

The writing skill is the register layer: it sets how prose is written when the text stays in a repository or leaves the conversation — documentation, comments,
commit messages, agent instructions. Skills for a particular artifact (a commit message, a pull request description, a changelog) define that artifact's format
and apply on top of this one; the layering works by scope, and no skill references another by name — each stands alone, so any of them can be handed over
without the rest.

## Deliberately minimal

The skill is kept minimal on purpose: it must hold in any project without edits. It knows no concrete file types — only the readers a text falls to (an agent, a
person consulting a reference, a person reading alongside a change) — and it defers to each project's own conventions rather than overriding them, because a
copy that needed editing per project would drift from the kit's the moment it was edited.

## One skill, one section

The item is more than the skill file: it also owns the `Deliverables` section it installs into the target's AGENTS.md. An item exists to bind every file and
edit its tool needs, so the skill and its section travel, update, and are handed over together — the section is part of the instrument, not a convenience of the
first installation.

## History

The skill came from the Claude Code world and was the first item moved into the kit — chosen precisely because it was simple and universal, a proof that the kit
pipeline carried a real tool end to end.
