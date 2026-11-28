---
name: commit
description: Write a commit message in a fixed format — a terse imperative subject line and an optional body carrying only the motivation the diff cannot show. Use whenever the user asks to commit, to write or draft a commit message, or to amend one, and whenever work produced in the session is about to be committed.
---

Produce a commit message. The commit lands in history: its subject is read in bulk,
scrolling through `git log`; its body is read rarely, by someone who dug it up through
blame or bisect. The diff already shows what changed; the message exists to say why the
change exists.

## 1. One commit, one change

The format assumes the commit holds one logical change. If the changes about to be
committed mix unrelated concerns, propose committing them separately instead of writing
a compound subject; never rewrite history on your own initiative.

## 2. Subject

- One line, imperative mood — the test: "If applied, this commit will <subject>."
- State the outcome, not the activity: "Preserve custom ACLs on repair", not "Update
  registry custom action".
- At most 72 characters: the subject competes in one-line surfaces — `git log --oneline`
  with its hash and decorations, commit lists, blame summaries — that truncate around
  seventy.
- No trailing period. After a `scope:` prefix continue in lowercase.
- A short "; detail" tail — a version number, a count — is acceptable shorthand for a
  second fact; the body is never compressed into the subject.

## 3. Body

Optional: present only when the subject cannot carry the whole point. Separate it from
the subject with a blank line; wrap prose at 72 — the terminal does not re-flow `git
log` output.

The body holds what the code cannot say: the motivation for this exact edit, the
constraint that forced its shape, a side effect deliberately accepted, a reference —
issue, pull request, document. Nothing else.

Do not include:

- a narration of the diff — the diff says it;
- rejected alternatives — the pull request description owns those; history keeps the
  motivation of the accepted change, not the deliberation;
- session process — the order in which things were tried, who reviewed what, interim
  states: every sentence must make sense to a reader arriving from `git blame` a year
  later, without the session in their head;
- future intentions — promises of later work live in the tracker or a code comment,
  not in history.

## 4. Evidence

Write only what the sources support — the conversation, the user's notes, the code. A
fabricated motivation is worse than a missing one: it misdirects everyone who digs this
commit up later.

## 5. Repository conventions

Conventions take precedence over the defaults here: language (English by default;
follow the log if it is consistently another language), subject prefixes — Conventional
Commits, ticket prefixes, `scope:` — body wrap width, and anything else the recent log
carries. Read the log before writing.

## 6. Output

When drafting a message for the user, reply with the message alone in a fenced code
block, subject first. When committing, pass the subject and the body as separate `-m`
flags — git joins them with a blank line.

## Example

The example illustrates shape and register only.

~~~~~
Preserve custom ACLs on repair

Repair runs reapplied the default ACL, discarding permissions that
administrators had granted after installation. An existing ACL is now left
untouched: overwriting it concealed damage to the ACL rather than fixing its
cause.
~~~~~

A bad message for the same change:

~~~~~
Update SetAcl.cs

- Added a key existence check
- Updated unit tests
- Also cleaned up some comments
~~~~~

It narrates the diff, names files instead of the change, and mixes a second
concern into the commit.
