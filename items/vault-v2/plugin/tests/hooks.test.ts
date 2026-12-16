import assert from "node:assert/strict"
import { test } from "node:test"

import {
  MUTATING_TOOLS,
  NUDGE_TEXT,
  SHELL_CALLS,
  SHELL_TOOL,
  SessionTracker,
  VAULT_TOOL_IDS,
  frozenView,
  guardVaultCall,
  noteToolCall,
  removeVaultTools,
  shouldNudge,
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
    "vault.read": {},
    "vault.search": {},
    "vault.write": {},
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

test("the frozen view computes once and never shifts", async () => {
  const tracker = new SessionTracker()
  const state = tracker.open("ses_1", true)
  let calls = 0
  const compute = async () => `view ${++calls}`
  assert.equal(await frozenView(state, compute), "view 1")
  assert.equal(await frozenView(state, compute), "view 1")
  assert.equal(calls, 1)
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

test("the nudge decision: one per session, only after real work, only unwritten", () => {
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
    "vault.read",
    "vault.search",
    "vault.write",
    "vault.review",
    "vault.dream",
  ])
})
