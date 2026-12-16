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
  // expires, a header it cannot read, a file without a header carrying an
  // undated entry line.
  await writeFile(
    join(root, "global", "loose.md"),
    "---\nkind: todo\n---\n\n- 2026-12-10 a todo without an expires\n",
  )
  await writeFile(
    join(root, "global", "soon.md"),
    "---\nkind: todo\nexpires: soon\n---\n\n- 2026-12-10 a todo that never dies\n",
  )
  await writeFile(join(root, "global", "broken.md"), "---\nkind: memory\n@broken\n")
  await writeFile(
    join(root, "global", "bare.md"),
    // The nested dated bullet is misnested, not undated — not reported.
    "no header at all\n\n- 2026-12-11 an entry\n  - a sub-point\n  - 2026-12-12 a nested dated bullet\n",
  )

  const findings = await vault.review()
  const codes = (code: string) => findings.filter((finding) => finding.code === code).map((finding) => finding.message)
  assert.deepEqual(codes("expired-todo"), ["expired todo (2026-12-13): global/due"])
  assert.deepEqual(codes("todo-without-expires"), ["todo without expires: global/loose"])
  assert.deepEqual(codes("unreadable-expires"), ["todo with an unreadable expires (soon): global/soon"])
  assert.match(codes("unreadable-header").join("\n"), /no readable header \(the opening `---` has no closing `---`\): global\/broken/)
  assert.deepEqual(codes("undated-entry"), ["an entry line without a date (- a sub-point): global/bare"])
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

test("twin pockets: one remote, or one name a prefix of another", async (t) => {
  const { root, vault } = await fixture(t)
  await vault.write({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "penates-kit", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "solo", topic: "t", kind: "memory", text: "first", create: true })
  await writeFile(join(root, "penates", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  await writeFile(join(root, "penates-kit", "_pocket.json"), '{\n  "remote": "git@github.com:me/penates",\n  "roots": {}\n}\n')
  const findings = await vault.review()
  const twins = findings.filter((finding) => finding.code === "twin-pockets")
  // The shared remote covers the pair; the prefix is not marked twice.
  assert.deepEqual(twins.map((finding) => finding.message), [
    'twin pockets "penates" and "penates-kit" share the remote git@github.com:me/penates',
  ])
})

test("a name-prefix pair without remotes is marked as twins", async (t) => {
  const { vault } = await fixture(t)
  await vault.write({ pocket: "alpha", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "alpha-two", topic: "t", kind: "memory", text: "first", create: true })
  await vault.write({ pocket: "beta", topic: "t", kind: "memory", text: "first", create: true })
  const findings = await vault.review()
  const twins = findings.filter((finding) => finding.code === "twin-pockets")
  assert.deepEqual(twins.map((finding) => finding.message), ['twin pockets: "alpha" is a name-prefix of "alpha-two"'])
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

test("views over the ceilings are measured at the settings the tools render", () => {
  const bundles: ReviewPocket[] = [
    { pocket: "big", directory: "/v/big", topics: Array.from({ length: 210 }, (_, n) => fabricatedTopic("big", n)), meta: null },
    { pocket: "global", directory: "/v/global", topics: Array.from({ length: 50 }, (_, n) => fabricatedTopic("global", n)), meta: null },
  ]
  const findings = reviewFindings({ root: "/v", pockets: bundles, today: "2026-12-14" })
  const sizes = findings.filter((finding) => finding.code === "view-size")
  assert.equal(sizes.length, 2)
  assert.match(sizes[0].message, /the view of pocket "big" is 211 lines, over the 200-line ceiling/)
  assert.match(sizes[1].message, /the start view is 54 lines, over the 40-line ceiling/)
})

test("the review reads clean or lists findings", () => {
  assert.equal(renderReview([]), "review: clean")
  assert.equal(renderReview([{ code: "expired-todo", message: "expired todo (2026-12-01): global/plan" }]), "review findings:\n- expired todo (2026-12-01): global/plan")
})
