import assert from "node:assert/strict"
import { test } from "node:test"

import {
  ARCHIVED_REMINDER_TEXT,
  IDLE_REMINDER_TEXT,
  MUTATING_TOOLS,
  OPEN_FORMATS,
  RESUBSCRIBE_MS,
  SHELL_CALLS,
  SHELL_TOOL,
  SessionTracker,
  VAULT_TOOL_IDS,
  formatBlocked,
  snapshotView,
  guardVaultCall,
  needsSnapshot,
  noteToolCall,
  noteVaultResult,
  subscribeLoop,
  removeVaultTools,
  shouldRemind,
  invalidateView,
  type SessionState,
  type VaultEvent,
} from "../hooks.ts"
import { TOOL_SPECS } from "../adapter.ts"
import { VaultError } from "../core/index.ts"

test("the vault tools leave a child session's toolset, in both forms, and only them", () => {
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

test("the snapshot view computes once and never shifts; the format read goes with it", async () => {
  const tracker = new SessionTracker()
  const state = tracker.open("ses_1", true)
  let views = 0
  let formats = 0
  const compute = async () => `view ${++views}`
  const format = async () => {
    formats++
    return "legacy" as const
  }
  assert.equal(await snapshotView(state, compute, format), "view 1")
  assert.equal(await snapshotView(state, compute, format), "view 1")
  assert.equal(state.view, "view 1")
  assert.equal(state.format, "legacy")
  assert.equal(formats, 1)
})

test("a migrated session's view invalidates with its format read; the counters stay", () => {
  const state: SessionState = { topLevel: true, view: "the format notice", format: "legacy", wrote: false, reminded: false, mutating: 2, shells: 0 }
  invalidateView(state)
  assert.equal(state.view, undefined)
  assert.equal(state.format, undefined)
  assert.equal(state.mutating, 2)
})

test("a view is owed to a top-level session without one; a child never owes one", () => {
  const opened: SessionState = { topLevel: true, wrote: false, reminded: false, mutating: 0, shells: 0 }
  assert.equal(needsSnapshot(undefined), false)
  assert.equal(needsSnapshot(opened), true)
  assert.equal(needsSnapshot({ ...opened, view: "the notice" }), false)
  const child: SessionState = { ...opened, topLevel: false }
  assert.equal(needsSnapshot(child), false)
  // The call after a migration invalidated the view owes one again.
  const migrated: SessionState = { ...opened, view: "the notice", format: "legacy" }
  invalidateView(migrated)
  assert.equal(needsSnapshot(migrated), true)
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

test("the reminder decision: one per session, only after real work, only unwritten, never on a locked format", () => {
  const base = (): SessionState => ({ topLevel: true, wrote: false, reminded: false, mutating: 0, shells: 0 })
  assert.equal(shouldRemind(undefined), false)
  assert.equal(shouldRemind(base()), false)
  const oneEdit = base()
  oneEdit.mutating = 1
  assert.equal(shouldRemind(oneEdit), true)
  const shellsOnly = base()
  shellsOnly.shells = SHELL_CALLS - 1
  assert.equal(shouldRemind(shellsOnly), false)
  shellsOnly.shells = SHELL_CALLS
  assert.equal(shouldRemind(shellsOnly), true)
  const child: SessionState = { ...oneEdit, topLevel: false }
  assert.equal(shouldRemind(child), false)
  const wrote = { ...oneEdit, wrote: true }
  assert.equal(shouldRemind(wrote), false)
  const reminded = { ...oneEdit, reminded: true }
  assert.equal(shouldRemind(reminded), false)
  // The reminder is cleared by every state but the two writable ones — the
  // allowlist decides, so a state added later locks too. Unknown clears:
  // it is a known state, and every tool refuses on it. A format never read
  // (undefined) keeps the reminder — the write's own refusal says what is wrong.
  assert.deepEqual([...OPEN_FORMATS].sort(), ["current", "fresh"])
  for (const format of ["legacy", "older", "newer", "unknown", "interrupted"] as const) {
    assert.equal(formatBlocked(format), true, format)
    assert.equal(shouldRemind({ ...oneEdit, format }), false, format)
  }
  assert.equal(formatBlocked(undefined), false)
  assert.equal(formatBlocked("fresh"), false)
  assert.equal(formatBlocked("current"), false)
  assert.equal(shouldRemind({ ...oneEdit, format: "current" }), true)
  assert.equal(shouldRemind({ ...oneEdit, format: "fresh" }), true)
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

test("a completed vault call is noted: a landed write clears, a migration invalidates, the rest do nothing", () => {
  const base = (): SessionState => ({ topLevel: true, view: "the notice", format: "legacy", wrote: false, reminded: false, mutating: 0, shells: 0 })

  const written = base()
  noteVaultResult(written, "write", { pocket: "p", topic: "t", kind: "memory", text: "landed" }, "entry 2026-12-14 — appended — p/t")
  assert.equal(written.wrote, true)
  assert.equal(written.view, "the notice")

  const closed = base()
  noteVaultResult(closed, "dream", { done: "replayed two sessions" }, "logged: /vault/_dreams.md")
  assert.equal(closed.wrote, true)

  const brief = base()
  noteVaultResult(brief, "dream", {}, "the dream brief")
  assert.equal(brief.wrote, false)

  const read = base()
  noteVaultResult(read, "search", { query: "anything" }, "no hits")
  assert.equal(read.wrote, false)

  const migrated = base()
  noteVaultResult(migrated, "migrate", {}, { content: "vault migration — migrated", invalidate: true })
  assert.equal(migrated.wrote, false)
  assert.equal(migrated.view, undefined)
  assert.equal(migrated.format, undefined)

  const refused = base()
  noteVaultResult(refused, "migrate", {}, { content: "vault migration — refused" })
  assert.equal(refused.view, "the notice")
  assert.equal(refused.format, "legacy")

  const dry = base()
  noteVaultResult(dry, "migrate", { dry: true }, { content: "vault migration — dry-run" })
  assert.equal(dry.wrote, false)
  assert.equal(dry.view, "the notice")
})

test("the two reminder texts name their own moment and the same ask", () => {
  assert.match(ARCHIVED_REMINDER_TEXT, /being archived/)
  assert.doesNotMatch(ARCHIVED_REMINDER_TEXT, /\bidle\b/)
  assert.match(IDLE_REMINDER_TEXT, /\bidle\b/)
  assert.doesNotMatch(IDLE_REMINDER_TEXT, /archived/)
  for (const text of [ARCHIVED_REMINDER_TEXT, IDLE_REMINDER_TEXT]) {
    assert.match(text, /nothing was written to the vault/)
    assert.match(text, /vault\.write/)
  }
})

test("the removal list carries every tool in both forms, derived from the specs", () => {
  assert.ok(TOOL_SPECS.length >= 6)
  for (const tool of TOOL_SPECS) {
    assert.ok(VAULT_TOOL_IDS.has(`vault_${tool.name}`), `vault_${tool.name}`)
    assert.ok(VAULT_TOOL_IDS.has(`vault.${tool.name}`), `vault.${tool.name}`)
  }
  assert.equal(VAULT_TOOL_IDS.size, TOOL_SPECS.length * 2)
})

/** A finite stream of the given events. */
async function* streamOf(events: VaultEvent[]): AsyncIterable<VaultEvent> {
  yield* events
}

/** A stream that delivers one event and then breaks, like a dropped
 * transport. */
async function* brokenStream(event: VaultEvent): AsyncIterable<VaultEvent> {
  yield event
  throw new Error("transport dropped")
}

test("the loop serves events across ended and broken streams, and stops only on abort", async () => {
  const controller = new AbortController()
  const handled: string[] = []
  const logs: string[] = []
  const waits: number[] = []
  let subscriptions = 0
  const streams: Array<() => AsyncIterable<VaultEvent>> = [
    () => streamOf([{ type: "session.deleted", data: { sessionID: "ses_1" } }]),
    () => streamOf([{ type: "session.archived", data: { sessionID: "ses_2" } }]),
    () => brokenStream({ type: "session.archived", data: { sessionID: "ses_3" } }),
  ]
  const loop = subscribeLoop({
    subscribe: () => {
      const next = streams[subscriptions++]
      if (next === undefined) controller.abort() // the cap: enough streams seen
      return next === undefined ? streamOf([]) : next()
    },
    handle: async (event) => {
      handled.push(`${event.type}:${event.data.sessionID}`)
    },
    signal: controller.signal,
    log: (message) => logs.push(message),
    wait: async (ms) => {
      waits.push(ms)
    },
  })
  await loop
  assert.deepEqual(handled, ["session.deleted:ses_1", "session.archived:ses_2", "session.archived:ses_3"])
  assert.equal(logs.filter((line) => /stream ended/.test(line)).length, 2, logs.join(" | "))
  assert.equal(logs.filter((line) => /stream failed \(transport dropped\)/.test(line)).length, 1, logs.join(" | "))
  assert.deepEqual(waits, [RESUBSCRIBE_MS, RESUBSCRIBE_MS, RESUBSCRIBE_MS])
  assert.ok(subscriptions >= 4)
})

test("a handler that throws is logged, and the stream goes on", async () => {
  const controller = new AbortController()
  const handled: string[] = []
  const logs: string[] = []
  const loop = subscribeLoop({
    subscribe: () =>
      streamOf([
        { type: "session.archived", data: { sessionID: "ses_1" } },
        { type: "session.archived", data: { sessionID: "ses_2" } },
      ]),
    handle: async (event) => {
      if (event.data.sessionID === "ses_1") throw new Error("no such session")
      handled.push(event.data.sessionID)
      controller.abort() // the second event done: the run is over
    },
    signal: controller.signal,
    log: (message) => logs.push(message),
    wait: async () => {},
  })
  await loop
  assert.deepEqual(handled, ["ses_2"])
  assert.equal(logs.filter((line) => /handler failed \(no such session\)/.test(line)).length, 1, logs.join(" | "))
  assert.equal(logs.some((line) => /stream failed/.test(line)), false, logs.join(" | "))
})

test("an aborted loop never subscribes; an abort during delivery exits within the turn", async () => {
  const controller = new AbortController()
  controller.abort()
  let subscriptions = 0
  await subscribeLoop({
    subscribe: () => {
      subscriptions++
      return streamOf([])
    },
    handle: async () => {},
    signal: controller.signal,
    log: () => {},
    wait: async () => {},
  })
  assert.equal(subscriptions, 0)

  const live = new AbortController()
  const waits: number[] = []
  let deliveries = 0
  await subscribeLoop({
    subscribe: () =>
      streamOf([
        { type: "session.archived", data: { sessionID: "ses_1" } },
        { type: "session.deleted", data: { sessionID: "ses_1" } },
      ]),
    handle: async (event) => {
      deliveries++
      if (event.type === "session.archived") live.abort()
    },
    signal: live.signal,
    log: () => {},
    wait: async (ms) => {
      waits.push(ms)
    },
  })
  assert.equal(deliveries, 1) // the event after the abort never runs
  assert.deepEqual(waits, []) // and no resubscribe was waited for
})
