# penates-opencode

A penates kit of OpenCode tools, published. Each directory under `items/` is one item — the unit penates installs, updates, and removes. The kit is the source
of truth for its items; installed copies belong to penates and its locks.

## Hard rules

- The `name` in `kit.yaml` never changes: it identifies every installed item.
- Item ids never change: a renamed id strands installed copies as orphans.
- The version in `item.yaml` bumps in the same change as the content.
- Content files carry no version or author headers: `item.yaml` is the item's only version, and ownership is stated at the kit root.
- Content is English only and carries no machine paths.

## Authoring

- The line limit is 160 columns, the value `.editorconfig` sets; change the two together. Markdown is hard-wrapped at the limit: every line of a paragraph but
  the last is filled up to it, broken between phrases. In every other file the limit is a ceiling only. A line runs past the limit only where it cannot be
  broken: a URL, a regular expression, a string literal, a line inside a fenced code block, a `description` value in `item.yaml` or in a `SKILL.md` frontmatter.
- One capability per item; variants of one capability are separate items, replaced by remove + select in one apply.
- Versions follow semver: major — behavior change, minor — added capability, patch — wording. New items start at 0.1.0; while the major version is 0, a breaking
  change bumps the minor. Add `CHANGELOG.md` to an item when a major update lands.
- `shared` in `kit.yaml` lists the target files section and json contributions may write to; add entries as the first need appears.
- The peer-chat skill is mechanism: the transport, how to use it, and what an exchange between agents is. Roles, hierarchy and rules of conduct belong to the
  prompts that set a room up (such as `/peer-lead`), never to the skill.

## Documentation

- An item keeps its own records in `items/<id>/docs/`: design documents and work records together — `concept.md` for what the item is and why, `architecture.md`
  for how it is built, `backlog.md`, the tasks files, and their `archive/`. The folder appears when the item first needs one of these; an item
  whose installed texts carry everything has none.
- The records are written as a public project's documentation, for a reader who was not in the session: a decision stands with its reason and names neither the
  people nor the place — not who asked for it, who declined what, nor the machine it happened on. "The user" appears only as a role of the mechanism; an
  incident remains only as the reason for a decision, without the story of the session around it.
- The repository keeps no records of its own: no backlog, no tasks files outside items. Work on the kit — the README, this file, `kit.yaml` — and
  changes that sweep items are done directly, their reasoning in the commit messages.
- The process skills live in `.agents/skills/` — `backlog`, `tasks`, `changelog` — and are followed as written with two deviations: their records live per item,
  not per repository, and a register pass may reword the text of a `Done` task without touching its status or outcome. Each skill permits the first by its
  clause that a project's own convention wins over the skill; the second follows from the records rule above.
- Deferred problems are backlog entries like any other accepted-for-later work: why the entry is parked — not important, needs research, or accepted for later —
  and what is already known about the fix go in its Context. `tech-debt.md` is not kept and the `tech-debt` skill is not installed; the backlog skill's
  exclusion of a "known problem deliberately left unfixed" names the register this project does not keep and does not apply here.
- The skills are tooling, not content: the 160-column limit does not apply to them — `.editorconfig` unsets it for `.agents/skills/` — and they change by
  whole-file replacement, not in-place edits, so their copies in other projects stay comparable.
- An item's `docs/` is never listed in `contributes`: it stays in the kit checkout, is not installed, and does not move the item's version.
- An item's `CHANGELOG.md` lives in the item root, never in `docs/`: penates reads it there at major updates, and `docs/` is never installed.
- A change that alters documented behavior updates the document in the same commit.

## Branching

- Work grows in feature branches, never as direct commits to main: a change sitting on main cannot be set aside, reviewed, or carried over separately from the
  rest.
- What may land on main directly: a fix small enough to hold in one commit and verify by inspection — a wording change, a version bump, a one-file patch.
- A branch carries one stream of work and is named for it; the name is flat, one level without slashes (`vault-v2`, `peer-chat-writer-role`).
- A finished branch returns to main by rebase: rebase it onto main, then fast-forward main to its tip. History stays linear — no merge commits.
