# Architecture

The port is one flat file, `done.ts`, installed as `plugins/done.ts`. The findings below came from the v1 host source (the v1.15.10 tag); they are the contract
the port is written against, and its only guarantee — the port has not run on a live v1 host, so the contract plus a syntax check at translation time is all
that stands behind it.

- Discovery: v1 auto-loads flat files from `{plugin,plugins}/*.{ts,js}` in the config directories. Directories are not discovered — the opposite of v2, which
discovers only directories. This is why the variant pair writes to disjoint paths.
- Module shape: `export default { id: "done", tui: async (api) => {} }`; a path plugin must export its id. The api is the v1 TuiPluginApi — no data cache,
unlike v2's `context.data`, so the session is read on each command.
- Commands go through the legacy `api.command` shim (v1's plugin-facing API, mapped onto keymap.registerLayer). A tui-only flat plugin brings two noise sources
  with it: a deprecation warning the shim prints and a server-side error it swallows ("must default export an object with server()").
- Route: `api.route.current` is `{ name: "session", params: { sessionID } }`.
- Session read: `api.client.session.get({ sessionID }, { throwOnError: true })` → `result.data` — `{ title, time: { archived?: number } }`.
- Session update: `{ sessionID, title?, time: { archived: timestamp | null } }` — a timestamp archives, null restores. The v1 SDK's generated type narrows
`archived` to number, but the server schema is NullOr and null works at runtime; the port sends it.
- Type-only imports (`import type ... from "@opencode-ai/plugin/tui"`) are erased at runtime, so they carry no dependency.
