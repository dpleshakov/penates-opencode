# Backlog

Accepted work that has not started yet, in priority order.

### `oneline-truncation-claim`
**Goal:** The skill's Subject section names the surfaces that truncate a commit subject, and `git log --oneline` is not among them.
**Context:** The section lists `git log --oneline` with its hash and decorations among the one-line surfaces "that truncate around seventy". On git 2.53 the
command prints the whole subject — measured at 273 columns for a subject of 265 characters; the terminal, not the command, wraps or truncates the line. The
truncating surfaces are the hosting platforms' commit lists and blame views, the claim `docs/concept.md` carries; the 72-column limit stands either way. Known
fix: one sentence of the skill, moving the command out of the truncating list and beside the wrapping ones. A patch of the item, so it takes a version bump and
an install; parked because the documentation pass was docs-only.
**Added:** 2026-12-19, in the item's documentation pass
