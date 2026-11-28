/**
 * Reminder injection for the ask agent (agents/ask.md).
 */
import { Plugin } from "@opencode/plugin"

// The agent defined in agents/ask.md. The reminder stops injecting silently
// if the filename changes without this constant following.
const agent = "ask"

const reminder = `<system-reminder>
You are in Ask mode: conversation only. Editing tools, shell, subagents, and todo are denied
by this mode's permissions and are absent from your toolset. If the task needs them, do not
look for workarounds — say so and ask the user to switch to build or plan.
</system-reminder>`

export default Plugin.define({
  id: "ask",
  async setup(ctx) {
    await ctx.session.hook("context", (event) => {
      if (event.agent !== agent) return
      // Before the trailing user message, matching where the core Plan mode
      // reminder lands, so the cached prefix stays warm.
      const at =
        event.messages.at(-1)?.role === "user" ? event.messages.length - 1 : event.messages.length
      event.messages.splice(at, 0, { role: "user", content: [{ type: "text", text: reminder }] })
    })
  },
})
