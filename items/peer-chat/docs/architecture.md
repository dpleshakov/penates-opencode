# Architecture

What the scripts do for the agents and the operator is specified by `SKILL.md` and `README.md` and is not repeated here. This document carries the module map,
the room's markup, the host facts the code rests on, the decisions behind the send path's invariants, and the method of verification. Two scripts — `peer-room`
in bash, `peer-chat` in Python 3, standard library only — plus the skill, the command, and two test suites; nothing is built or compiled.

## Module map

- `peer-room` (bash) — the room's lifecycle: create, enter, list, close. It owns the room's markup (below) and the pane launch line. `usage` prints the header
  comment block by line range; a test pins the block's head in the output and the `set -euo pipefail` line out of it, so a header edit cannot shrink the range
  silently.
- `peer-chat` (Python) — the transport and the two control operations. All tmux access goes through one wrapper that gives a failed call a 15 s timeout and
  turns it into a `RuntimeError` naming the call's head; the transport's functions take the shell callable as a parameter (`sh=tmux`) — the seam the tests drive
  with fakes — while `run_operation` and `main`, which compose them, are tested by patching.
- `SKILL.md` is the protocol both agents follow; `README.md` is the operator's cheat sheet; `peer-lead.md` is the `/peer-lead` command. The `NAME_RE` contract
  spans the two scripts and is pinned by a test that reads peer-room's source.
- `tests/` — 74 tests across two files: screen fixtures and classification, target resolution, identity and control probes, the send transactions, and
  peer-room's close/list ladder.

## The room's markup

The room's facts live as tmux user options, set by `peer-room` at creation and read by `peer-chat` at send time; nothing about a room is derived by an agent.

- The session option `@peer-room` carries `dir=<abs> names=<left>,<right> control=<side>` — the marker. A session is a room iff its marker starts with `dir=`;
  `list` filters on it, `close` refuses a session without it, and `start` on an existing non-room session dies rather than taking it over.
- The pane options `@peer-name` and `@peer-control` carry each pane's room name and the context-reset right; `PEER_CHAT_NAME` in the pane's environment is the
  self name's fallback — the peer's name has none, its pane option or unknown.
- The room name derives from the directory's basename (`.` and `:` become `-`), `-n` overrides; the room name is `[A-Za-z0-9_-]{1,64}`, the pane names
  `NAME_RE`, `^[A-Za-z0-9._-]{1,24}$` — one regex shared by both scripts, validated at creation and re-checked at send time, because a name one side accepts and
  the other refuses makes the room unusable for sending.
- Read-back gotchas: the marker is read through `list-sessions -F` formats and awk, because `show-options` did not read a session user option back in this
  scope; and awk filters rooms before bash `read` splits the line, because `read` with IFS=tab collapses the empty marker field of a non-room session and shifts
  every column.
- Each pane is launched by typing into it — `env PEER_CHAT_NAME=<name> PATH="$HOME/.local/bin:$PATH" opencode` plus Enter — a POSIX line, so the panes run
  whatever login shell tmux starts. Model specs in pane names (`=`) are refused with their explanation: the 2.x TUI has no `--model` flag.

## Host facts: the TUI

Calibrated against opencode 2.2.5, the fixtures captured 2026-11-04; held unchanged through 2.5.1 — the search-yandex-mcp room of 2026-12-12, eight tasks with
dozens of deliveries, refusals and retries, ran with no calibration change. A change of the host line re-derives these.

- The composer is a box of `┃` lines. The last box line above the `╹▀▀…` rule is the mode line (`Build · …`, `Plan · …`, or bare `Shell`); the box lines above
  it are the input area, blank or holding a placeholder when empty. The rule's `▀` run is the box's width — the box does not always span the pane, a sidebar or
  transcript can sit beside it, so the pane width overestimates it.
- The last 60 screen rows are analyzed. States: `empty` — blank or placeholder, Build mode, the only typable state; `busy` — `esc interrupt` in the footer,
  checked in the last 3 rows only because the transcript above can legitimately quote the words; `draft` — a Build composer holding non-placeholder text;
  `shell` and `plan` — wrong modes; all three refuse with an operator hint; `unknown` — anything else: a dialog, a different TUI, opencode exited. Everything
  but `empty` fails closed.
- A paste wider than the composer collapses to a `[Pasted ~N lines]` chip whose content cannot be verified on screen; pastes render literally below ~130
  characters, and chunks are capped at 120.
- Delivery lands in the peer's active session tab, visible from outside as the pane title `OC | <session title>`; a title without that prefix is an untitled
  fresh session. Every report names the tab.
- The command menu opens on a slash typed key by key, never on a pasted slash — Enter would then submit the text as a chat message. The menu's offer row renders
  as `┃ /name <description>` while the composer row holds the bare `┃ /name`; a row carrying text after the name is the offer itself.
- While a pane has not run its first prompt, its model display follows the machine-wide recent-models list (`~/.local/state/opencode/model.json`, watched for
  sync across TUIs): a model picked in one pane changes what the other pane shows, and the first prompt locks the pane's model into its session. Hence the
  reminder printed at room creation.
- Sizing counts characters, not display cells: a body heavy in wide runes (CJK, emoji) can pass the character budget, exceed the box's cell width, and fail
  chunk confirmation — refused after cleanup rather than mis-delivered (`wide-runes` in the backlog).
- `kill-session` orphans an opencode TUI mid-turn: it finishes blind and lingers; the README carries the operator's remedy.

## Host facts: tmux and the shell

- Pane options read back through `show-options -p -v -t <pane>` — the `@peer-name` and `@peer-control` probes.
- `display-message -p -t <pane>` falls back silently when the target is bad, and `show-options -q` cannot tell an unset option from an unreadable one — reads
  that must distinguish use `list-panes`, which fails on a bad pane and a dead server; reads that must not fail (a pane title, a pane option) are caught and
  answered empty.
- The pane's `pane_current_command` is the target's identity (`opencode`, overridable by `PEER_CHAT_TARGET_COMMAND`): resolved once at `--to`, and re-checked
  before every chunk — a pane whose opencode exited mid-send runs a bare shell.
- The scripts keep their shebangs, and the launch line is POSIX, so a room builds under whatever shell the panes run.

## A send's path

`send_message` is a state machine over the peer's screen, in phases that name the exception routing:

1. **precheck** — resolve the target: `--to peer` is the only other pane of this window running the expected command (several such panes refuse with their ids
   listed; a single wrong-command pane names what it runs; no other pane names the absence), and an explicit `%N` must run it. Normalize the body: whitespace
   collapsed to single spaces, forwarded labels stripped, control characters and the 16 KiB UTF-8 byte cap refused (`PEER_CHAT_MAX_BYTES` overrides the cap).
   Wait for an idle Build composer — `--wait`, 30 s default, 0 off: `busy` waits out the deadline; `shell`, `plan` and `draft` refuse at once with an operator
   hint, `unknown` with its detail. A failure here re-raises: nothing was typed.
2. **chunk N/M** — the body splits on word boundaries under a budget measured from the composer's rule line (width - 8 - marker length, floored at 24, capped at
   120; a token longer than the budget is split by characters). Each chunk is pasted with a marker appended — ` [peer-check:<hex>]`, chosen absent from the
   message — confirmed on screen, the marker backspaced away, the removal confirmed. Comparison is whitespace-insensitive and accepts the composer's scrolled
   tail as a contiguous tail of the expected text.
3. **submit** — a settle pause, then a last read: the composer must still hold exactly the confirmed draft, or the submit is withheld.
4. **accept** — Enter, then polling until the composer holds `empty` or `busy` stable for 0.5 s, 10 s to the deadline.

Exception routing, by phase. In **precheck** the exception re-raises as-is. In **accept** — after Enter — every failure is Ambiguous and nothing is cleaned:
Enter may still sit in the pty, a cleanup's backspaces would queue behind it, and the emptied composer would read as a confirmed cleanup once the message had
gone. An **accept timeout** grades the report by what a re-read shows: `empty` or `busy` — "delivery likely"; a draft — "delivery possible", with the Ctrl+U
hint; an unreadable screen — "possible" only. Anywhere else the handler runs the cleanup (below) and the outcome is Refused when the cleanup is confirmed,
Ambiguous when it is not. An interrupt before anything was typed, or after a confirmed delivery while the report was assembled, exits `130`; an interrupt after
Enter is always `2`.

The exit codes: `0` delivered and confirmed; `1` the composer known-clean, retryable; `2` not known-clean, never a resend; `130` interrupted outside the send.

## The cleanup contract

`cleanup_owned` backspaces exactly what this send may have left in the composer, and only when it can prove the text is its own. The visible draft must match a
prefix of the attempted text — counted in non-space characters against the whitespace-squeezed form — a suffix of it (the composer scrolled), or a `[Pasted`
chip (the text is ours but invisible; backspaced blind, emptiness verified). Anything else is foreign — the peer started composing, the user was typing — and is
never touched: the outcome is Ambiguous, the operator inspects the pane. Removal runs in batches of 64 backspaces, the deadline scaling with the volume.

## The control operations

`compact` and `new-session` reset the peer's context instead of delivering a message. Both check `@peer-control` on this pane before touching the peer — a room
that grants the right to none names the remedy in its refusal — and both need an idle Build composer, refused before typing otherwise. The slash command
(`/compact`, `/new`) goes in as literal keys with the command-menu row verified on screen before Enter; the menu not offering the command — a `/compact` outside
a session — refuses with the draft confirmably removed. After Enter the peer is polled through busy, because a compaction runs as an agent turn: 150 s to the
deadline, a 2 s grace before an idle composer counts, 0.75 s of stability required. An interrupt leaves the draft as typed and says what Enter and Ctrl+U would
each do in the peer pane.

## Verification

- Screen fixtures mirror real `tmux capture-pane` output from opencode 2.2.5, captured 2026-11-04; a calibration drift surfaces first as classification
  failures, not as live mis-delivery.
- `FakeTmux` models one opencode pane's response to paste, backspace and Enter: corrupted pastes, a lagging Enter that waits in the pty, a swallowed Enter, a
  stuck backspace, a pane that dies mid-send, the command-menu rows. The transaction tests are the incident shapes, named for what they reproduce —
  `enter_in_flight` is the duplicate a cleanup after Enter would have caused, a defect no live room had shown, found in the review of the declined writer-role
  branch. The fake is a hypothesis about the TUI; a live room is the proof.
- peer-room's destructive paths — the close/list ladder: not a room, the only room, several rooms, none — run for real against a fake tmux binary first on PATH,
  answering from a sessions file and logging every call.
- Two pins hold the pair together: the shared `NAME_RE` is compared against peer-room's source, and `-h`'s line range is pinned to the comment block.
- The timing globals are pinned per test class and restored with `addCleanup`, so a per-test override cannot leak into whichever test runs next.

The accepted-for-later work is in `docs/backlog.md`.
