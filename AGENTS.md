# penates-opencode

A penates kit of OpenCode tools, published. Each directory under `items/` is
one item — the unit penates installs, updates, and removes. The kit is the
source of truth for its items; installed copies belong to penates and its
locks.

## Hard rules

- The `name` in `kit.yaml` never changes: it identifies every installed item.
- Item ids never change: a renamed id strands installed copies as orphans.
- The version in `item.yaml` bumps in the same change as the content.
- Content files carry no version or author headers: `item.yaml` is the item's
  only version, and ownership is stated at the kit root.
- Content is English only and carries no machine paths.

## Authoring

- The line limit is 160 columns, the value `.editorconfig` sets; change the two
  together. Markdown is hard-wrapped at the limit: every line of a paragraph but
  the last is filled up to it, broken between phrases. In every other file the
  limit is a ceiling only. A line runs past the limit only where it cannot be
  broken: a URL, a regular expression, a string literal, a line inside a fenced
  code block, a `description` value in `item.yaml` or in a `SKILL.md` frontmatter.
- One capability per item; variants of one capability are separate items,
  replaced by remove + select in one apply.
- Versions follow semver: major — behavior change, minor — added capability,
  patch — wording. New items start at 0.1.0; while the major version is 0, a
  breaking change bumps the minor. Add `CHANGELOG.md` to an item when a major
  update lands.
- `shared` in `kit.yaml` lists the target files section and json contributions
  may write to; add entries as the first need appears.
- The peer-chat skill is mechanism: the transport, how to use it, and what
  an exchange between agents is. Roles, hierarchy and rules of conduct
  belong to the prompts that set a room up (such as `/peer-lead`), never to
  the skill.

## Branching

- Work grows in feature branches, never as direct commits to main: a change
  sitting on main cannot be set aside, reviewed, or carried over separately
  from the rest.
- What may land on main directly: a fix small enough to hold in one commit
  and verify by inspection — a wording change, a version bump, a one-file
  patch.
- A branch carries one stream of work and is named for it; the name is
  flat, one level without slashes (`vault-v2`, `peer-chat-writer-role`).
- A finished branch returns to main by rebase: rebase it onto main, then
  fast-forward main to its tip. History stays linear — no merge commits.
