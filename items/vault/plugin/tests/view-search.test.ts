import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { POCKET_VIEW_LINES, START_VIEW_LINES, Vault, renderSearch, renderStartView, type WriteInput } from "../core/index.ts"
import { fixture, refusal, markRoot } from "./helpers.ts"

const entry: WriteInput = { pocket: "p", topic: "t", kind: "memory", text: "x", create: true }

test("the pocket view lists topics by recency with tags, summary and the recent entries", async (t) => {
  const { root, vault, setDay } = await fixture(t)
  setDay("2026-12-10")
  await vault.write({ ...entry, topic: "older", text: "older first", summary: "Older topic" })
  setDay("2026-12-13")
  await vault.write({ ...entry, topic: "newer", kind: "todo", expires: "2026-12-20", status: "draft", text: "newer first", summary: "Newer topic" })
  for (const text of ["newer second", "newer third", "newer fourth"]) {
    await vault.write({ ...entry, topic: "newer", kind: "todo", text })
  }
  await vault.write({ ...entry, topic: "bare", text: "a topic with no summary of its own" })
  await vault.write({ ...entry, topic: "lapsed", kind: "todo", expires: "2026-12-13", text: "written on the day it expires" })
  setDay("2026-12-14")
  assert.equal(
    await vault.pocketView("p", { recent: 2 }),
    [
      `## pocket "p" (${join(root, "p")}) — 4 topics`,
      "- bare (memory) — a topic with no summary of its own",
      "  - 2026-12-13 a topic with no summary of its own",
      "- lapsed (todo, expired 2026-12-13) — written on the day it expires",
      "  - 2026-12-13 written on the day it expires",
      "- newer (todo, draft, expires 2026-12-20) — Newer topic",
      "  - 2026-12-13 newer third",
      "  - 2026-12-13 newer fourth",
      "- older (memory) — Older topic",
      "  - 2026-12-10 older first",
    ].join("\n"),
  )
})

test("long lines are cut in a view, and the view itself has a limit", async (t) => {
  const { vault } = await fixture(t)
  const long = "word ".repeat(80).trim()
  await vault.write({ ...entry, text: long, summary: long })
  const view = await vault.pocketView("p")
  assert.ok(view.split("\n").every((line) => line.length <= 200 + "  - 2026-12-14 ".length))
  assert.match(view, /word…$/m)
  for (let i = 0; i < POCKET_VIEW_LINES; i++) await vault.write({ ...entry, topic: `t-${i}`, text: "x" })
  const capped = await vault.pocketView("p")
  assert.equal(capped.split("\n").length, POCKET_VIEW_LINES)
  assert.match(capped.split("\n").at(-1) ?? "", new RegExp(`^- … \\d+ more lines — the full view: vault\\.read\\(\\{ pocket: "p" \\}\\)$`))
})

test("the start view lists global one line per topic; entries stay in the full view", async (t) => {
  const { vault } = await fixture(t)
  for (const topic of ["a", "b"]) {
    await vault.write({ ...entry, pocket: "global", topic, text: "first entry", summary: `About ${topic}` })
    await vault.write({ ...entry, pocket: "global", topic, text: "second entry" })
  }
  const view = await vault.startView()
  assert.ok(!view.includes("  - 2026-12-14"), "the start view carries entries")
  assert.match(view, /^- a \(memory\) — About a$/m)
  assert.match(view, /^- b \(memory\) — About b$/m)
  assert.match(await vault.pocketView("global"), /^  - 2026-12-14 (first|second) entry$/m)
  assert.match(await vault.startView({ recent: 1 }), /^  - 2026-12-14 second entry$/m)
})

test("the start view names the pockets and keeps global under a limit", async (t) => {
  const { root, vault } = await fixture(t)
  for (const pocket of ["sandbox", "global", "penates"]) await vault.write({ ...entry, pocket, create: true })
  for (let i = 0; i < 45; i++) await vault.write({ ...entry, pocket: "global", topic: `topic-${String(i).padStart(2, "0")}`, text: `entry ${i}` })
  const view = await vault.startView({ maxLines: 12 })
  const lines = view.split("\n")
  assert.equal(lines.length, 12)
  assert.equal(lines[0], `# Vault (${root})`)
  assert.equal(lines[1], "pockets: global (shared), penates, sandbox")
  assert.equal(lines[2], "")
  assert.equal(lines[3], `## shared pocket "global" (${join(root, "global")}) — 46 topics`)
  // One line per topic: 4 head lines + 46 topic lines − 11 kept = 39 hidden.
  assert.match(lines.at(-1) ?? "", /^- … 39 more lines — the full view: vault\.read\(\{ pocket: "global" \}\)$/)
  assert.equal((await vault.startView()).split("\n").length, START_VIEW_LINES)
})

test("an empty vault still renders a start view", async (t) => {
  const { root, vault } = await fixture(t)
  assert.equal(
    await vault.startView(),
    [`# Vault (${root})`, "pockets: none yet", "", `## shared pocket "global" (${join(root, "global")}) — no topics yet`].join("\n"),
  )
  await mkdir(join(root, "global"))
  await markRoot(root)
  assert.match(await vault.startView(), /^pockets: global \(shared\)$/m)
  assert.equal(await vault.pocketView("global"), `## shared pocket "global" (${join(root, "global")}) — no topics yet`)
})

test("the start view carries the pocket hint when there is one", () => {
  const text = renderStartView(
    "/vault",
    ["global", "penates"],
    { pocket: "penates", weight: 3 },
    '## shared pocket "global" (/vault/global) — no topics yet',
    "global",
  )
  assert.deepEqual(text.split("\n").slice(0, 4), [
    "# Vault (/vault)",
    "pockets: global (shared), penates",
    'hint: this directory looks like pocket "penates"',
    "",
  ])
})

test("the views of an unknown pocket are refused, with the closest names when there are any", async (t) => {
  const { vault } = await fixture(t)
  await vault.write({ ...entry, pocket: "sandbox" })
  await refusal(vault.pocketView("sandbx"), "unknown-pocket", /^Unknown pocket "sandbx"\. Existing pockets: sandbox\. Closest: sandbox\./)
  await refusal(vault.listTopics("nope"), "unknown-pocket", /^Unknown pocket "nope"\. Existing pockets: sandbox\. Pass create: true on write to make it\.$/)
})

test("search finds text in the summary, the core and the entries, across pockets", async (t) => {
  const { root, vault } = await fixture(t)
  await vault.write({ ...entry, topic: "with-summary", text: "an entry about caching", summary: "Worktree cache laws" })
  await mkdir(join(root, "q"))
  await writeFile(
    join(root, "q", "core.md"),
    "---\nkind: docs\n---\n\n# Core\n\nThe worktree cache lives in memory.\n\n- 2026-12-10 An entry about worktrees\n",
  )
  const results = await vault.search("WORKTREE")
  assert.equal(results.total, 3)
  assert.equal(results.truncated, false)
  assert.deepEqual(
    results.hits.map((hit) => [hit.pocket, hit.topic, hit.kind, hit.date, hit.text]),
    [
      ["p", "with-summary", "memory", undefined, "Worktree cache laws"],
      ["q", "core", "docs", undefined, "The worktree cache lives in memory."],
      ["q", "core", "docs", "2026-12-10", "An entry about worktrees"],
    ],
  )
})

test("a hand-named topic file is seen even when its name is one the tool refuses", async (t) => {
  const { root, vault } = await fixture(t)
  await mkdir(join(root, "p"), { recursive: true })
  await writeFile(join(root, "p", "my notes.md"), "---\nkind: docs\n---\n\n# Notes\n\nHand writing.\n")
  await markRoot(root)
  const [topic] = await vault.listTopics("p")
  assert.equal(topic.topic, "my notes")
  assert.equal(topic.kind, "docs")
  assert.match(await vault.pocketView("p"), /^- my notes \(docs\) — Hand writing\.$/m)
  assert.equal((await vault.search("hand writing")).hits[0]?.topic, "my notes")
  await refusal(vault.write({ ...entry, topic: "my notes", text: "y" }), "invalid-name", /is refused/)
})

test("terms combine with and, case-insensitively; a cap says so; long hits are cut", async (t) => {
  const { vault } = await fixture(t)
  await vault.write({ ...entry, topic: "a", text: "the worktree cache was diagnosed" })
  await vault.write({ ...entry, topic: "b", text: "the cache was cleared, " + "detail ".repeat(60) })
  assert.deepEqual(
    (await vault.search("worktree CACHE")).hits.map((hit) => hit.topic),
    ["a"],
  )
  assert.deepEqual((await vault.search("   ")).hits, [])
  const capped = await vault.search("cache", { limit: 1 })
  assert.deepEqual([capped.total, capped.hits.length, capped.truncated], [2, 1, true])
  assert.equal(renderSearch(capped), '2 hits for "cache" (first 1 shown):\n- p/a (memory, 2026-12-14) — the worktree cache was diagnosed')
  assert.equal(renderSearch(await vault.search("nothing here")), 'No hits for "nothing here".')
  const hit = (await vault.search("detail")).hits[0]
  assert.equal(hit.text.length, 200)
  assert.ok(hit.text.endsWith("…"))
})
