# Architecture

One script, `vault.py`, with a test suite beside it. The skill is the protocol; the script is the bookkeeping; the dream reads the opencode session database
directly. The layout the script maintains is the format 0 that `items/vault` migrates from.

## The resolver

Four subcommands: `resolve` prints what to read and where to write; `init` creates or links a vault; `review` lists stale entries across all vaults; `dream`
prints the dream's program, or logs the dream with `--done`. The vault root comes from `--vault`, then `$VAULT_DIR`, then the default under the opencode config;
each opencode installation keeps its own.

A key is derived from the project's root path — the git repository root, a linked worktree mapping to its main checkout, or the folder itself without git.
`roots` in the registry `_paths.json` lists the project-parent directories, so the key is the path below them; with empty roots the keys are long full-path
forms, and a later change of roots orphans the vaults created before it. The registry's `paths` map links non-git folders and readable slugs to keys and
attaches working copies to shared vaults; `init` suggests joining when two projects report the same remote. The hardening of 0.6.0 validated `--key` and
`--member`, stripped userinfo from a remote, read a corrupt `vault.json` leniently, and brought the item its first tests.

## Findings declined in review

Two findings of the preflight triage of 2026-11-28 were declined on inspection and stand as designed:

- `init` resolves twice: once to register the key or the member, once more before printing, so that the printed resolution shows the registered state. A
  conditional second resolve would save one call in a sensitive flow; not worth the change.
- A leading dot in a key is legitimate: `derive_key` can produce one, so `arg_key` refusing an empty value, dots only, and an underscore prefix is about
  confinement, not about the look of the name. `arg_key("../x")` gives `.._x` — one component inside the root.

## The layout

`<vault>/<key>/` holds `INDEX.md` — one line per entry, kept under 200 lines — `memory/`, `todo/` with a frontmatter `expires`, `docs/` with `areas/<part>/` for
a monorepo, and `members/<copy>/` for the per-copy state of a shared vault. `_global/` holds the cross-project facts and is read in every session; `vault.json`
carries the remote; `_dreams.md` at the root carries one dated line per dream.

## What it asked of the host

Three permissions in `opencode.json`: a shell rule for the resolver, and `external_directory` and `edit` on the vault path, because the agent edited the files
directly. A recommended paragraph in `AGENTS.md` told sessions to load the skill at their start. The dream listed the sessions by reading the opencode database
read-only, falling back to `opencode session list`. Each of these is what the plugin form removed: the tools carry their own permission, the view arrives by
itself, and the session listing goes through the host.
