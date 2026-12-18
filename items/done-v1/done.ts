/**
 * TUI commands to mark a session done ([DONE] prefix + archive) and reopen it.
 * The v1 port of the done plugin (plugins/done/tui.ts): a v1 TUI plugin
 * default-exports { id, tui(api) } and registers commands through the legacy
 * api.command.
 */
import type { TuiPluginApi } from "@opencode-ai/plugin/tui"

const PREFIX = "[DONE] "

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

// The SDK's update type narrows time.archived to a number, but the v1 server
// schema accepts null to clear it; this local type is the honest one.
type Update = { sessionID: string; title?: string; time?: { archived: number | null } }

export default {
  id: "done",
  async tui(api: TuiPluginApi) {
    // Both commands share one flow; `done` selects the direction. Payload fields
    // are only sent when they actually change: a no-op rename still bumps the
    // session's time_updated and would reorder the session list.
    const mark = async (done: boolean) => {
      const route = api.route.current
      if (route.name !== "session") {
        api.ui.toast({ title: "No session", message: "Open a session first", variant: "warning" })
        return
      }
      const sessionID = route.params.sessionID

      let title = ""
      let archived = false
      try {
        const result = await api.client.session.get({ sessionID }, { throwOnError: true })
        const info = result.data
        title = info?.title ?? ""
        archived = info?.time.archived !== undefined
      } catch (error) {
        api.ui.toast({
          title: done ? "Failed to mark done" : "Failed to mark undone",
          message: errorMessage(error),
          variant: "error",
        })
        return
      }

      const base = title.startsWith(PREFIX) ? title.slice(PREFIX.length) : title

      const payload: Update = { sessionID }
      if (done) {
        if (base.length > 0 && title !== PREFIX + base) payload.title = PREFIX + base
        if (!archived) payload.time = { archived: Date.now() }
      } else {
        if (base.length > 0 && title !== base) payload.title = base
        if (archived) payload.time = { archived: null }
      }

      const next = payload.title ?? title
      const display = next.length > 0 ? next : "Untitled session"
      if (payload.title === undefined && payload.time === undefined) {
        api.ui.toast({
          title: done ? "Already done" : "Already undone",
          message: display,
          variant: "info",
        })
        return
      }

      try {
        await api.client.session.update(payload)
      } catch (error) {
        api.ui.toast({
          title: done ? "Failed to mark done" : "Failed to mark undone",
          message: errorMessage(error),
          variant: "error",
        })
        return
      }

      api.ui.toast({
        title: done ? "Marked done" : "Marked undone",
        message: display,
        variant: "success",
      })
    }

    const command = api.command
    if (!command) return
    command.register(() => [
      {
        title: "Mark session done",
        value: "done.mark",
        description: "Prefix the session title with [DONE] and archive it",
        category: "Session",
        slash: { name: "done" },
        onSelect: () => mark(true),
      },
      {
        title: "Reopen session",
        value: "done.unmark",
        description: "Remove the [DONE] prefix and restore the session",
        category: "Session",
        slash: { name: "undone" },
        onSelect: () => mark(false),
      },
    ])
  },
}
