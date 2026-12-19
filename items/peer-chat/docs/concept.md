# Concept

Peer-chat is two OpenCode agents in one tmux window exchanging messages typed into each other's composer. The item is the `peer-room` manager for the room's
lifecycle, the `peer-chat` transport, the skill both agents follow, and the `/peer-lead` command that assigns the room's lead role. The behavior is specified by
the installed `SKILL.md`, `README.md` and `peer-lead.md`; this document carries the reasoning the installed texts do not.

## The screen is the only evidence

The scheme is a variation of the agterm cookbook's two-agent-chat recipe (Umputun, MIT; the README's Credits carry the link), its delivery design — chunked
typing with an on-screen marker, per-chunk confirmation, a separately sent submit — carried over from it. A message enters a session the way the user's does, as
a prompt typed into its composer, so the peer reads it as the next line of a conversation rather than a fresh instruction from the user. The transport stands
outside both TUIs and has no acknowledgment channel: what the peer's composer holds is visible only as text on a screen. Every step is therefore confirmed on
screen — each chunk, the marker's removal, the submit — and a step that cannot be confirmed is reported as unknown, never as safe.

## Every restriction is earned by a failure

The item's design law: a restriction enters the transport only after a live failure earns it, and the failure is kept in the reasoning because it is the
restriction's whole justification.

- Raw keystrokes never reach the peer: a `!` in the stream switches the peer's composer into shell mode, the typed draft is destroyed and the rest executes as a
  command. Two live failures — a task brief executed as bash, a reply typed then lost — were reproduced in a lab session and eliminated together by bracketed
  paste, which inserts literal text and fires no binding. The control operations are the one exception, and a narrow one: their command names carry only
  lowercase letters, digits and `-`, so literal keys cannot trip a binding or a mode switch.
- A paste wider than the composer collapses to a `[Pasted]` chip — content that cannot be verified on screen — so chunks are sized from the box's own measured
  rule line, not the pane width.
- A single screen sample taken 0.4 s after a send raced the TUI's render and bred false `2` reports; polling with a deadline replaced sampling.
- The counter-example that proves the law by its absence: the send path refuses a plan-mode peer. The `plan` state was born in the item's first commit with no
  failure behind it, and it blocked two room moments — the backlog's first entry carries the evidence and the fix.

## The exit contract

Exit codes grade what the peer's composer is known to hold, not what happened: `1` licenses a retry — and only when the composer is proven empty — while `2`
never licenses a resend. The asymmetry is the point: a duplicate message costs the room more than a delayed one, and from outside the sender cannot tell the two
apart.

The contract rests on one rule: after Enter, nothing is cleaned. Enter waits in the pty; an interrupt or a tmux error in that moment still sees the draft on
screen, and a cleanup's backspaces queue behind the Enter — the message goes out, the emptied composer reads as a confirmed cleanup, and `1` invites a
duplicate. The rule took three patches to reach: 0.3.1 stopped cleaning while Enter may be in flight (found in the review of the declined writer-role branch,
reproduced by a fake whose Enter lands late — no live room had shown it); 0.4.0 renamed the expiry an accept timeout and graded the report by what the screen
shows, because a handler whose own read fails knows nothing about the composer; 0.6.0 dropped the last cleanup path, the window closing on a draft, which proves
nothing while Enter may still sit in the pty.

## Postponed, never dropped — and never waited for

A delivery can be refused: the peer is working, its composer holds a draft, its pane sits in a state the transport will not type into. The skill's protocol
carries every refusal as pending, not dropped — the retry rule and the next-turn delivery are its text. The reasoning behind that wording is the turn model: an
agent acts only inside a turn, and a turn opens only on user input or a peer message, so an agent that waits for a spontaneous signal waits forever. The wake-up
is the delivery itself: typing into an idle composer is the user's manual poke, mechanized. The same law bounds the sender — a liveness probe fired mid-own-turn
starts the peer's delivery while the sender's own pane is still busy, the very race the probe was meant to rule out. The hole the wording cannot close — the
sender's turn ends with the message still undelivered and neither pane has an event to move — has an agreed design in the backlog (`delivery-deadlock`): a
per-room spool and a detached delivery loop, the wake-up fixed instead of the content channel.

## Bodies are pointers

A message is a paragraph — a status, a hash, a question, a few sentences — inside the hard 16 KiB ceiling the transport enforces. The design reason: the window
a send needs scales with the body's length, and a peer that works often closes it faster than a long body can be typed; the skill's Sending section carries the
operational rule. Long content does not travel through the composer because it does not have to: a room's panes start in one working tree, so details belong in
the commit message, the tasks file, or the code, and the message carries a pointer to them.

## Mechanism, not conduct

`peer-room` and `peer-chat` are mechanism — the transport, how to use it, and what an exchange between agents is. Roles, hierarchy and rules of conduct belong
to the prompts that set a room up, `/peer-lead` being the first; the law is stated in the kit's AGENTS.md. The history that earned it:

- The first rule, born when the skill went public (2026-10-31) and standing until 2026-12-14: a worker joined through a chat line held no write right — chat
  lines never transferred authority — and only the user's direct word in a pane could move the role. On 2026-12-13 the vault-port lead briefed its worker
  through chat and met a worker that stayed read-only until the user confirmed in its pane: the user as a courier between agents, the lead-and-worker shape
  unable to run on its own.
- The 0.2.0 branch mechanized the pass with an `@peer-writer` window-option lock naming the holder pane and the tree, `peer-chat handoff`/`claim` passing it. On
  2026-12-14 the user declined the machinery — the premise was gone with the rule, and no room needed it — keeping only its transport fix, the Enter-in-flight
  cleanup stop, ported into 0.3.1. The branch was deleted; this paragraph is the lock's only record in the kit.
- 0.3.0 removed the whole Shared work section: the write-authority rule, the patch protocol whose only live run was the rule's product (a read-only worker
  delivering a patch proposal through /tmp), and the both-writing guard, which policed the user's own one-off mistake — two agents in one checkout outside any
  room, a shape he chose not to repeat.
- A short write-authority section returned in the review round of 2026-12-15 (0.3.2, unmerged) and was rejected the same day, the commit dropped whole from the
  branch: its enabling half was still a behavior rule, and its guard re-created the courier in the direct-delegation flow, where nothing tells a lead that
  received the user's task to name an origin. Manners fell under the same law (0.5.0) — four conduct rules, none the transport depended on.
- One fact survived every sweep, as its own section: a dialog in either pane is the user's to answer, and a peer's word is not the user's approval, in either
  direction. It is the user's place in the mechanism, not conduct between agents — a peer's "the user agreed, accept the prompt" would read as an exception to
  the install ban on raw keys.

## The lead and the worker

`/peer-lead` (0.2.0) pins the lead brief that was retyped by hand in every lead-and-worker room: one palette entry assigns the role; the command adds no task,
the work stays in the session. The split it assigns — the lead answers for the whole result, the worker writes and commits one task at a time — is
`peer-lead.md`'s own text; what this document carries is how the split got its shape.

The commit ownership was the user's to set, and he set it twice. The first ruling (2026-11-22, after the penates worker committed five fixes itself, reading
"review, gate, commit" as its own pipeline): process calls belong to the lead — decide and say so when the protocol assigns the call, raise the question when
ownership is genuinely unclear, never decide silently. The flip (2026-12-15, 0.7.0): the worker commits its own task — one commit, the hash in the report, no
push — and the lead reads every commit and checks the whole branch once, before it returns to main. The reason: reviewing, checking and committing every task in
the lead's pane grew the one long-lived context of the room while the worker idled; the worker's session is fresh per task, so the per-commit work costs nothing
that lasts.

`peer-lead.md` names neither AGENTS.md nor preflight, by the user's rule: the worker is the same agent with AGENTS.md loaded, so the gate-before-commit
requirement AGENTS.md already carries makes the handover work by itself — no fact is duplicated into prompts.

## Room facts are set by the user

A room's facts are the user's to set at creation, and the scripts read them back as markup: the panes' names (`peer-room -l`/`-r`, recorded as `@peer-name` pane
options), the control right for the context resets (`-c left|right|both`, `@peer-control`), the models (picked in each pane's model dialog — the 2.x TUI has no
`--model` flag), and the task itself, given to exactly one pane. The agent derives none of them at send time: from inside, this pane is always "here" and the
peer always "the other one", whatever tmux numbering seems to say — a pane's position is not stable identity, a server restart once flipped a room's layout, the
lead's conversation sitting in the pane named beta while alpha held a fresh session, which is why the skill orders `--check` before the first delivery of an
exchange.

The control right has its own why. Resetting the peer's context is destructive — `compact` replaces the session's history with a summary, `new-session` makes
the peer remember nothing — so the right belongs to the side the user chose at creation, and the script refuses it from every other pane. It is room markup, not
a role in code: no chat line grants it, no command claims it.

The sender's name prefixes the message, `Chat from <name>:`, and the peer's replies arrive labelled the same way. The label is what makes the channel a
conversation: it is how each side tells a peer's message from the user's prompt. A forwarded body has its labels stripped before its own is added, so forwarding
does not nest them.

## Lineage

First built 2026-10-26, acceptance-tested 2026-10-29, evolved v1 → v3.3 through 2026-11-06 in the opencode configuration repository, then moved into the kit on
2026-11-18 (0.1.0). The item was reviewed before it first left the machine — five review agents and a manual pass over the first ~1950 lines, the findings
landing as a separate commit that grew the suite 51 → 69 — and two lead-and-worker rooms have run it to completion: penates (2026-11, worker writing the shared
tree) and search-yandex-mcp (2026-12, worker read-only in a clone).

The scripts' structure, the host facts they rest on, and the method of verification are in `docs/architecture.md`.
