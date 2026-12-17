/**
 * The hook layer's testable half: which sessions get the vault's start view,
 * which lose the vault tools, and when a finished session deserves its one
 * nudge. Pure state and decisions; index.ts owns the wiring to the SDK.
 */

import { isTopLevel, type SessionFacts } from "./adapter.ts"
import { VaultError, type FormatState } from "./core/index.ts"

export { isTopLevel }

/** The vault tools in the spellings a toolset can carry: the effective id
 * (`vault_read`) and the Code Mode name (`vault.read`). A child session's
 * request must see neither. */
export const VAULT_TOOL_IDS = [
  "vault_read",
  "vault_search",
  "vault_write",
  "vault_review",
  "vault_dream",
  "vault_migrate",
  "vault.read",
  "vault.search",
  "vault.write",
  "vault.review",
  "vault.dream",
  "vault.migrate",
] as const

/** Tools whose completed calls count as work that changed something. */
export const MUTATING_TOOLS: ReadonlySet<string> = new Set(["edit", "write", "patch"])

/** The shell tool's name: its calls count in bulk, one by one. */
export const SHELL_TOOL = "shell"

/** How many shell calls alone pass the work threshold. */
export const SHELL_CALLS = 5

/** What the one nudge says. It arrives as a synthetic message the moment the
 * session is archived — the last chance to save what the session learned. */
export const NUDGE_TEXT =
  "This session is being archived, and nothing was written to the vault. " +
  "If any of this work should survive into the next session — a decision, a lesson, " +
  "a state no repository shows — write it now with vault.write. Otherwise ignore this message."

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

/** The locked formats that silence the archive nudge: every state but
 * `fresh` and `current`. The session froze on the notice and must not be
 * told to write into a vault every tool refuses — an unknown root is
 * locked the same way. A format never read (undefined) does not silence:
 * the write's own refusal says what is wrong. */
export const SILENCED_FORMATS: ReadonlySet<FormatState> = new Set<FormatState>(["legacy", "older", "newer", "unknown", "torn"])

/** Whether the session gets its one nudge: a conversation of its own, real
 * work behind it, nothing written to the vault, not nudged before — and a
 * format that does not already lock the vault. */
export function shouldNudge(state: SessionState | undefined): boolean {
  if (state === undefined || !state.topLevel) return false
  if (state.format !== undefined && SILENCED_FORMATS.has(state.format)) return false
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
