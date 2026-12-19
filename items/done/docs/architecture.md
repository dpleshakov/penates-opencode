# Architecture

The plugin is a single `tui.ts` installed into `plugins/done/`. The facts below are the v2 TUI plugin API it rests on, observed against the host source and live
use; a change of host line re-derives them.

## Host facts

- A local v2 plugin is auto-discovered from `plugins/<name>/` — a directory; a single `tui.ts` is a valid entry, and no `opencode.json` wiring is needed:
`@opencode/plugin/tui` resolves.
- Commands register through `context.keymap.layer`; slash names and palette entries come with the command.
- The session cache in `context.data` patches itself from session events (renamed, archived, unarchived), so the plugin reads fresh state without re-fetching
after its own update.
- Session pins are client-local TUI state; a plugin cannot touch them. The mark archives without unpinning, and unpinning stays manual.

## Design of the update path

- One `session.update` call carries both the title and the archived flag: marking and archiving are one action, not two.
- The payload carries only the fields that actually change. A no-op rename still bumps the session's `time_updated` and reorders the session list, so the plugin
reads the current state first and reports an empty change as "already done" instead of writing.
- Every failure path ends in an error toast. A failed session read or update must not leave the command silently dead.

## Verification method

Truth lives in the API, not on the screen: screen text proves only UI facts — a toast rendered, a command listed. A change is verified by checking session state
through the API before and after; screen-level behavior is driven through a pseudo-tty with the output stripped of escape sequences.
