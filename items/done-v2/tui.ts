/**
 * TUI commands to mark a session done ([DONE] prefix + archive) and reopen it.
 */
import { Plugin } from "@opencode/plugin/tui"

const PREFIX = "[DONE] "

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export default Plugin.define({
  id: "done",
  setup(context) {
    // Both commands share one flow; `done` selects the direction. Payload fields
    // are only sent when they actually change: a no-op rename still bumps the
    // session's time_updated and would reorder the session list.
    const mark = async (done: boolean) => {
      const route = context.ui.router.current()
      if (route.type !== "session") {
        context.ui.toast.show({ title: "No session", message: "Open a session first", variant: "warning" })
        return
      }
      const sessionID = route.sessionID
      let title = ""
      let archived = false
      try {
        await context.data.session.sync(sessionID)
        const info = context.data.session.get(sessionID)
        title = info?.title ?? ""
        archived = info?.time.archived !== undefined
      } catch (error) {
        context.ui.toast.show({
          title: done ? "Failed to mark done" : "Failed to mark undone",
          message: errorMessage(error),
          variant: "error",
        })
        return
      }
      const base = title.startsWith(PREFIX) ? title.slice(PREFIX.length) : title

      const payload: { sessionID: string; title?: string; archived?: boolean } = { sessionID }
      if (done) {
        if (base.length > 0 && title !== PREFIX + base) payload.title = PREFIX + base
        if (!archived) payload.archived = true
      } else {
        if (base.length > 0 && title !== base) payload.title = base
        if (archived) payload.archived = false
      }

      const next = payload.title ?? title
      const display = next.length > 0 ? next : "Untitled session"
      if (payload.title === undefined && payload.archived === undefined) {
        context.ui.toast.show({
          title: done ? "Already done" : "Already undone",
          message: display,
          variant: "info",
        })
        return
      }

      try {
        await context.client.session.update(payload)
      } catch (error) {
        context.ui.toast.show({
          title: done ? "Failed to mark done" : "Failed to mark undone",
          message: errorMessage(error),
          variant: "error",
        })
        return
      }

      context.ui.toast.show({
        title: done ? "Marked done" : "Marked undone",
        message: display,
        variant: "success",
      })
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "done.mark",
          title: "Mark session done",
          description: "Prefix the session title with [DONE] and archive it",
          group: "Session",
          palette: true,
          slash: { name: "done" },
          run: () => mark(true),
        },
        {
          id: "done.unmark",
          title: "Reopen session",
          description: "Remove the [DONE] prefix and restore the session",
          group: "Session",
          palette: true,
          slash: { name: "undone" },
          run: () => mark(false),
        },
      ],
    }))
  },
})
