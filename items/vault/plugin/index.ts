/**
 * The plugin entry: the thin wiring between the adapter, the hooks and the
 * OpenCode plugin SDK. Everything testable — the tool contracts as data, the
 * mapping onto core calls, session facts, the hook decisions — lives in
 * adapter.ts and hooks.ts; this file wires.
 */

import { Plugin } from "@opencode/plugin"

import { NAMESPACE_DESCRIPTION, TOOL_SPECS, isTopLevel, runVaultTool, sessionFactsOf, type SessionList } from "./adapter.ts"
import {
  ARCHIVED_REMINDER_TEXT,
  IDLE_REMINDER_TEXT,
  SessionTracker,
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
} from "./hooks.ts"
import { Vault, defaultVaultRoot, errorText } from "./core/index.ts"
import { allowVaultMemory } from "./plan.ts"

export default Plugin.define({
  id: "vault",
  async setup(ctx) {
    const vault = new Vault({ root: defaultVaultRoot() })
    const tracker = new SessionTracker()

    // The dream's session listing: the host's native list, walked page by
    // page inside the adapter.
    const list: SessionList = (query) =>
      (ctx.session.list as unknown as (input: Record<string, unknown>) => Promise<unknown>)(query)

    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "vault", description: NAMESPACE_DESCRIPTION })
      for (const tool of TOOL_SPECS) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input,
          options: { namespace: "vault", codemode: true },
          execute: async (input, context) => {
            const session = sessionFactsOf(await ctx.session.get({ sessionID: context.sessionID }))
            guardVaultCall(session)
            if (tool.action !== undefined) {
              await ctx.permission.assert({
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: "tool", messageID: context.messageID, id: context.id },
                action: tool.action,
                resources: [vault.root],
                save: [vault.root],
              })
            }
            const output = await runVaultTool(tool, input, session, vault, list)
            const content = typeof output === "string" ? output : output.content
            // The rule of a landed call lives in hooks: a landed write is
            // the one thing that clears the reminder, and a migration that
            // swapped the vault in invalidates the session's snapshot —
            // the vault it captured is gone. A session the context hook never
            // saw has no state to note.
            const state = tracker.peek(context.sessionID)
            if (state !== undefined) noteVaultResult(state, tool.name, input, output)
            return { content }
          },
        })
      }
    })

    // The plan agent keeps its memory: the built-in plan instruction bans
    // touching files, and a vault write is not a file modification. The
    // built-in plan plugin assigns `instructions` wholesale and loads before
    // us, so the edit goes into the already-assigned text — a point
    // replacement of the ban sentence, falling back to an appended
    // clarification when upstream has rewritten it. A plan agent from the
    // user's opencode.json applies after both and takes precedence wherever
    // it defines something (its own system, mode, permissions, `disabled`);
    // we don't override it.
    await ctx.agent.transform((editor) => {
      // Nothing to patch when no plan agent exists — editor.update would
      // create one.
      if (editor.get("plan") === undefined) return
      editor.update("plan", (item) => {
        const instructions = item.instructions
        if (instructions === undefined) {
          console.warn("[vault] the plan agent carries no instructions; the vault exception was skipped")
          return
        }
        const patch = (text: string): string => {
          const result = allowVaultMemory(text)
          if (!result.replaced) {
            console.warn("[vault] the plan instruction no longer carries the built-in file ban; the vault exception was appended instead")
          }
          return result.text
        }
        if (typeof instructions === "string") item.instructions = patch(instructions)
        else instructions.selected = patch(instructions.selected)
      })
    })

    // The start view appears in the system of every top-level model call,
    // captured on the session's first — and captured again when it goes stale.
    // A child's toolset loses the vault tools instead. The format read
    // goes with the view.
    await ctx.session.hook("context", async (event) => {
      let state = tracker.peek(event.sessionID)
      // A session whose snapshot is a format notice re-reads the format on every
      // model call: the migration runs in the session that asked for it,
      // but the vault it unlocks is the one every other pane and tab captured
      // against — without the re-read they would carry the notice, and
      // say nothing, for as long as they live. Invalidating lets the next
      // snapshot read the real pockets. A current format pays nothing.
      if (state !== undefined && formatBlocked(state.format)) {
        const now = await vault.format()
        if (now !== state.format) invalidateView(state)
      }
      if (state === undefined || needsSnapshot(state)) {
        const facts = sessionFactsOf(await ctx.session.get({ sessionID: event.sessionID }))
        if (state === undefined) state = tracker.open(event.sessionID, isTopLevel(facts))
        if (needsSnapshot(state)) {
          await snapshotView(
            state,
            () => vault.startView({ directory: facts.directory }),
            () => vault.format(),
          )
        }
      }
      if (!state.topLevel) {
        removeVaultTools(event.tools)
        return
      }
      if (state.view !== undefined) event.system.push({ type: "text", text: state.view })
    })

    // The work counter behind the reminder: completed calls of the session's
    // own tools.
    await ctx.tool.hook("execute.after", (event) => {
      if (event.status !== "completed") return
      const state = tracker.peek(event.sessionID)
      if (state !== undefined) noteToolCall(state, event.tool)
    })

    // One reminder per session, at the moment the user closes it — or, with
    // idleReminder on, the first time the session sits idle after that work.
    // Each path carries its own text: on the idle path nobody archives
    // anything, so a text about archiving would lie about the moment.
    const reminder = async (sessionID: string, text: string, kind: string): Promise<void> => {
      const state = tracker.peek(sessionID)
      if (state === undefined || !shouldRemind(state)) return
      state.reminded = true
      try {
        await ctx.session.synthetic({ sessionID, text })
      } catch (error) {
        state.reminded = false
        // An undelivered reminder must not look like a delivered one.
        console.warn(`[vault] the ${kind} reminder was not delivered: ${errorText(error)}`)
      }
    }

    const controller = new AbortController()
    // The subscription loop renews itself: a dropped event stream
    // must not take the archive reminder down with it until the next reload.
    void subscribeLoop({
      subscribe: () => ctx.event.subscribe({ types: ["session.archived", "session.deleted"], signal: controller.signal }),
      handle: async (event) => {
        if (event.type === "session.deleted") {
          tracker.forget(event.data.sessionID)
          return
        }
        await reminder(event.data.sessionID, ARCHIVED_REMINDER_TEXT, "archive")
      },
      signal: controller.signal,
      log: (message) => console.warn(message),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })

    if (ctx.options.idleReminder === true) {
      await ctx.session.hook("experimental.idle", async (event) => {
        await reminder(event.sessionID, IDLE_REMINDER_TEXT, "idle")
      })
    }

    return () => controller.abort()
  },
})
