import assert from "node:assert/strict"
import { test } from "node:test"

import {
  MUTATING_TOOLS,
  NUDGE_TEXT,
  SHELL_CALLS,
  SHELL_TOOL,
  SessionTracker,
  SILENCED_FORMATS,
  VAULT_TOOL_IDS,
  frozenView,
  guardVaultCall,
  needsFreeze,
  noteToolCall,
  removeVaultTools,
  shouldNudge,
  unfreezeView,
  type SessionState,
} from "../hooks.ts"
import { VaultError } from "../core/index.ts"

test("the vault tools leave a child session's toolset, in both spellings, and only them", () => {
  const tools: Record<string, unknown> = {
    read: {},
    edit: {},
    vault_read: {},
    vault_search: {},
    vault_write: {},
    vault_review: {},
    vault_dream: {},
    vault_migrate: {},
    "vault.read": {},
    "vault.search": {},
    "vault.write": {},
    "vault.review": {},
    "vault.dream": {},
    "vault.migrate": {},
    execute: {},
  }
  removeVaultTools(tools)
  assert.deepEqual(Object.keys(tools).sort(), ["edit", "execute", "read"])
})

test("a state opens once per session and keeps its kind", () => {
  const tracker = new SessionTracker()
  const state = tracker.open("ses_1", true)
  // The kind is fixed at the first appearance; a later open cannot flip it.
  assert.equal(tracker.open("ses_1", false), state)
  assert.equal(state.topLevel, true)
  assert.equal(tracker.peek("ses_2"), undefined)
})

test("the frozen view computes once and never shifts; the format read travels with it", async () => {
  const tracker = new SessionTracker()
  const state = tracker.open("ses_1", true)
  let views = 0
  let formats = 0
  const compute = async () => `view ${++views}`
  const format = async () => {
    formats++
    return "legacy" as const
  }
  assert.equal(await frozenView(state, compute, format), "view 1")
  assert.equal(await frozenView(state, compute, format), "view 1")
  assert.equal(state.view, "view 1")
  assert.equal(state.format, "legacy")
  assert.equal(formats, 1)
})

test("a migrated session's view unfreezes with its format read; the counters stay", () => {
  const state: SessionState = { topLevel: true, view: "the format notice", format: "legacy", wrote: false, nudged: false, mutating: 2, shells: 0 }
  unfreezeView(state)
  assert.equal(state.view, undefined)
  assert.equal(state.format, undefined)
  assert.equal(state.mutating, 2)
})

test("a view is owed to a top-level session without one; a child never owes one", () => {
  const opened: SessionState = { topLevel: true, wrote: false, nudged: false, mutating: 0, shells: 0 }
  assert.equal(needsFreeze(undefined), false)
  assert.equal(needsFreeze(opened), true)
  assert.equal(needsFreeze({ ...opened, view: "the notice" }), false)
  const child: SessionState = { ...opened, topLevel: false }
  assert.equal(needsFreeze(child), false)
  // The call after a migration unfroze the view owes one again.
  const migrated: SessionState = { ...opened, view: "the notice", format: "legacy" }
  unfreezeView(migrated)
  assert.equal(needsFreeze(migrated), true)
})

test("tool calls count: edit, write, patch mutate; shell piles up; the rest do not", () => {
  const tracker = new SessionTracker()
  const state = tracker.open("ses_1", true)
  for (const tool of ["edit", "read", "write", "glob", "patch", "vault_write", "vault_read"]) {
    noteToolCall(state, tool)
  }
  noteToolCall(state, SHELL_TOOL)
  noteToolCall(state, SHELL_TOOL)
  assert.deepEqual([state.mutating, state.shells], [3, 2])
  assert.deepEqual([...MUTATING_TOOLS], ["edit", "write", "patch"])
  assert.equal(SHELL_TOOL, "shell")
})

test("the nudge decision: one per session, only after real work, only unwritten, never on a locked format", () => {
  const base = (): SessionState => ({ topLevel: true, wrote: false, nudged: false, mutating: 0, shells: 0 })
  assert.equal(shouldNudge(undefined), false)
  assert.equal(shouldNudge(base()), false)
  const oneEdit = base()
  oneEdit.mutating = 1
  assert.equal(shouldNudge(oneEdit), true)
  const shellsOnly = base()
  shellsOnly.shells = SHELL_CALLS - 1
  assert.equal(shouldNudge(shellsOnly), false)
  shellsOnly.shells = SHELL_CALLS
  assert.equal(shouldNudge(shellsOnly), true)
  const child: SessionState = { ...oneEdit, topLevel: false }
  assert.equal(shouldNudge(child), false)
  const wrote = { ...oneEdit, wrote: true }
  assert.equal(shouldNudge(wrote), false)
  const nudged = { ...oneEdit, nudged: true }
  assert.equal(shouldNudge(nudged), false)
  // A known blocked format silences the nudge: it must not tell the agent
  // to write what every tool refuses. An unknown one does not — the
  // write's own refusal says what is wrong.
  for (const format of SILENCED_FORMATS) {
    assert.equal(shouldNudge({ ...oneEdit, format }), false, format)
  }
  assert.deepEqual([...SILENCED_FORMATS].sort(), ["legacy", "newer", "older", "torn"])
  assert.equal(shouldNudge({ ...oneEdit, format: "unknown" }), true)
  assert.equal(shouldNudge({ ...oneEdit, format: "current" }), true)
  assert.equal(shouldNudge({ ...oneEdit, format: "fresh" }), true)
})

test("a child session's vault call is refused outright", () => {
  const child = { id: "ses_2", parentID: "ses_1", directory: "/w" }
  const top = { id: "ses_1", parentID: null, directory: "/w" }
  assert.throws(() => guardVaultCall(child), (error: unknown) => {
    assert.ok(error instanceof VaultError)
    assert.equal(error.code, "child-session")
    assert.match(error.message, /top-level sessions only/)
    return true
  })
  assert.doesNotThrow(() => guardVaultCall(top))
})

test("the nudge text names the moment and the tool; the removal list is pinned", () => {
  assert.match(NUDGE_TEXT, /archived/)
  assert.match(NUDGE_TEXT, /vault\.write/)
  assert.deepEqual([...VAULT_TOOL_IDS], [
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
  ])
})
