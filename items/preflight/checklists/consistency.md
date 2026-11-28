# Consistency checklist

The change must leave the whole project in a consistent state — not just the edited lines.
This checklist targets the typical leftovers of AI-assisted or hurried edits.

## 1. Comments and docstrings

- Comments and docstrings adjacent to changed code still describe what the code does now
- Function/parameter docs match the actual signature and behavior after the change
- No comments referring to removed code, old names, or abandoned approaches

## 2. Project documentation

- README: still accurate if user-visible behavior, setup, or usage changed
- CHANGELOG: updated if the project maintains one and the change is user-visible
- If the project maintains technical docs (e.g. a technical reference, architecture doc,
  API docs): verify they match what was actually built — API endpoints, schemas, module
  responsibilities. Flag any drift.

## 3. Incomplete refactors

- For every renamed or removed identifier (function, class, config key, env var, CLI flag),
  search the whole project (`rg '<old-name>'`) — the old name must not survive anywhere:
  code, tests, docs, configs, scripts, comments
- Moved code: no stale imports/references to the old location
- Removed features: dead code, unused imports, orphaned helpers and tests left behind

## 4. Symmetric pairs

Changes that come in pairs must be updated together:
- serialize/deserialize, encode/decode, save/load
- add/remove, register/unregister, open/close, subscribe/unsubscribe
- config schema ↔ config parser ↔ config example/sample env
- migration up ↔ down
- API request shape ↔ client code that builds it ↔ server code that parses it

## 5. Contract drift

- All callers of a changed function/method/endpoint updated to the new signature or behavior
- Default values, error types, and return shapes: anything depending on the old contract?
- Tests updated to test the new behavior (not deleted or loosened to make them pass)

## 6. Surrounding conventions

- The change follows the conventions of the surrounding code: naming style, error-handling
  idiom, logging approach, file organization
- i18n: new user-facing strings go through the project's translation mechanism if one exists
- Generated files regenerated if their source changed (lockfiles, schemas, bindings)
- New file categories the change produces — build output, caches, machine-local state —
  are covered by `.gitignore` rather than committed

## 7. Project policy

- If the repository defines process policies (AGENTS.md, CONTRIBUTING.md, release or
  dependency docs), the change complies with them: commit message conventions, rules on
  new dependencies (recorded where the policy demands), version and changelog
  requirements for releases
- Flag any policy the change breaks, ignores, or needs but the repository has not
  updated
