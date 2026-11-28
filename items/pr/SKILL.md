---
name: pr
description: Write a pull request title and description in a fixed, copy-ready Markdown format that explains why a change was made rather than restating the diff. Use whenever the user asks to describe, summarize, or write up changes for a PR, pull request, merge request, or code review, whatever the source of the changes - the current session's work, staged changes, the last commit, a commit range, a branch, or the user's own unstructured notes - even if the words "PR" or "description" are not used explicitly.
---

Produce a pull request title and description. The diff already shows what changed; the
description exists to convey what the diff cannot: the problem being solved, the reasons
behind the chosen approach, and the non-obvious consequences a reviewer needs to know.

The reader skims rather than studies and sees only this pull request: no project
documents, no session history, no vocabulary the project coined. Every section opens
with its load-bearing sentence. A project term is defined in place or replaced by a
plain word; a reference may offer depth, but a reader who follows none still
understands every decision.

Do not ask the user clarifying questions. Resolve ambiguity with the rules below and
state the chosen basis in the output, so that a wrong guess is visible immediately.

## 1. Determine the scope

Apply the first rule that matches:

1. The user named a source explicitly: staged changes, the last commit, a commit range,
   a branch, specific files, their own notes, or any combination. Use exactly that.
2. The current session produced or discussed code changes. Describe the work of the
   session, including parts already committed.
3. The current branch is ahead of its base branch. Use the commits and the diff between
   the merge base and `HEAD`.
4. There are staged changes. Use them. Otherwise use uncommitted working-tree changes.

To find the base branch, run `git symbolic-ref --short refs/remotes/origin/HEAD`; if
that fails, try `main`, `master`, `develop` in that order. Inspect the range with `git
log <base>..HEAD` and `git diff <base>...HEAD`.

When the user supplies notes, they are the primary source of intent. Use the diff, if
available, to verify and complete the notes, not to override them.

## 2. Collect the reasons

The diff rarely contains motivation. Before writing, read every available source of
intent:

- the conversation in the current session;
- commit messages in scope, including their bodies;
- issue or work item references in commits, the branch name, or the code;
- code comments added or changed in the diff;
- the user's notes.

## 3. Evidence rule

Write only what the sources support. A fabricated reason is worse than a missing one:
reviewers act on stated motivation and will challenge decisions that were never made.

- Reason stated in a source: write it plainly.
- Reason inferable but not stated: write it at the level of detail the evidence
  supports. Do not add specific bugs, metrics, incidents, user reports, or requirements
  that no source mentions.
- No reason available: describe the problem only as far as it follows from the change
  itself. Omit the discussion of alternatives entirely rather than inventing rejected
  options.

Not everything the sources support is written. A reason earns its sentence only when
it changes how a reviewer judges the change. The path to the conclusion, and detail
that merely fills out the record, stay in the sources they came from. When the project
archives its reasoning — design docs, task files, a backlog — the description
compresses and points there instead of reproducing it.

## 4. Repository conventions

Repository conventions take precedence over the defaults in this skill.

- Template. If a PR template exists (`.github/pull_request_template.md`,
  `.github/PULL_REQUEST_TEMPLATE/`, `docs/pull_request_template.md`,
  `.azuredevops/pull_request_template.md`, `.gitlab/merge_request_templates/`), fill it
  in, using the sections below as content for its fields.
- Language. English by default. If recent commit messages are consistently written in
  another language, use that language.
- Title convention. If recent commit messages follow a convention (Conventional Commits,
  ticket prefixes), apply it to the title.
- Length. If `git remote -v` points to Azure DevOps (`dev.azure.com` or
  `visualstudio.com`), keep the description under 4000 characters, the platform limit.

## 5. Title

- Imperative mood, no trailing period, at most 72 characters.
- State the outcome, not the activity: "Preserve custom ACLs on repair" rather than
  "Update registry custom action".

## 6. Description

Use the following sections in this order. Omit any section that has nothing substantive
to say; never write "N/A" or "None". `Testing` and `Notes` are optional: each, or both,
may be absent — never invent content for them.

`## Problem` - What was wrong, missing, or limiting, and what effect it had. Always
present. Usually one to three sentences; a change that settles several independent
problems gives each one sentence.

`## Approach` - Why the change takes this form: key design decisions, the constraints
that forced them, alternatives considered and the reason each was rejected. Do not
narrate the implementation.

`## Testing` - What the tests in the diff and the repository's automation do not show:
checks run by hand or against a live system, environments they do not reach, and
scenarios deliberately left uncovered, with the reason. A passing suite is the assumed
default — report only deviations from it.

`## Notes` - What a reviewer cannot learn from the code: debatable or ambiguous
decisions and their justification, assumptions, known limitations, risks, compatibility
and migration concerns, deployment ordering, follow-up work deliberately left out. One
line of review guidance is acceptable when it is not evident from the diff, for example
which part of the change is mechanical and which is substantive.

Do not include:

- a list of changed files, functions, classes, or documents — a document is named for
  a decision it records, not to report its update;
- a narrative of the diff ("Added X, renamed Y, moved Z");
- an opening such as "This PR..."; begin with the substance;
- session process — the order in which things were tried, who reviewed what,
  interim states of the work: the description shows the end state only.

## 7. Style

Declarative sentences; no references to the author or to the AI.

## 8. Output

Reply with exactly three parts and nothing else:

1. One plain line: `Based on: <scope>`, for example `Based on: staged changes` or `Based
   on: commits a1b2c3d..e4f5a6b and user notes`.
2. The title in a fenced code block with the `text` info string.
3. The description in a fenced code block opened and closed with four backticks and the
   `markdown` info string, so that code blocks inside the description do not terminate
   it.

## Example

The example illustrates structure and register only. Do not reuse its wording or
content.

~~~~~
Based on: last commit

```text
Preserve custom ACLs on repair
```

````markdown
## Problem

Repair runs reapplied the default ACL to `HKLM\Software\Vendor\Product`, discarding permissions that administrators had granted after installation.

## Approach

The custom action now applies the default ACL only when it creates the key. Merging the default ACL into the existing one was rejected: the resulting order of explicit deny entries would differ between fresh installs and repairs.

## Notes

- Fresh installs are unaffected.
- An existing key with a damaged ACL is no longer corrected on repair. The previous behavior overwrote such ACLs silently, which concealed the damage rather than fixing its cause.
````
~~~~~

A description of the same change that violates this skill:

~~~~~
This PR updates the registry custom action to fix ACL issues.

Changes:
- Added a key existence check in SetAcl.cs
- Updated unit tests

This significantly improves the robustness of the installer.
~~~~~

It restates the diff, omits the problem and the reasoning, and closes with an
unsupported claim.
