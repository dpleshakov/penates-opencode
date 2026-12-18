---
name: preflight
description: Final gate before publishing changes (commit, push, PR, release) — a mechanical secret/PII and line-width scan, project-defined checks (lint, typecheck, tests, build) run via a background subagent, and security/correctness/consistency/quality checklists verified against the code, ending in a ready-to-publish verdict. Covers staged, unstaged, and untracked changes by default; accepts file paths, a commit range, or a branch as arguments. Large diffs are checked by parallel subagents. Pass --fix to apply agreed fixes after the report.
---

Run the final gate over the changes about to be published. Calibrate to the strictest plausible audience: unless the user says otherwise, treat the changes as
headed for a public repository. Work through the phases below in order.

`<skill>` below stands for the directory that holds this file.

## Phase 0 — Scope

Parse the arguments the user gave:
- File paths → check those files in full.
- Commit range (e.g. `abc123..def456`, `HEAD~3..HEAD`) or branch name → check that diff plus the commit messages in the range.
- `--fix` → after the report, apply the fixes (see Phase 5).

With no target arguments: gate everything that could leave the machine next — staged, unstaged, and untracked changes (`git status`, `git diff`,
`git diff --cached`). Collect the three sets separately: the verdict must name exactly what each set contains and what state it is in. List untracked files by
name — a file that looks like a build artifact or machine-local state is a finding (it belongs in `.gitignore`), not a review subject. If the working tree is
clean, do NOT guess — ask the user what to check (e.g. last commit, branch vs default branch, specific files).

Collect: the full diff, the list of changed files, the changed-line count, and — for a commit range or branch — the commit messages in the range
(`git log --format=%B`). These drive Phase 3 dispatch.

## Phase 1 — Mechanical scans (always, before anything else)

Run the rg patterns from `<skill>/references/secret-patterns.md` over the changed files. A match is a lead, not a verdict: read the surrounding context and
confirm before reporting. Confirmed secrets or personal data are BLOCKING — report them immediately, before continuing with the rest of the gate, and suggest a
concrete fix for each (environment variable, config file, placeholder).

Line width: read `max_line_length` from the project's `.editorconfig`; when it is set, search the changed files for lines past it with
`rg -n ".{$((LIMIT + 1)),}"` — rg counts characters; awk's `length` counts bytes on mawk and in the C locale. A hit is exempt only where the line cannot be
broken — a URL, a regular expression, a string literal, a line inside a fenced code block, or a single long value in a machine-read field such as a description;
every other hit is a finding.

## Phase 2 — Project tooling (isolated, universal)

Launch one general-purpose subagent in the background (in parallel with Phase 3) with this mission:

> Discover how this project checks itself and run those checks. Inspect the project contents only — manifests, task runners, scripts,
> linter/formatter/typechecker configs, CI definitions — for ANY ecosystem; do not assume a language or toolchain, and do not use checks the project itself does
> not define. Run the cheap ones that exist: lint, typecheck, format check, build, fast tests, dependency vulnerability audit. Never install anything, never
> modify files, skip anything long-running. Changed files: <list>. Report only failures and warnings relevant to the changed files, with file:line where
> available, in the finding format described in <skill>/references/finding-format.md. If the project defines no checks, report exactly that in one line.

This phase covers syntax, type, and regression verification more reliably than reading code.

## Phase 3 — Checklists (adaptive dispatch)

Four checklists, each a file in `<skill>/checklists/`:
1. `security.md` — secrets/PII (blocking) and security vulnerabilities
2. `correctness.md` — logic, edge cases, error handling, resources
3. `consistency.md` — stale docs/comments, incomplete refactors, contract drift
4. `quality.md` — naming, logging, tests, duplication, performance

**Small change** (roughly ≤200 changed lines AND ≤5 files): work through all four checklists yourself, in order. Read the full changed files and the
surrounding/related code, not just the diff.

**Larger change**: launch four parallel subagents of type Explore (read-only), one per checklist, in a single message together with the Phase 2 tooling agent.
Each subagent prompt must include:
- The scope: changed files list and the exact git command to reproduce the diff; for a range or branch, also the commit messages in it.
- An instruction to first read its assigned checklist file and `<skill>/references/finding-format.md`.
- An instruction to read full files and related code (callers, docs, tests), not just the diff.
- An instruction to return findings strictly in the finding format, and to omit low-confidence findings it could not verify in code.

## Phase 4 — Verification and synthesis

For every finding returned by subagents (including the tooling agent):
- Open the cited file:line and verify the finding against the actual code. Drop anything that does not hold up — hallucinated lines, issues already handled
  elsewhere, pre-existing code misattributed to this change.
- Deduplicate overlapping findings across agents; keep the clearest formulation.
- Assign the final severity per the definitions in `references/finding-format.md`.

## Phase 5 — Report

Report grouped by severity, in this order: **Blocking**, **Warning**, **Suggestion**. Each finding: `file:line` (or `commit <short-sha>` for a commit-message
finding), a quote of the relevant line(s), the problem in one or two sentences, and a concrete fix.

Focus on substantive issues; skip formatting nitpicks unless they hurt readability. Do not pad the report — if a category has no findings, say so in one line.

End with a verdict: ready to publish, or needs fixes (list which findings are blocking and which set they belong to). Cover each set separately — staged,
unstaged, untracked — so the user knows what is safe to commit, push, or hand over.

If `--fix` was passed: after presenting the report, apply the fixes for blocking and warning findings (and suggestions the user explicitly confirms) — except
the publication-judgment category, where removing or rewording is the author's call; apply those only when the user rephrased each specific finding explicitly.
Re-run the Phase 2 checks that previously failed, if any, to confirm the fixes.
