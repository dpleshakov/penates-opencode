import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { Vault, VaultError, type WriteInput } from "../core/index.ts"
import { fixture, refusal, markRoot } from "./helpers.ts"

/** A write to a pocket that must already exist. */
const entry: WriteInput = { pocket: "p", topic: "t", kind: "memory", text: "x" }
/** The same write, allowed to create the pocket. */
const fresh: WriteInput = { ...entry, create: true }

test("a first write creates the pocket and the topic with a full header", async (t) => {
  const { root, vault } = await fixture(t)
  const result = await vault.write({
    pocket: "penates",
    topic: "tui-mixed-apply",
    kind: "memory",
    text: "The settle fix landed.",
    summary: "Mixed-apply testing settled",
    create: true,
    source: "ses_1",
  })
  assert.deepEqual(result, {
    pocket: "penates",
    topic: "tui-mixed-apply",
    path: join(root, "penates", "tui-mixed-apply.md"),
    created: true,
    pocketCreated: true,
    date: "2026-12-14",
    warnings: [],
  })
  assert.equal(
    await readFile(result.path, "utf8"),
    [
      "---",
      "scope: penates",
      "topic: tui-mixed-apply",
      "kind: memory",
      'summary: "Mixed-apply testing settled"',
      "created: 2026-12-14",
      "updated: 2026-12-14",
      "source: ses_1",
      "---",
      "",
      "- 2026-12-14 The settle fix landed.",
      "",
    ].join("\n"),
  )
  const [topic] = await vault.listTopics("penates")
  assert.equal(topic.kind, "memory")
  assert.equal(topic.summary, "Mixed-apply testing settled")
  assert.equal(topic.summaryText, "Mixed-apply testing settled")
  assert.equal(topic.created, "2026-12-14")
  assert.equal(topic.updated, "2026-12-14")
  assert.equal(topic.source, "ses_1")
  assert.equal(topic.doc.header?.lines[0], "scope: penates")
  assert.deepEqual(await vault.listPockets(), ["penates"])
})

test("an append keeps what the file knows and moves only updated", async (t) => {
  const { vault, setDay } = await fixture(t)
  await vault.write({ ...fresh, text: "first", source: "ses_1", summary: "S" })
  setDay("2026-12-16")
  const result = await vault.write({ ...entry, text: "second", source: "ses_2" })
  assert.equal(result.created, false)
  assert.equal(result.pocketCreated, false)
  const [topic] = await vault.listTopics("p")
  assert.equal(topic.created, "2026-12-14")
  assert.equal(topic.updated, "2026-12-16")
  assert.equal(topic.source, "ses_1")
  assert.equal(topic.summary, "S")
  assert.deepEqual(
    topic.entries.map((item) => [item.date, item.lines[0]]),
    [
      ["2026-12-14", "first"],
      ["2026-12-16", "second"],
    ],
  )
})

test("summary, expires and status: omitted keeps, a value sets, null clears", async (t) => {
  const { vault } = await fixture(t)
  const todo: WriteInput = { ...entry, kind: "todo" }
  await vault.write({ ...todo, create: true, expires: "2027-01-15", status: "draft", summary: "first" })
  await vault.write({ ...todo, text: "second" })
  let [topic] = await vault.listTopics("p")
  assert.deepEqual([topic.expires, topic.status, topic.summary], ["2027-01-15", "draft", "first"])

  await vault.write({ ...todo, text: "third", expires: "2027-02-15", summary: "reworded" })
  ;[topic] = await vault.listTopics("p")
  assert.deepEqual([topic.expires, topic.status, topic.summary], ["2027-02-15", "draft", "reworded"])

  await vault.write({ ...todo, text: "fourth", status: null, summary: null })
  ;[topic] = await vault.listTopics("p")
  assert.deepEqual([topic.expires, topic.status, topic.summary], ["2027-02-15", undefined, undefined])
  // With no summary of its own, the stand-in is the first entry's text.
  assert.equal(topic.summaryText, "x")
})

test("an unknown pocket is refused with the existing and the closest names, and nothing is made", async (t) => {
  const { root, vault } = await fixture(t)
  for (const pocket of ["global", "penates", "personal_penates-opencode"]) {
    await vault.write({ ...fresh, pocket })
  }
  await refusal(
    vault.write({ ...entry, pocket: "penates-opencode" }),
    "unknown-pocket",
    /^Unknown pocket "penates-opencode"\. Existing pockets: global, penates, personal_penates-opencode\. Closest: personal_penates-opencode, penates\. Pass create: true on write to make it\.$/,
  )
  await assert.rejects(stat(join(root, "penates-opencode")), { code: "ENOENT" })
  assert.deepEqual(await vault.listPockets(), ["global", "penates", "personal_penates-opencode"])
})

test("with no pockets yet the refusal says so", async (t) => {
  const { vault } = await fixture(t)
  await refusal(vault.write(entry), "unknown-pocket", /^Unknown pocket "p"\. The vault has no pockets yet\. Pass create: true on write to make it\.$/)
})

test("create makes the pocket only once every check has passed", async (t) => {
  const { root, vault } = await fixture(t)
  const make: WriteInput = { ...fresh, pocket: "new" }
  const attempts: WriteInput[] = [
    { ...make, kind: "todo" },
    { ...make, kind: "note" as unknown as WriteInput["kind"] },
    { ...make, text: "   " },
    { ...make, expires: "2026-12-13" },
    { ...make, status: "agreed" as unknown as WriteInput["status"] },
  ]
  for (const input of attempts) await assert.rejects(vault.write(input), VaultError)
  assert.deepEqual(await readdir(root), [])

  const made = await vault.write(make)
  assert.equal(made.pocketCreated, true)
  assert.equal((await vault.write({ ...make, text: "again" })).pocketCreated, false)
  assert.equal((await vault.listTopics("new"))[0].entries.length, 2)
})

test("a kind mismatch is refused with both kinds named and the file untouched", async (t) => {
  const { vault } = await fixture(t)
  const { path } = await vault.write({ ...fresh, kind: "todo", expires: "2027-01-01" })
  const before = await readFile(path, "utf8")
  await refusal(
    vault.write({ ...entry, kind: "memory", text: "y" }),
    "kind-mismatch",
    /^Topic "t" in pocket "p" is kind "todo"; this entry claims "memory"\. Append with kind "todo", or start a new topic for the memory\.$/,
  )
  assert.equal(await readFile(path, "utf8"), before)
  await vault.write({ ...entry, kind: "todo", text: "y" })
  assert.equal((await vault.listTopics("p"))[0].entries.length, 2)
})

test("a todo's date is a real day that is not past; the day itself is allowed", async (t) => {
  const { vault } = await fixture(t)
  const todo: WriteInput = { ...entry, kind: "todo" }
  await refusal(vault.write({ ...todo, expires: "2026-12-13" }), "invalid-expires", /"2026-12-13" is refused: that day is already past/)
  await refusal(vault.write({ ...todo, expires: "2027-02-29" }), "invalid-expires", /not a real calendar date/)
  await refusal(vault.write({ ...todo, expires: "2027-3-1" }), "invalid-expires", /a date is written YYYY-MM-DD/)
  assert.deepEqual(await vault.listPockets(), [])
  await vault.write({ ...todo, expires: "2026-12-14", create: true })
  await vault.write({ ...todo, expires: "2027-12-31", text: "renewed" })
  const [topic] = await vault.listTopics("p")
  assert.equal(topic.expires, "2027-12-31")
})

test("a todo cannot be created without a date, nor lose the one it has", async (t) => {
  const { root, vault } = await fixture(t)
  await refusal(vault.write({ ...entry, kind: "todo", create: true }), "invalid-expires", /a todo needs expires/)
  await assert.rejects(stat(join(root, "p")), { code: "ENOENT" })
  await vault.write({ ...entry, kind: "todo", expires: "2027-01-01", create: true })
  await refusal(vault.write({ ...entry, kind: "todo", expires: null, text: "y" }), "invalid-expires", /a todo needs expires/)
  await mkdir(join(root, "p"), { recursive: true })
  await writeFile(join(root, "p", "legacy.md"), "---\nkind: todo\n---\n\n# Legacy\n")
  await refusal(vault.write({ ...entry, topic: "legacy", kind: "todo", text: "y" }), "invalid-expires", /legacy\.md: a todo needs expires; pass the date/)
})

test("bad names and bad values are refused before anything is written", async (t) => {
  const { root, vault } = await fixture(t)
  for (const input of [
    { pocket: "..", topic: "t" },
    { pocket: "_global", topic: "t" },
    { pocket: "a/b", topic: "t" },
    { pocket: "p", topic: ".." },
    { pocket: "p", topic: "a/b" },
    { pocket: "p", topic: "" },
  ]) {
    await refusal(vault.write({ ...fresh, ...input }), "invalid-name", /name ".*" is refused/)
  }
  await refusal(vault.write({ ...fresh, expires: 20270101 as unknown as string }), "invalid-input", /expires must be a string or null/)
  await refusal(vault.write({ ...fresh, status: "agreed" as unknown as "draft" }), "invalid-status", /status must be draft or null to clear it; got "agreed"/)
  await refusal(vault.write({ ...fresh, kind: "note" as unknown as "memory" }), "invalid-kind", /kind must be one of memory, docs, todo; got "note"/)
  await refusal(vault.write({ ...fresh, text: "- 2026-12-14" }), "empty-text", /needs words besides its date/)
  await refusal(vault.write({ ...entry, topic: "other", text: "fine" }), "unknown-pocket", /The vault has no pockets yet/)
  assert.deepEqual(await readdir(root), [])
})

test("secrets and status words warn, and the entry is written all the same", async (t) => {
  const { vault } = await fixture(t)
  const token = "ghp_" + "A1b2C3d4E5f6".repeat(3)
  const result = await vault.write({
    ...fresh,
    text: `The fix landed, unreleased, carrying ${token}.`,
    summary: "As of today",
  })
  assert.equal(result.created, true)
  assert.deepEqual(
    result.warnings.map((warning) => warning.kind),
    ["secret", "status-word", "status-word"],
  )
  assert.match(
    result.warnings[0].message,
    /^the text looks like it holds a secret \((known token prefix|opaque key), (known token prefix|opaque key)\); if it does, remove it now/,
  )
  assert.match(result.warnings[1].message, /^the text carries status words \(unreleased\); a dated event does not need them/)
  assert.match(result.warnings[2].message, /^the summary carries status words \(as of\); a dated event does not need them/)
  assert.ok(result.warnings.every((warning) => !warning.message.includes("A1b2C3d4E5f6")), "a warning echoes the secret")
  assert.equal((await vault.listTopics("p"))[0].entries.length, 1)
})

test("a date the agent puts first is honored — past or present, never the future", async (t) => {
  const { vault } = await fixture(t)
  const backfilled = await vault.write({ ...fresh, text: "2026-12-10 The release 0.6.0 shipped." })
  assert.equal(backfilled.date, "2026-12-10")
  const today = await vault.write({ ...entry, text: "The rotation ran." })
  assert.equal(today.date, "2026-12-14")
  await refusal(
    vault.write({ ...entry, text: "2026-12-20 The thing will have happened." }),
    "invalid-date",
    /^a dated entry cannot lie in the future: "2026-12-20" is after today \(2026-12-14\)\.$/,
  )
  const [topic] = await vault.listTopics("p")
  assert.deepEqual(
    topic.entries.map((item) => [item.date, item.lines[0]]),
    [
      ["2026-12-10", "The release 0.6.0 shipped."],
      ["2026-12-14", "The rotation ran."],
    ],
  )
})

test("the header roundtrips through the tool after a hand edit", async (t) => {
  const { vault, setDay } = await fixture(t)
  const { path } = await vault.write({ ...fresh, text: "first", summary: "What it knew" })
  const hand = (await readFile(path, "utf8"))
    .replace("kind: memory\n", '# the owner was here\nkind: "memory"\ncolor: blue\n')
    .replace('summary: "What it knew"', "summary: 'What it knows now'")
  await writeFile(path, hand)
  setDay("2026-12-20")
  await vault.write({ ...entry, text: "second" })
  assert.equal(
    await readFile(path, "utf8"),
    [
      "---",
      "scope: p",
      "topic: t",
      "# the owner was here",
      'kind: "memory"',
      "color: blue",
      "summary: 'What it knows now'",
      "created: 2026-12-14",
      "updated: 2026-12-20",
      "---",
      "",
      "- 2026-12-14 first",
      "- 2026-12-20 second",
      "",
    ].join("\n"),
  )
  const [topic] = await vault.listTopics("p")
  assert.equal(topic.kind, "memory")
  assert.equal(topic.summary, "What it knows now")
  assert.equal(topic.updated, "2026-12-20")
  assert.equal(topic.created, "2026-12-14")
  assert.equal(topic.entries.length, 2)
})

test("a header the tool cannot edit refuses the write and leaves the file alone", async (t) => {
  const { root, vault } = await fixture(t)
  const path = join(root, "p", "t.md")
  await markRoot(root)
  for (const text of ["---\nkind: memory\n\nno closing delimiter\n", "---\nsummary: |\n  block\n---\nbody\n"]) {
    await mkdir(join(root, "p"), { recursive: true })
    await writeFile(path, text)
    await refusal(vault.write({ ...entry, text: "y" }), "malformed-header", /Fix the header by hand\.$/)
    assert.equal(await readFile(path, "utf8"), text)
  }
})

test("a file without a header is adopted: the tool fills its own keys and invents no history", async (t) => {
  const { root, vault } = await fixture(t)
  const path = join(root, "p", "legacy.md")
  await mkdir(join(root, "p"), { recursive: true })
  await writeFile(path, "# Legacy\n\nProse only.\n")
  await markRoot(root)
  const result = await vault.write({ ...entry, topic: "legacy", kind: "docs", text: "appended", source: "ses_9" })
  assert.equal(result.created, false)
  assert.equal(result.pocketCreated, false)
  assert.equal(
    await readFile(path, "utf8"),
    "---\nscope: p\ntopic: legacy\nkind: docs\nupdated: 2026-12-14\nsource: ses_9\n---\n# Legacy\n\nProse only.\n\n- 2026-12-14 appended\n",
  )
})

test("a write with a directory into the shared pocket lands the entry and no record", async (t) => {
  const { root, vault } = await fixture(t)
  // The writing session's directory sits outside the vault root: a stray
  // directory inside it would turn the format unknown.
  const dir = await mkdtemp(join(tmpdir(), "vault-session-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const result = await vault.write({ ...fresh, pocket: "global", directory: dir })
  assert.equal(result.pocketCreated, true)
  assert.deepEqual(result.warnings, [])
  assert.equal((await vault.listTopics("global"))[0].entries.length, 1)
  const landed = await stat(join(root, "global", "_pocket.json")).then(
    () => true,
    () => false,
  )
  assert.equal(landed, false)
})
