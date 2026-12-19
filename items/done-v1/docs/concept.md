# Concept

Done-v1 is the opencode v1 line's copy of the done capability: the same `/done` and `/undone`, the same `[DONE]` prefix and archive, written against the v1 TUI
plugin API as a flat `plugins/done.ts` file — the only form a v1 host discovers. The variant pair it belongs to, and the naming law that makes the v2 form the
norm and this one the exotic, are recorded in `items/done/docs/concept.md`.

The item is available rather than installed: it installs only on a v1 machine; a v2 machine takes `done` instead.

The port was written from the v1 host source, not by translating the v2 plugin: the two plugin APIs differ in discovery, command registration, and session
typing. The differences are recorded in `docs/architecture.md`.
