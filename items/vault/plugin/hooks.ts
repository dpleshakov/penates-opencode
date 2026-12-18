/**
 * The hook layer's testable half: which sessions get the vault's start view,
 * which lose the vault tools, and when a finished session deserves its one
 * nudge. Pure state and decisions; index.ts owns the wiring to the SDK.
 */

import { isTopLevel, marksAsWrite, TOOL_SPECS, type SessionFacts, type ToolOutput } from "./adapter.ts"
import { VaultError, errorText, type FormatState } from "./core/index.ts"

export { isTopLevel }

/** The vault tools in the spellings a toolset can carry: the effective id
 * (`vault_read`) and the Code Mode name (`vault.read`). Derived from the
 * adapter's spec list, so a seventh tool is removed from a child's toolset
 * without this list ever hearing of it. */
export const VAULT_TOOL_IDS: ReadonlySet<string> = new Set(
  TOOL_SPECS.flatMap((tool) => [`vault_${tool.name}`, `vault.${tool.name}`]),
)

/** Tools whose completed calls count as work that changed something. */
export const MUTATING_TOOLS: ReadonlySet<string> = new Set(["edit", "write", "patch"])

/** The shell tool's name: its calls count in bulk, one by one. */
export const SHELL_TOOL = "shell"

/** How many shell calls alone pass the work threshold. */
export const SHELL_CALLS = 5

/** The ask both nudge texts carry. */
const NUDGE_ASK =
  "If any of this work should survive into the next session — a decision, a lesson, " +
  "a state no repository shows — write it now with vault.write. Otherwise ignore this message."

/** The nudge when the user closes the session: it arrives as a synthetic
 * message the moment the session is archived — the last chance to save
 * what the session learned. */
export const ARCHIVED_NUDGE_TEXT = `This session is being archived, and nothing was written to the vault. ${NUDGE_ASK}`

/** The nudge on the idle path, where nobody archives anything: the session
 * sits quiet after work it never wrote down. */
export const IDLE_NUDGE_TEXT = `This session sits idle, and nothing was written to the vault. ${NUDGE_ASK}`

/** What the plugin tracks per session: its kind, its frozen start view and
 * the format it froze at, and the counters behind the nudge decision. */
export interface SessionState {
  /** Fixed once, on the session's first model call: the conversation's own. */
  topLevel: boolean
  /** The frozen start view text; children never have one. */
  view?: string
  /** The format state the view was frozen with; undefined until a view
   * froze — and again after a migration unfroze it. */
  format?: FormatState
  wrote: boolean
  nudged: boolean
  mutating: number
  shells: number
}

/** Opens and remembers each session's state; one map for a server's
 * lifetime, keyed by session id. */
export class SessionTracker {
  private readonly sessions = new Map<string, SessionState>()

  /** The state, created on the session's first appearance with its kind. */
  open(sessionID: string, topLevel: boolean): SessionState {
    let state = this.sessions.get(sessionID)
    if (state === undefined) {
      state = { topLevel, wrote: false, nudged: false, mutating: 0, shells: 0 }
      this.sessions.set(sessionID, state)
    }
    return state
  }

  peek(sessionID: string): SessionState | undefined {
    return this.sessions.get(sessionID)
  }

  /** Drops the session's state; a deleted session will not be seen again. */
  forget(sessionID: string): void {
    this.sessions.delete(sessionID)
  }
}

/** The session's start view, frozen on first sight: one computation, one
 * text, every later call of the session returns it unchanged — a system
 * prefix that shifts mid-flight drops the prompt cache. The format read
 * travels with it: the pair the nudge decision weighs at archive time,
 * and the pair a migration resets together. */
export async function frozenView(
  state: SessionState,
  compute: () => Promise<string>,
  format?: () => Promise<FormatState>,
): Promise<string> {
  if (state.view === undefined) {
    state.view = await compute()
    if (format !== undefined) state.format = await format()
  }
  return state.view
}

/** A migration that swapped the vault in unfreezes the session's start
 * view: the tools work from that moment, and the next model call computes
 * the real pockets instead of repeating the notice. The format read goes
 * with it — the next freeze reads both again. One prompt-cache drop in the
 * session that moved the vault is the accepted price. */
export function unfreezeView(state: SessionState): void {
  state.view = undefined
  state.format = undefined
}

/** Whether the session owes a start view right now: a conversation of its
 * own whose view is not frozen — the first model call, or the call after
 * a migration unfroze the stale one. A child never freezes one. */
export function needsFreeze(state: SessionState | undefined): boolean {
  return state !== undefined && state.topLevel && state.view === undefined
}

/** Takes the vault tools out of a child session's toolset, in place. */
export function removeVaultTools(tools: Record<string, unknown>): void {
  for (const id of VAULT_TOOL_IDS) delete tools[id]
}

/** Counts one completed tool call toward the work threshold. */
export function noteToolCall(state: SessionState, tool: string): void {
  if (MUTATING_TOOLS.has(tool)) state.mutating++
  else if (tool === SHELL_TOOL) state.shells++
}

/** One completed vault call, applied to the session's state: a landed
 * write — or a stamped dream — silences the nudge, and a migration that
 * swapped the vault in unfreezes the session's frozen start view. A call
 * that only read — a view, a search, a review, a dream program, a dry
 * migration — landed nothing. */
export function noteVaultResult(state: SessionState, tool: string, input: unknown, output: string | ToolOutput): void {
  if (marksAsWrite(tool, input)) state.wrote = true
  if (typeof output !== "string" && output.unfreeze === true) unfreezeView(state)
}

/** The formats a session may still be nudged on: the two writable ones.
 * Every other state — and any state a later plugin adds — locks the vault:
 * every vault tool but `vault.migrate` refuses on it, and a nudge would
 * send the session to write into refusals. A format never read (undefined)
 * does not silence: the write's own refusal says what is wrong. */
export const OPEN_FORMATS: ReadonlySet<FormatState> = new Set<FormatState>(["fresh", "current"])

/** Whether the session's frozen format is one the tools refuse: such a
 * session re-reads the vault's format on every model call, and unfreezes
 * its stale view when another session moved the vault. */
export function formatBlocked(format: FormatState | undefined): boolean {
  return format !== undefined && !OPEN_FORMATS.has(format)
}

/** Whether the session gets its one nudge: a conversation of its own, real
 * work behind it, nothing written to the vault, not nudged before — and a
 * format that does not already lock the vault. */
export function shouldNudge(state: SessionState | undefined): boolean {
  if (state === undefined || !state.topLevel) return false
  if (formatBlocked(state.format)) return false
  return !state.wrote && !state.nudged && (state.mutating >= 1 || state.shells >= SHELL_CALLS)
}

/** Refuses a child session's call to a vault tool. The toolset pruning keeps
 * the names out of a child's direct toolset; the Code Mode catalog is built
 * elsewhere, so the executor carries the guarantee. */
export function guardVaultCall(facts: SessionFacts): void {
  if (!isTopLevel(facts)) {
    throw new VaultError(
      "child-session",
      "the vault tools serve top-level sessions only; a subagent session has no vault of its own",
    )
  }
}

/** The event the pump serves, in the shape the host yields it: a type
 * naming the moment, and the session it is about. Whatever else rides on
 * the event travels with it. */
export interface VaultEvent {
  type: string
  data: { sessionID: string }
}

/** How long the pump waits before it subscribes again after a break. */
export const RESUBSCRIBE_MS = 1_000

/** The event pump: one handler over subscriptions that renew themselves.
 * A transport that drops mid-stream ends the `for await` — or throws;
 * either way the pump logs it, waits, and subscribes again, so the archive
 * nudge survives a broken connection for the plugin's whole life. A
 * handler's own failure is logged and the stream goes on. Only `signal`
 * ends the loop. */
export async function pumpEvents(deps: {
  /** One subscription; called again after every break. */
  subscribe: () => AsyncIterable<VaultEvent>
  handle: (event: VaultEvent) => Promise<void>
  /** The plugin's lifetime: aborted on teardown, and the only way out. */
  signal: AbortSignal
  log: (message: string) => void
  wait: (ms: number) => Promise<void>
}): Promise<void> {
  while (!deps.signal.aborted) {
    try {
      for await (const event of deps.subscribe()) {
        if (deps.signal.aborted) return
        try {
          await deps.handle(event)
        } catch (error) {
          deps.log(`[vault] the event handler failed (${errorText(error)})`)
        }
      }
      if (deps.signal.aborted) return
      deps.log(`[vault] the event stream ended; resubscribing in ${RESUBSCRIBE_MS}ms`)
    } catch (error) {
      if (deps.signal.aborted) return
      deps.log(`[vault] the event stream failed (${errorText(error)}); resubscribing in ${RESUBSCRIBE_MS}ms`)
    }
    await deps.wait(RESUBSCRIBE_MS)
  }
}
