import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { reviewFindings, renderReview, type ReviewPocket, type TopicInfo } from "../core/index.ts"
import { fixture } from "./helpers.ts"

test("an empty vault reads clean", async (t) => {
  const { vault } = await fixture(t)
  assert.deepEqual(await vault.review(), [])
})

test("review marks what a machine can see in the files", async (t) => {
  const { root, vault, setDay } = await fixture(t)
  setDay("2026-12-10")
  await vault.write({ pocket: "global", topic: "fresh", kind: "memory", text: "the scheme was fixed", create: true, summary: "vault scheme" })
  await vault.write({ pocket: "global", topic: "due", kind: "todo", text: "the feed was read", expires: "2026-12-13" })
  setDay("2026-12-14")
  // Hand-written files the tool would refuse to create: a todo without an
  // expires, a todo whose expires is not a date, a header it cannot read,
  // a file without a header at all.
  await writeFile(
    join(root, "global", "loose.md"),
    "---\nkind: todo\n---\n\n- 2026-12-10 a todo without an expires\n",
  )
  await writeFile(
    join(root, "global", "soon.md"),
    "---\nkind: todo\nexpires: soon\n---\n\n- 2026-12-10 a todo that never expires\n",
  )
  await writeFile(join(root, "global", "broken.md"), "---\nkind: memory\n@broken\n")
  await writeFile(join(root, "global", "bare.md"), "no header at all\n\n- 2026-12-11 an entry\n  - a list item inside the entry\n")

  const findings = await vault.review()
  const codes = (code: string) => findings.filter((finding) => finding.code === code).map((finding) => finding.message)
  assert.deepEqual(codes("expired-todo"), ["expired todo (2026-12-13): global/due"])
  assert.deepEqual(codes("todo-without-expires"), ["todo without expires: global/loose"])
  assert.deepEqual(codes("unreadable-expires"), ["todo with an unreadable expires (soon): global/soon"])
  assert.match(codes("unreadable-header").join("\n"), /no readable header \(the opening `---` has no closing `---`\): global\/broken/)
  // Every topic without a summary is marked, the tool-written ones included:
  // the views show a first-line surrogate where the header is silent.
  const summaries = codes("topic-without-summary")
  assert.equal(summaries.length, 5)
  for (const topic of ["global/due", "global/loose", "global/soon", "global/broken", "global/bare"]) {
    assert.ok(summaries.some((message) => message.endsWith(topic)), message(topic, summaries))
  }
})

function message(topic: string, summaries: string[]): string {
  return `expected a topic-without-summary finding for ${topic}, got ${summaries.join("; ")}`
}

test("duplicate pockets: one remote, or one name a prefix of another", async (t) => {
  const { root, vault } = await fixture(t)
  await vault.write({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "penates-kit", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "solo", topic: "t", kind: "memory", text: "first", create: true })
  await writeFile(join(root, "penates", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  await writeFile(join(root, "penates-kit", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  const findings = await vault.review()
  const duplicates = findings.filter((finding) => finding.code === "duplicate-pockets")
  // The shared remote covers the pair; the prefix is not marked twice.
  assert.deepEqual(duplicates.map((finding) => finding.message), [
    'duplicate pockets "penates" and "penates-kit" share the remote git@github.com:me/penates',
  ])
})

test("a name-prefix pair without remotes is marked as duplicates", async (t) => {
  const { vault } = await fixture(t)
  await vault.write({ pocket: "alpha", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "alpha-two", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "beta", topic: "t", kind: "memory", text: "first", create: true })
  const findings = await vault.review()
  const duplicates = findings.filter((finding) => finding.code === "duplicate-pockets")
  assert.deepEqual(duplicates.map((finding) => finding.message), ['duplicate pockets: "alpha" is a name-prefix of "alpha-two"'])
})

test("a pocket record on the shared pocket is a dead file, never a duplicate pair", async (t) => {
  const { root, vault } = await fixture(t)
  await vault.write({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "global", topic: "t", kind: "memory", text: "first", create: true })
  await writeFile(join(root, "penates", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  // A stale, hand-made record: the same remote as penates and a root vote
  // for good measure. The role decides — the record is a dead file, and it
  // pairs with no project pocket, its remote included.
  await writeFile(
    join(root, "global", "_pocket.json"),
    '{\n  "remote": "git@github.com:me/penates",\n  "roots": { "/home/u/proj": { "count": 9, "last": "2026-12-14" } }\n}\n',
  )
  const findings = await vault.review()
  const duplicates = findings.filter((finding) => finding.code === "duplicate-pockets")
  assert.deepEqual(duplicates, [])
  const dead = findings.filter((finding) => finding.code === "dead-record")
  assert.deepEqual(dead.map((finding) => finding.message), [
    'the shared pocket "global" carries a pocket record (_pocket.json) — a dead file: the shared pocket takes no record, remove it by hand',
  ])
})

test("a hand-made record that does not parse is still marked a dead file", async (t) => {
  const { root, vault } = await fixture(t)
  await vault.write({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "global", topic: "t", kind: "memory", text: "first", create: true })
  await writeFile(join(root, "penates", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  // The remote-only record the branch warns about: no roots map, so it
  // parses to null — the mark keys on the file's presence, not the parse,
  // and the unread remote pairs with nothing.
  await writeFile(join(root, "global", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates"\n}\n')
  const findings = await vault.review()
  const dead = findings.filter((finding) => finding.code === "dead-record")
  assert.deepEqual(dead.map((finding) => finding.message), [
    'the shared pocket "global" carries a pocket record (_pocket.json) — a dead file: the shared pocket takes no record, remove it by hand',
  ])
  assert.deepEqual(findings.filter((finding) => finding.code === "duplicate-pockets"), [])
})

function fabricatedTopic(pocket: string, n: number): TopicInfo {
  return {
    pocket,
    topic: `t${String(n).padStart(3, "0")}`,
    path: `/v/${pocket}/t${n}.md`,
    doc: { header: null, headerProblem: null, body: "" },
    core: "",
    entries: [],
    summary: "a line",
  }
}

test("views over the limits are measured at the settings the tools render", () => {
  const bundles: ReviewPocket[] = [
    { pocket: "big", directory: "/v/big", topics: Array.from({ length: 210 }, (_, n) => fabricatedTopic("big", n)), meta: null, hasRecord: false },
    { pocket: "global", directory: "/v/global", topics: Array.from({ length: 50 }, (_, n) => fabricatedTopic("global", n)), meta: null, hasRecord: false },
  ]
  const findings = reviewFindings({ root: "/v", pockets: bundles, today: "2026-12-14" })
  const sizes = findings.filter((finding) => finding.code === "view-size")
  assert.equal(sizes.length, 2)
  assert.match(sizes[0].message, /the view of pocket "big" is 211 lines, over the 200-line limit/)
  assert.match(sizes[1].message, /the start view is 54 lines, over the 40-line limit/)
})

test("the review reads clean or lists findings", () => {
  assert.equal(renderReview([]), "review: clean")
  assert.equal(
    renderReview([{ code: "expired-todo", message: "expired todo (2026-12-01): global/plan" }]),
    "review findings:\n- expired todo (2026-12-01): global/plan",
  )
})
