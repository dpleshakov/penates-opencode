import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { Vault, dreamSourceIds, lastDream, parseDreamStamps, renderDreamProgram, selectDreamSessions, stampMillis, type SessionRow } from "../core/index.ts"
import { dreamVault, timeMillis, walkSessions, type SessionList } from "../adapter.ts"
import { fixture, refusal } from "./helpers.ts"

/** Local wall-clock time on a date — a stamp carries minutes, not noon. */
function at(iso: string, clock = "00:00"): Date {
  const [year, month, date] = iso.split("-").map(Number)
  const [hour, minute] = clock.split(":").map(Number)
  return new Date(year, month - 1, date, hour, minute)
}

function ms(value: string): number {
  const [day, clock] = value.split(" ")
  return at(day, clock).getTime()
}

/** A vault whose clock the test moves like a wall clock, minutes included. */
async function dreamFixture(t: import("node:test").TestContext) {
  const root = await mkdtemp(join(tmpdir(), "vault-dream-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = at("2026-12-14", "12:00")
  const vault = new Vault({ root, now: () => now, wsl: false })
  return { root, vault, setNow: (next: Date) => (now = next) }
}

test("a stamp is one line with the source; a second appends under it", async (t) => {
  const { root, vault, setNow } = await dreamFixture(t)
  await vault.dream({ done: "replayed five sessions", source: "ses_dream1" })
  const text = await readFile(join(root, "_dreams.md"), "utf8")
  assert.match(text, /^# Dreams/)
  assert.equal(text.split("\n").at(-2), "- 2026-12-14 12:00 — replayed five sessions (source: ses_dream1)")

  setNow(at("2026-12-16", "21:05"))
  await vault.dream({ done: "cleaned the pockets", source: "ses_dream2" })
  const stamps = parseDreamStamps(await readFile(join(root, "_dreams.md"), "utf8"))
  assert.deepEqual(stamps, [
    { date: "2026-12-14", time: "12:00", summary: "replayed five sessions", source: "ses_dream1" },
    { date: "2026-12-16", time: "21:05", summary: "cleaned the pockets", source: "ses_dream2" },
  ])
  assert.equal(lastDream(stamps)?.stamp.summary, "cleaned the pockets")
  assert.deepEqual(dreamSourceIds(stamps), new Set(["ses_dream1", "ses_dream2"]))
})

test("a dream refuses to stamp nothing", async (t) => {
  const { vault } = await dreamFixture(t)
  await refusal(vault.dream({ done: "   " }), "invalid-input", /done is missing/)
  await refusal(vault.dream({ done: undefined as unknown as string }), "invalid-input", /done is missing/)
})

test("a multiline summary lands as one line", async (t) => {
  const { root, vault } = await dreamFixture(t)
  await vault.dream({ done: "replayed\nthree  sessions\ttoday", source: "ses_d" })
  const stamps = parseDreamStamps(await readFile(join(root, "_dreams.md"), "utf8"))
  assert.equal(stamps.length, 1)
  assert.equal(stamps[0].summary, "replayed three sessions today")
})

test("a secret-looking summary is stamped, with the warning a write would carry", async (t) => {
  const { root, vault } = await dreamFixture(t)
  const result = await vault.dream({ done: "stored the token=" + "Zx9Qw8Er7Vt6".repeat(3), source: "ses_x" })
  assert.deepEqual(result.warnings.map((warning) => warning.kind), ["secret"])
  assert.match(result.warnings[0].message, /the summary looks like it holds a secret/)
  // The warning does not refuse: the stamp itself landed.
  assert.match(await readFile(join(root, "_dreams.md"), "utf8"), /token=/)
})

test("stamps written before the tool carry no source and still date the last dream", () => {
  const text = [
    "# Dreams",
    "",
    "One line per dream, newest last: `- YYYY-MM-DD HH:MM — what the dream did`.",
    "",
    "## Dreams",
    "",
    "- 2026-12-08 18:01 — the first dream",
    "- 2026-12-12 09:30 — replayed three sessions",
    "",
  ].join("\n")
  const stamps = parseDreamStamps(text)
  assert.deepEqual(stamps, [
    { date: "2026-12-08", time: "18:01", summary: "the first dream", source: undefined },
    { date: "2026-12-12", time: "09:30", summary: "replayed three sessions", source: undefined },
  ])
  assert.equal(lastDream(stamps)?.stamp.date, "2026-12-12")
  assert.deepEqual(dreamSourceIds(stamps), new Set())
})

// The three phantoms the old updated-based listing kept surfacing, as
// fixtures: a session archived long before the window and merely viewed
// since; the previous dream's own session, stamped and then touched a
// minute later; the dreaming session itself — always on record.
function phantomRows(): SessionRow[] {
  return [
    { id: "ses_work", title: "Fix the runner", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-14 10:00"), archivedAt: ms("2026-12-14 18:01") },
    { id: "ses_archived_six", title: "Old work", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-06 10:00"), archivedAt: ms("2026-12-12 08:00") },
    { id: "ses_cleanup", title: "Manual cleanup", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-15 08:00"), archivedAt: ms("2026-11-30 08:00") },
    { id: "ses_prev_dream", title: "Dream", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-12 09:31"), archivedAt: ms("2026-12-12 09:31") },
    { id: "ses_self", title: "This dream", directory: "/w", topLevel: true, archived: false, updated: ms("2026-12-16 21:00"), archivedAt: null },
    { id: "ses_open", title: "Islands", directory: "/w", topLevel: true, archived: false, updated: ms("2026-12-15 10:00"), archivedAt: null },
    { id: "ses_old_open", title: "Idle", directory: "/w", topLevel: true, archived: false, updated: ms("2026-12-01 10:00"), archivedAt: null },
    { id: "ses_child", title: "Subagent task", directory: "/w", topLevel: false, archived: true, updated: ms("2026-12-15 10:00"), archivedAt: ms("2026-12-15 11:00") },
  ]
}

test("closed sessions count by their archive; open ones are shown, not counted", () => {
  const window = { last: ms("2026-12-12 09:30") }
  const exclude = new Set(["ses_prev_dream", "ses_self"])
  const selection = selectDreamSessions(phantomRows(), window, exclude)
  // The cleanup session archived before the window is the documented
  // phantom: being touched since does not make it work. The 12-06 session
  // archived before the 12-12 stamp is not re-listed by the next dream.
  // The previous dream's own session leaves through its stamp; the child
  // never enters at all.
  assert.deepEqual(selection.closed.map((row) => row.id), ["ses_work"])
  assert.deepEqual(selection.open.map((row) => row.id), ["ses_open"])
})

test("the first dream covers everything on record", () => {
  const selection = selectDreamSessions(phantomRows(), { last: null }, new Set(["ses_self"]))
  assert.deepEqual(selection.closed.map((row) => row.id), ["ses_cleanup", "ses_archived_six", "ses_prev_dream", "ses_work"])
  assert.deepEqual(selection.open.map((row) => row.id), ["ses_old_open", "ses_open"])
})

test("the program subtracts the stamped session and the dreaming one", async (t) => {
  const { vault, setNow } = await dreamFixture(t)
  setNow(at("2026-12-12", "09:30"))
  await vault.dream({ done: "replayed three sessions", source: "ses_prev_dream" })
  const program = await vault.dreamProgram({ rows: phantomRows(), caller: "ses_self" })
  assert.match(program, /last dream: 2026-12-12 09:30 — replayed three sessions/)
  const listed = program
    .split("\n")
    .map((line) => /^  - (?:archived|updated) \S+ \S+  (\S+)/.exec(line)?.[1])
    .filter((id) => id !== undefined)
  assert.deepEqual(listed, ["ses_work", "ses_open"])
  assert.match(program, /never closed with \/done — a listing is not work/)
  assert.match(program, /what to do with them is the dream agent's decision/)
})

test("the program lists the topics updated since the dream and the review findings", async (t) => {
  const { vault, setNow } = await dreamFixture(t)
  setNow(at("2026-12-10"))
  await vault.write({ pocket: "global", topic: "plan", kind: "memory", text: "the scheme was fixed", create: true, summary: "vault scheme" })
  await vault.write({ pocket: "global", topic: "due", kind: "todo", text: "the feed was read", expires: "2026-12-15" })
  setNow(at("2026-12-12", "09:30"))
  await vault.dream({ done: "replayed three sessions", source: "ses_dream1" })
  setNow(at("2026-12-14"))
  await vault.write({ pocket: "global", topic: "plan", kind: "memory", text: "the runner was diagnosed" })

  setNow(at("2026-12-16", "21:05"))
  const program = await vault.dreamProgram({ rows: [], caller: "ses_self" })
  assert.match(program, /^  - global\/plan$/m) // updated 2026-12-14, after the dream
  assert.doesNotMatch(program, /^  - global\/due$/m) // updated 2026-12-10, before it
  assert.match(program, /expired todo \(2026-12-15\): global\/due/)
  assert.match(program, /review findings:/)
})

test("times come as the wire carries them: a number, a Date, an ISO string", () => {
  assert.equal(timeMillis(5), 5)
  assert.equal(timeMillis(new Date(5)), 5)
  assert.equal(timeMillis("1970-01-01T00:00:00.005Z"), 5)
  assert.equal(timeMillis("not a time"), null)
  assert.equal(timeMillis(undefined), null)
})

test("the walker follows the cursor and asks in the encoded shapes", async () => {
  const pageOne = {
    data: [{ id: "ses_a", title: "A", time: { updated: 1, archived: 5 }, location: { directory: "/a" } }],
    cursor: { next: "cur-2" },
  }
  const pageTwo = {
    data: [{ id: "ses_b", time: { updated: 2 }, location: { directory: "/b" }, parentID: null }],
    cursor: {},
  }
  const calls: Array<Record<string, unknown>> = []
  const list: SessionList = async (query) => {
    calls.push(query)
    return "cursor" in query ? pageTwo : pageOne
  }
  const rows = await walkSessions(list, true)
  assert.deepEqual(calls, [
    { parentID: "null", archived: "true" },
    { cursor: "cur-2" },
  ])
  assert.deepEqual(rows, [
    { id: "ses_a", title: "A", directory: "/a", topLevel: true, archived: true, updated: 1, archivedAt: 5 },
    { id: "ses_b", title: undefined, directory: "/b", topLevel: true, archived: true, updated: 2, archivedAt: null },
  ])
})

test("the open walk asks for the never-archived", async () => {
  const calls: Array<Record<string, unknown>> = []
  const list: SessionList = async (query) => {
    calls.push(query)
    return { data: [{ id: "ses_open", time: { updated: 9 } }] }
  }
  const rows = await walkSessions(list, false)
  assert.deepEqual(calls, [{ parentID: "null", archived: "false" }])
  assert.deepEqual(rows, [
    { id: "ses_open", title: undefined, directory: undefined, topLevel: true, archived: false, updated: 9, archivedAt: null },
  ])
})

test("a row the archive walk carries is closed by its listing, not its timestamp", () => {
  // The listing said archived, even where the readable date is missing —
  // the filter defines the list; the timestamp only sets the window.
  const rows: SessionRow[] = [
    { id: "ses_a", topLevel: true, archived: true, updated: 1, archivedAt: null },
    { id: "ses_b", topLevel: true, archived: false, updated: 2, archivedAt: null },
  ]
  const selection = selectDreamSessions(rows, { last: null }, new Set())
  assert.deepEqual(selection.closed.map((row) => row.id), ["ses_a"])
  assert.deepEqual(selection.open.map((row) => row.id), ["ses_b"])
})

test("an archived row with no readable archive time replays, shown as time-unreadable", () => {
  // The epoch trap: `archivedAt ?? 0` counted the row as archived at the
  // epoch, so a windowed dream silently dropped it from the replay.
  const rows: SessionRow[] = [
    { id: "ses_lost", title: "Lost stamp", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-15 10:00"), archivedAt: null },
    { id: "ses_old", title: "Old", directory: "/w", topLevel: true, archived: true, updated: ms("2026-12-06 10:00"), archivedAt: ms("2026-12-07 08:00") },
  ]
  const selection = selectDreamSessions(rows, { last: ms("2026-12-12 09:30") }, new Set())
  assert.deepEqual(selection.closed.map((row) => row.id), ["ses_lost"])
  const program = renderDreamProgram({ root: "/v", last: null, selection, topics: [], findings: [] })
  assert.match(program, /archived \(time unreadable\)/)
  assert.doesNotMatch(program, /1970/)
})

test("dream without done walks both filters and prints the program", async (t) => {
  const { vault } = await fixture(t)
  const session = { id: "ses_dream", parentID: null, directory: "/w" }
  const closed = {
    data: [
      { id: "ses_work", title: "Fix", time: { updated: 2, archived: 3 }, location: { directory: "/w" } },
      { id: "ses_dream", title: "Dream", time: { updated: 4, archived: 5 }, location: { directory: "/w" } },
    ],
    cursor: {},
  }
  const open = { data: [{ id: "ses_open", time: { updated: 9 } }], cursor: {} }
  const list: SessionList = async (query) => (query.archived === "true" ? closed : open)
  const content = await dreamVault({}, session, vault, list)
  assert.match(content, /^# Dream \(vault /)
  assert.match(content, /last dream: never — the first dream covers everything on record/)
  assert.match(content, /ses_work/)
  assert.match(content, /ses_open/)
  assert.doesNotMatch(content, /ses_dream/) // the dreaming session is subtracted
  assert.match(content, /never closed with \/done/)
})

test("a stamp with an impossible clock is not the newest dream", () => {
  const stamps = parseDreamStamps(["- 2026-12-12 09:30 — the real dream", "- 2026-12-12 25:99 — a hand-edited fake"].join("\n"))
  assert.equal(stamps.length, 2)
  assert.equal(lastDream(stamps)?.stamp.summary, "the real dream")
  assert.equal(stampMillis("2026-12-12", "25:99"), null)
  assert.equal(stampMillis("2026-12-12", "09:30"), ms("2026-12-12 09:30"))
})

test("dream with done stamps and never lists", async (t) => {
  const { root, vault } = await fixture(t)
  const session = { id: "ses_dream", parentID: null, directory: "/w" }
  const list: SessionList = async () => {
    throw new Error("a stamped dream must not walk the sessions")
  }
  const content = await dreamVault({ done: "replayed two sessions" }, session, vault, list)
  assert.match(content, /stamped: .*_dreams\.md/)
  const text = await readFile(join(root, "_dreams.md"), "utf8")
  assert.match(text, /- 2026-12-14 12:00 — replayed two sessions \(source: ses_dream\)/)
  await refusal(dreamVault({ done: "  " }, session, vault, list), "invalid-input", /non-empty string/)
})
