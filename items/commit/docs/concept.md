# Concept

The commit skill fixes the format of commit messages. Before it existed nothing covered them: each session chose its own style, and the choice changed from
commit to commit. It was the first item born in the kit with no predecessor in the config repository — there was nothing to port, only a format to settle.

## The two readers of history

The format follows its readers. The subject is read in bulk, scrolling through one-line surfaces: hosting-platform commit lists and blame summaries truncate
around seventy characters, and a local `git log --oneline` line carries the hash and decorations beside the subject within the terminal's width — a long subject
wraps or truncates in the very surfaces that scan it, breaking the index it lives in. The body is read rarely and deliberately, dug up through blame or bisect
by someone who was not part of the session. The body is written for that reader, not for the reviewer approving the change: the pull request description serves
the reviewer, and rejected alternatives belong there, where they are weighed. History keeps the motivation of the accepted change only. This division makes the
skill a sibling of `pr` — two fixed formats for two artifacts — rather than a general prose layer.

## What the body is for

What the body holds, and the do-not-include list that bounds it, is the skill's own text. The reasoning behind the exclusions: the leaks are the ones sessions
produce by default — narrating the diff, recording the deliberation, leaving interim states in the message — and the reader they fail is the one from blame, who
has no session in their head and never will.

## Deliberate borders

The subject limit is the only hard one. Length limits live in the surfaces that read the message, not in any tool's requirement — git enforces nothing, and
hosting platforms truncate for their own display — so the body's wrap width is a default that repository conventions override, while the subject competes in
surfaces the writer does not control. Trailers such as `Co-Authored-By` are not mentioned at all: they are harness mechanics and repository-log convention, not
this skill's territory, and the skill neither bans nor invites them.
