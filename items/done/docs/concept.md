# Concept

Done marks sessions as finished: `/done` prefixes the session title with `[DONE]` and archives it, `/undone` reverses both. The mark exists for the session list
— the one place a finished session stays visible — so closing work leaves a trace without keeping the session pinned open. The plugin is a port: the same idea
ran first on an opencode v1 machine in another project, and this item is its v2 rewrite against the TUI plugin API.

## The variant pair

One capability, two items: `done` for the opencode v2 line, `done-v1` for v1. The v2 form is the norm — the bare id — and the v1 form the exotic, marked by the
`opencode-v1` tag. Penates installs both without complaint when their paths are disjoint, because its exclusion is ownership-based; the either-or is carried by
the tags and the kit README. The wrong-variant failure is asymmetric: a v1 flat file on a v2 machine is picked up by the server's hot reload and warns on every
load while the file stays unchanged; the v2 directory on a v1 machine is simply not discovered.

The plugin's structure and the host facts it rests on are in `docs/architecture.md`.
