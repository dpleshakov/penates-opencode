# Concept

Preflight is the final gate before publication. It was born as a code-review skill carried over from the Claude Code world and renamed when its real subject
surfaced: code review is what agents and harnesses already do, and a skill that reviewed code competed with the harness's own review instead of adding anything.
What review does not do is decide whether the change may leave the machine at all — and that is the gate's whole territory: a commit, a push, a pull request
carries nothing it must not.

## Calibration

Calibration to the strictest plausible audience is the skill's opening rule; the reasoning is that a change's destination is the one fact the gate cannot
verify, so the default is the least forgiving audience. The mechanical patterns are a floor, not a ceiling — the pattern reference says so itself — because the
point of an AI gate is what no preset pattern reaches.

## Publication judgment

The category exists because "nothing shameful or embarrassing" cannot be spelled out as a pattern: it is a judgment, asked of the model, reported to the author.
Findings of this class are the author's call — `--fix` does not remove or reword them on its own.

## The law is not in the skill

The skill is the mechanism; the rule that makes it mandatory lives elsewhere — in the section the item installs into the target's AGENTS.md (`gate.md`), which
carries the rule with its own reasoning. The rule exists because a session was once seen gating its own commits this way and that proved right, and the user
asked for it as a standing law. Two decisions shape the section. No exemption for small commits — the skill already lightens small changes, all four checklists
worked directly with no subagent fan-out, and the tooling phase is the accepted price. And the range gate: per-commit verdicts do not see what a series
accumulates, so the section orders the whole range gated before it leaves the machine.
