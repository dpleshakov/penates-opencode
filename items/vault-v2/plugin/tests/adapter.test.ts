import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { KINDS, STATUSES } from "../core/index.ts"
import {
  TOOL_SPECS,
  isTopLevel,
  marksAsWrite,
  readVault,
  searchVault,
  sessionFactsOf,
  writeVault,
  type SessionFacts,
} from "../adapter.ts"
import { fixture, refusal } from "./helpers.ts"

/** A top-level session in a directory of its own, outside the vault root. */
async function seated(t: import("node:test").TestContext, id = "ses_1"): Promise<SessionFacts> {
  const directory = await mkdtemp(join(tmpdir(), "vault-session-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return { id, parentID: null, directory }
}

test("session facts normalize the parent; top level is the absence of one", () => {
  const top = sessionFactsOf({ id: "ses_1", location: { directory: "/w" } })
  assert.deepEqual(top, { id: "ses_1", parentID: null, directory: "/w" })
  assert.equal(isTopLevel(top), true)
  const child = sessionFactsOf({ id: "ses_2", parentID: "ses_1", location: { directory: "/w" } })
  assert.deepEqual(child, { id: "ses_2", parentID: "ses_1", directory: "/w" })
  assert.equal(isTopLevel(child), false)
})

test("read without a pocket is the start view with the session directory's hint", async (t) => {
  const { root, vault } = await fixture(t)
  const session = await seated(t)
  await writeVault({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true }, session, vault)
  const view = await readVault({}, session, vault)
  assert.match(view, /^# Vault \(/)
  assert.match(view, /^pockets: penates$/m)
  assert.match(view, /^hint: this directory looks like pocket "penates"$/m)
  // The start view lists the global pocket's topics, not every pocket's.
  assert.match(view, /^## pocket "global" \(.*\) — no topics yet$/m)
})

test("read with a pocket is that pocket's view; refusals travel as errors", async (t) => {
  const { root, vault } = await fixture(t)
  const session = await seated(t)
  await writeVault({ pocket: "penates", topic: "t", kind: "memory", text: "first", create: true }, session, vault)
  assert.match(await readVault({ pocket: "penates" }, session, vault), /^## pocket "penates"/)
  await refusal(readVault({ pocket: "penate" }, session, vault), "unknown-pocket", /Closest: penates/)
  await refusal(readVault({ pocket: 7 }, session, vault), "invalid-input", /pocket must be a string/)
})

test("search renders hits and refuses an empty query", async (t) => {
  const { root, vault } = await fixture(t)
  const session = await seated(t)
  await writeVault({ pocket: "p", topic: "fix", kind: "memory", text: "the loop was diagnosed and fixed", create: true }, session, vault)
  assert.match(await searchVault({ query: "LOOP fix" }, session, vault), /1 hit for "LOOP fix"/)
  assert.match(await searchVault({ query: "nothing" }, session, vault), /No hits for "nothing"/)
  await refusal(searchVault({ query: "  " }, session, vault), "invalid-input", /non-empty/)
  await refusal(searchVault({}, session, vault), "invalid-input", /non-empty/)
})

test("write maps the call onto the core: the session's source and directory, unforgeable", async (t) => {
  const { root, vault } = await fixture(t)
  const session = await seated(t, "ses_7")
  const content = await writeVault(
    {
      pocket: "penates",
      topic: "t",
      kind: "memory",
      text: "first",
      create: true,
      source: "forged",
      directory: "/nowhere",
    },
    session,
    vault,
  )
  assert.equal(content, "entry 2026-12-14 — pocket created, topic created — penates/t")
  assert.equal((await vault.listTopics("penates"))[0].source, "ses_7")
  const meta = JSON.parse(await readFile(join(root, "penates", "_pocket.json"), "utf8"))
  assert.deepEqual(Object.keys(meta.roots), [await realpath(session.directory)])
})

test("warnings ride along in the write result", async (t) => {
  const { root, vault } = await fixture(t)
  const session = await seated(t)
  const content = await writeVault(
    { pocket: "p", topic: "t", kind: "memory", text: "the fix landed, currently unreleased", create: true },
    session,
    vault,
  )
  assert.equal(content, "entry 2026-12-14 — pocket created, topic created — p/t\nwarning: the text carries status words (currently, unreleased); a dated event does not need them — consider rewriting")
})

test("null through the adapter clears: the draft mark, the summary, an expires", async (t) => {
  const { vault } = await fixture(t)
  const session = await seated(t)
  await writeVault(
    {
      pocket: "p",
      topic: "agree",
      kind: "todo",
      text: "first",
      create: true,
      expires: "2027-01-15",
      status: "draft",
      summary: "S",
    },
    session,
    vault,
  )
  // Agreeing the draft away is a write, not a hand edit of the file.
  const content = await writeVault(
    { pocket: "p", topic: "agree", kind: "todo", text: "the user agreed", status: null, summary: null },
    session,
    vault,
  )
  assert.equal(content, "entry 2026-12-14 — appended — p/agree")
  const [todo] = await vault.listTopics("p")
  assert.deepEqual([todo.status, todo.summary], [undefined, undefined])
  // A todo keeps its expires — null on it is the core's refusal, covered there.
  assert.equal(todo.expires, "2027-01-15")

  await writeVault(
    { pocket: "p", topic: "m", kind: "memory", text: "first", create: true, expires: "2027-01-15" },
    session,
    vault,
  )
  await writeVault({ pocket: "p", topic: "m", kind: "memory", text: "second", expires: null }, session, vault)
  const memory = (await vault.listTopics("p")).find((topic) => topic.topic === "m")
  assert.equal(memory?.expires, undefined)
})

test("only a landed write or a stamped dream silences the nudge, across all five tools", () => {
  const write = { pocket: "p", topic: "t", kind: "memory", text: "the scheme was fixed" }
  for (const tool of TOOL_SPECS) {
    if (tool.name === "write") {
      assert.equal(marksAsWrite(tool.name, write), true, tool.name)
    } else if (tool.name === "dream") {
      assert.equal(marksAsWrite(tool.name, {}), false, tool.name)
      assert.equal(marksAsWrite(tool.name, { done: "replayed three sessions" }), true, tool.name)
    } else {
      assert.equal(marksAsWrite(tool.name, {}), false, tool.name)
      assert.equal(marksAsWrite(tool.name, { pocket: "p" }), false, tool.name)
    }
  }
})

test("the tool specs are data: names, the one assert, schemas tied to the core lists", () => {
  assert.deepEqual(
    TOOL_SPECS.map((tool) => tool.name),
    ["read", "search", "write", "review", "dream"],
  )
  assert.deepEqual(
    TOOL_SPECS.map((tool) => tool.action ?? null),
    [null, null, "memory", null, "memory"],
  )
  const write = TOOL_SPECS[2]
  const properties = (write.input as { properties: Record<string, { enum?: unknown[]; type?: unknown }> }).properties
  assert.deepEqual(properties.kind.enum, [...KINDS])
  assert.deepEqual(properties.status.enum, [...STATUSES, null])
  // The nullable three: a clear travels through the framework to the core.
  for (const field of ["expires", "status", "summary"]) {
    assert.deepEqual(properties[field].type, ["string", "null"])
  }
  assert.deepEqual((write.input as { required: string[] }).required, ["pocket", "topic", "kind", "text"])
  for (const rule of [/past tense/, /status words/, /Never secrets/, /expires/, /create: true/]) {
    assert.match(write.description, rule)
  }
  // review takes nothing; dream takes one optional line.
  assert.deepEqual(TOOL_SPECS[3].input, { type: "object", properties: {}, additionalProperties: false })
  const dream = TOOL_SPECS[4]
  assert.deepEqual((dream.input as { properties: Record<string, unknown> }).properties.done.type, "string")
  for (const rule of [/read-only/, /twin pockets/, /never decides/]) {
    assert.match(TOOL_SPECS[3].description, rule)
  }
  for (const rule of [/archived/, /no \/done/, /a listing is not work/, /never lists itself/]) {
    assert.match(dream.description, rule)
  }
})
