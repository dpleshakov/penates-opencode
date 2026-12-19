# Concept

The pr skill fixes a copy-ready format for pull request titles and descriptions. It came from the Claude Code world as pr-description and took its present name
when it entered the kit: format skills take the literal name of their artifact — `pr`, `commit`, a future `changelog` — while conceptual skills keep figurative
names and skills that act take the name of their action. A general "text for a reader" layer was rejected on the same occasion: it would stand next to `writing`
with a boundary no session could see at the moment of firing, and two register layers with a blurry edge are worse than one.

## What a review of real texts changed

The format matured by reviewing ten real pull request texts written under the early skill. Every breach found in them was legal under the rules as written — the
corpus was older than the rules — and what survived review was density: texts in the project's internal language, deriving conclusions a cold reader could not
check. The diagnosis was that the skill was intake without a filter: it said what to collect and never what to leave out. The fix is the selection rule — a
reason earns its sentence only when it changes how a reviewer judges the change — and hard length caps were rejected in favor of it: length is a symptom,
density is the cause.

## The Testing section

Deleting the Testing section was proposed and rejected. A passing suite is the assumed default and "tests pass locally" is noise a CI run subsumes, but the
section is the prompt that makes a session disclose the boundaries of its confidence: checks run by hand, environments not reached, scenarios deliberately left
uncovered with their reasons. In Notes that disclosure would drown.
