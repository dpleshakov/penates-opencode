/**
 * The plugin entry: the thin glue between the adapter, the hooks and the
 * OpenCode plugin SDK. Everything testable — the tool contracts as data, the
 * mapping onto core calls, session facts, the hook decisions — lives in
 * adapter.ts and hooks.ts; this file wires.
 */

import { Plugin } from "@opencode/plugin"

import { NAMESPACE_DESCRIPTION, TOOL_SPECS, isTopLevel, marksAsWrite, sessionFactsOf, type SessionList } from "./adapter.ts"
import { NUDGE_TEXT, SessionTracker, frozenView, guardVaultCall, needsFreeze, noteToolCall, removeVaultTools, shouldNudge, unfreezeView } from "./hooks.ts"
import { Vault, defaultVaultRoot } from "./core/index.ts"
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
            const output = await tool.run(input, session, vault, list)
            const content = typeof output === "string" ? output : output.content
            // A landed write is the one thing that silences the nudge; a
            // session the context hook never saw has no state to mark,
            // and a call that only read — a view, a search, a review, a
            // dream program, a migration — landed nothing. A migration
            // that swapped the vault in makes the frozen view stale: the
            // next model call computes the real pockets.
            const state = tracker.peek(context.sessionID)
            if (state !== undefined) {
              if (marksAsWrite(tool.name, input)) state.wrote = true
              if (typeof output !== "string" && output.unfreeze === true) unfreezeView(state)
            }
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
    // user's opencode.json applies after both and wins wherever it speaks
    // (its own system, mode, permissions, `disabled`); we don't fight it.
    await ctx.agent.transform((editor) => {
      // Nothing to patch when no plan agent exists — editor.update would
      // create one.
      if (editor.get("plan") === undefined) return
      editor.update("plan", (item) => {
        const instructions = item.instructions
        if (instructions === undefined) {
          console.warn("[vault] the plan agent carries no instructions; the vault carve-out was skipped")
          return
        }
        const patch = (text: string): string => {
          const result = allowVaultMemory(text)
          if (!result.replaced) {
            console.warn("[vault] the plan instruction no longer carries the built-in file ban; the vault carve-out was appended instead")
          }
          return result.text
        }
        if (typeof instructions === "string") item.instructions = patch(instructions)
        else instructions.selected = patch(instructions.selected)
      })
    })

    // The start view rides in the system of every top-level model call,
    // frozen on the session's first — and frozen again when a migration
    // unfroze it: the vault it froze is gone. A child's toolset loses the
    // vault tools instead. The format read travels with the view.
    await ctx.session.hook("context", async (event) => {
      let state = tracker.peek(event.sessionID)
      if (state === undefined || needsFreeze(state)) {
        const facts = sessionFactsOf(await ctx.session.get({ sessionID: event.sessionID }))
        if (state === undefined) state = tracker.open(event.sessionID, isTopLevel(facts))
        if (needsFreeze(state)) {
          await frozenView(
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

    // The work counter behind the nudge: completed calls of the session's
    // own tools.
    await ctx.tool.hook("execute.after", (event) => {
      if (event.status !== "completed") return
      const state = tracker.peek(event.sessionID)
      if (state !== undefined) noteToolCall(state, event.tool)
    })

    // One nudge per session, at the moment the user closes it — or, with
    // idleNudge on, the first time the session sits idle after that work.
    const nudge = async (sessionID: string): Promise<void> => {
      const state = tracker.peek(sessionID)
      if (!shouldNudge(state) || state === undefined) return
      state.nudged = true
      try {
        await ctx.session.synthetic({ sessionID, text: NUDGE_TEXT })
      } catch {
        state.nudged = false
      }
    }

    const controller = new AbortController()
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: ["session.archived", "session.deleted"],
        signal: controller.signal,
      })) {
        if (event.type === "session.deleted") {
          tracker.forget(event.data.sessionID)
          continue
        }
        await nudge(event.data.sessionID)
      }
    })()

    if (ctx.options.idleNudge === true) {
      await ctx.session.hook("experimental.idle", async (event) => {
        await nudge(event.sessionID)
      })
    }

    return () => controller.abort()
  },
})
