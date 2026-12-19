# Backlog

Accepted work that has not started yet, in priority order.

### `plan-mode-peer`
**Goal:** A delivery targets a plan-mode peer pane with an empty composer as freely as a build-mode one.
**Context:** `classify` maps any `Plan · …` mode line to the `plan` state without looking at the composer, and the send path refuses that state before typing.
The refusal is over-cautious: no live failure ever earned it, the Build and Plan screens differ only in the mode-line word, paste and Enter behave identically
in both, and sending from a plan pane was never restricted — a plan-mode lead passes `--check`. It blocked two room moments: a review report that could not be
delivered into a plan-mode beta pane (2026-12-15), and a briefing that died after a server restart (2026-12-16). The user does not want to switch panes to Build
just so agents can talk. Known fix: one branch in `classify` — a plan pane with an empty composer is a typable target, the same as Build — tests for both mode
lines and both sender modes, and the refusal wording updated.
**Added:** 2026-12-19, from the vault's record of the user's ask (2026-12-15)

### `delivery-deadlock`
**Goal:** No agent ends a turn with an undelivered message the peer cannot see any other way.
**Context:** A delivery is synchronous, and a refusal is carried by the skill's protocol — retry once, then deliver as the first action of the next turn — which
assumes a next turn exists; under the item's turn model (the concept carries the reasoning) no event moves once the sender's turn ends: the peer idles, and the
sender waits for a signal that cannot come. On 2026-11-21 this cost a reply that sat deliverable for minutes until the user poked the peer pane by hand (its
composer held the user's own draft); on 2026-12-12 a mild form of it was carried by the retry-once rule. The design, agreed in the penates room on 2026-11-21
(its end-of-turn rule already landed in the skill): fix the wake-up, not the content channel — content already travels by files, only the wake-up is unreliable.
A — `peer-chat` writes the message to a per-room spool and spawns a detached delivery loop that reuses the screen-state machine and attempts whenever the peer
composer idles, because typing into an idle composer is the wake-up; capped at 15–30 min, then a terminal `expired` state visible in `--check`; a foreign user
draft is a terminal refusal, never overridden; `0` becomes queued, and the agent never resends manually. B — every `peer-chat` invocation first drains this
pane's inbound spool. C — research a session hook able to inject a prompt, which would let a hook plus spool replace the loop; a quality improvement, not needed
for liveness. Tests for the two incident shapes: the turn ends right after a refusal and the loop still delivers when the peer idles; a second message queued
while the first is pending arrives in order.
**Added:** 2026-12-19, from the design agreed in the penates room (2026-11-21)

### `wide-runes`
**Goal:** A body heavy in wide runes is delivered, not refused after cleanup.
**Context:** Chunk sizing counts characters, not display cells: CJK or emoji text that fits the character budget can still exceed the composer's cell width,
collapse to a `[Pasted]` chip, and fail chunk confirmation — `1` after a blind cleanup rather than a mis-delivery. The fix is a cell-aware budget measured
against the same rule line — the East Asian Width property — with the existing verification around it. Accepted for later: no room has needed a wide-rune body,
and the safe refusal is the documented behavior.
**Added:** 2026-12-19, in this item's documentation pass

### `model-per-pane`
**Goal:** A room is created with each pane's model — or agent — already set, instead of picked by hand in each pane's dialog.
**Context:** The 2.x TUI has no `--model` flag, so the old `peer-room -l name=model` specs were removed with an explanation, and room creation prints the
reminder to pick each pane's model before its first prompt. Rejected for good: per-pane `XDG_STATE_HOME` and per-pane `OPENCODE_CONFIG` — each spawns a second
server on one SQLite db. The deferred fix shape: agent-per-pane pinning through config agents, the TUI ranking the current agent's model above the shared list.
If upstream restores a `--model` flag, the `-l name=model` specs come back as the mechanism.
**Blocked until:** a concrete need for a room with per-pane models, or upstream restoring `--model`
**Added:** 2026-12-19, in this item's documentation pass

### `install-calling-shell-path`
**Goal:** The Install text says that the shell calling `peer-room` needs `~/.local/bin` on its PATH as well.
**Context:** `README.md` and `SKILL.md` both close the symlink instruction with "so the links are enough": `peer-room` prefixes that directory onto PATH inside
both panes. That holds for the panes only. The shell that runs `peer-room` must find it there first — a shell that does not read `.profile` will not have it
after the usual install advice. On 2026-12-12 a room died with "command not found" on a machine whose login shell is zsh; the machine was repaired, the item was
not touched. Known fix: one sentence in both Install sections naming the calling shell's requirement with its symptom. The same proposal named a louder failure
for two dead panes — a self-check in `peer-room` after the launch, waiting for both panes to run opencode — and it stays an open question of this entry. A patch
of the item, so it takes a version bump and an install.
**Added:** 2026-12-19, from the record of the proposal of 2026-12-12

### `docstring-unknown-wording`
**Goal:** The `peer-chat` docstring's `unknown` examples are all screens the classifier genuinely cannot read.
**Context:** The module docstring lists "command menu" among the `unknown` states, but a screen with the slash-command menu open still carries the composer box
and classifies as `draft` — `slash_menu_visible` requires that state, and the control operations depend on it. The list entry can only mean the ctrl+p command
palette, a dialog without the rule line; the architecture document dropped the phrase from its own `unknown` list for that reason. Known fix: name the palette,
not the command menu — a wording patch of the script, so it takes a version bump and an install; a patch of the item, taken when a content change next opens the
file.
**Added:** 2026-12-19, in the final gate of the documentation pass

### `usage-tail-unpinned`
**Goal:** The `-h` test pins the whole usage block, so a header insertion cannot silently drop its tail.
**Context:** `usage` prints the header comment block by the fixed range `sed -n '2,25p'`, and the test pins only the block's head ("Manage a two-opencode
peer-chat room") and the `set -euo pipefail` line out of the output. An insertion that grows the header past line 25 leaves every assertion passing while `-h`
silently drops the block's tail — the 0.1.4 regression the test was written for, on its other flank. Known fix: assert a distinctive string from the block's
last line ("enabled for the room.") or derive the range end from the `set` sentinel. A content change with its tests, so it takes a version bump and an install;
a patch of the item, taken when a content change next opens these files.
**Added:** 2026-12-19, in the final gate of the documentation pass
