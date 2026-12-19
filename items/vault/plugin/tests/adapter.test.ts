import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { KINDS, STATUSES, LockTimeout, Vault, VaultError } from "../core/index.ts"
import {
  TOOL_SPECS,
  dreamVault,
  isTopLevel,
  marksAsWrite,
  migrateVault,
  readVault,
  runVaultTool,
  searchVault,
  sessionFactsOf,
  writeVault,
  type SessionFacts,
  type SessionList,
  type ToolSpec,
} from "../adapter.ts"
import { day, fixture, refusal } from "./helpers.ts"

/** A top-level session in a directory of its own, outside the vault root. */
async function seated(t: import("node:test").TestContext, id = "ses_1"): Promise<SessionFacts> {
  const directory = await mkdtemp(join(tmpdir(), "vault-session-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return { id, parentID: null, directory }
}

/** A v1 vault in a directory of its own: one pocket, one topic with its
 * INDEX line, the registry — clean for the scan. The clock is pinned, so
 * the backup a real run leaves is a known name beside the vault. */
async function v1(t: import("node:test").TestContext): Promise<{ root: string; vault: Vault }> {
  const parent = await mkdtemp(join(tmpdir(), "vault-adapter-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = join(parent, "vault")
  await mkdir(join(root, "global", "memory"), { recursive: true })
  await writeFile(join(root, "global", "INDEX.md"), "# INDEX\n\n- 2026-12-01 node on PATH — see memory/wsl-node.md\n")
  await writeFile(join(root, "global", "memory", "wsl-node.md"), "# Node\n\n- 2026-12-01 installed\n")
  await writeFile(join(root, "_paths.json"), '{"roots": [], "paths": {}}\n')
  return { root, vault: new Vault({ root, now: () => day("2026-12-16"), wsl: false }) }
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
  assert.match(view, /^## shared pocket "global" \(.*\) — no topics yet$/m)
})

test("read with a pocket is that pocket's view; refusals reach the model as errors", async (t) => {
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

test("warnings appear in the write result", async (t) => {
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

test("only a landed write or a dream closed with done clears the reminder, across all six tools", () => {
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
  // The migration moves the vault; it writes no memory, dry or not.
  assert.equal(marksAsWrite("migrate", { dry: true }), false)
})

test("the tool specs are data: names, three asserts, schemas tied to the core lists", () => {
  assert.deepEqual(
    TOOL_SPECS.map((tool) => tool.name),
    ["read", "search", "write", "review", "dream", "migrate"],
  )
  assert.deepEqual(
    TOOL_SPECS.map((tool) => tool.action ?? null),
    [null, null, "memory", null, "memory", "memory"],
  )
  const write = TOOL_SPECS[2]
  const properties = (write.input as { properties: Record<string, { enum?: unknown[]; type?: unknown }> }).properties
  assert.deepEqual(properties.kind.enum, [...KINDS])
  assert.deepEqual(properties.status.enum, [...STATUSES, null])
  // The nullable three: a clear passes through the framework to the core.
  for (const field of ["expires", "status", "summary"]) {
    assert.deepEqual(properties[field].type, ["string", "null"])
  }
  assert.deepEqual((write.input as { required: string[] }).required, ["pocket", "topic", "kind", "text"])
  for (const rule of [/past tense/, /status words/, /Never secrets/, /expires/, /create: true/]) {
    assert.match(write.description, rule)
  }
  // review takes nothing; dream takes one optional line; migrate one flag.
  assert.deepEqual(TOOL_SPECS[3].input, { type: "object", properties: {}, additionalProperties: false })
  const dream = TOOL_SPECS[4]
  assert.deepEqual((dream.input as { properties: Record<string, unknown> }).properties.done.type, "string")
  for (const rule of [/read-only/, /duplicate pockets/, /never decides/]) {
    assert.match(TOOL_SPECS[3].description, rule)
  }
  for (const rule of [/archived/, /no \/done/, /a listing is not work/, /never lists itself/]) {
    assert.match(dream.description, rule)
  }
  const migrate = TOOL_SPECS[5]
  assert.deepEqual((migrate.input as { properties: Record<string, { type: string }> }).properties.dry.type, "boolean")
  assert.deepEqual((migrate.input as { required?: string[] }).required, undefined)
  for (const rule of [/user's word/, /never start it on your own/, /dry: true/, /backup/, /never as errors/]) {
    assert.match(migrate.description, rule)
  }
})

test("a tool failure is labeled by its class, with the original as the cause", async () => {
  const session = sessionFactsOf({ id: "ses_1", location: { directory: "/w" } })
  const vault = {} as unknown as Vault
  const list: SessionList = async () => ({})
  const throws = (error: unknown): ToolSpec => ({
    name: "dream",
    description: "",
    input: {},
    run: async () => {
      throw error
    },
  })
  const cases: Array<[unknown, RegExp]> = [
    [new VaultError("unknown-pocket", 'Unknown pocket "globl".'), /^vault dream — refused: Unknown pocket "globl"\.$/],
    [
      new LockTimeout("/vault/.lock", 5000),
      /^vault dream — busy: the lock \/vault\/\.lock stayed held by another writer for 5000ms — retry the same call unchanged$/,
    ],
    [
      new Error('Expected a string starting with "ses"'),
      /^vault dream — internal failure: Expected a string starting with "ses" — tell the user; do not retry it blind$/,
    ],
  ]
  for (const [error, pattern] of cases) {
    await assert.rejects(runVaultTool(throws(error), {}, session, vault, list), (thrown: unknown) => {
      assert.ok(thrown instanceof Error, `expected an Error, got ${String(thrown)}`)
      assert.match(thrown.message, pattern)
      assert.equal(thrown.cause, error)
      return true
    })
  }
  // A run that returns passes through untouched.
  const fine: ToolSpec = { name: "review", description: "", input: {}, run: async () => "review: clean" }
  assert.equal(await runVaultTool(fine, {}, session, vault, list), "review: clean")
})

test("a session listing that never converges is an internal failure, not a refusal", async () => {
  const session = sessionFactsOf({ id: "ses_1", location: { directory: "/w" } })
  const vault = {} as unknown as Vault
  const endless: SessionList = async () => ({ data: [], cursor: { next: "more" } })
  const spec: ToolSpec = { name: "dream", description: "", input: {}, run: dreamVault }
  await assert.rejects(runVaultTool(spec, {}, session, vault, endless), (thrown: unknown) => {
    assert.ok(thrown instanceof Error, `expected an Error, got ${String(thrown)}`)
    assert.match(
      thrown.message,
      /^vault dream — internal failure: the session listing does not converge; stopped after 1000 pages — tell the user; do not retry it blind$/,
    )
    return true
  })
})

test("migrate renders every outcome as text; only a migrated one invalidates the view", async (t) => {
  const { root, vault } = await v1(t)
  const session = await seated(t)

  // Dry: the report is the whole effect, the vault stays locked.
  const dry = await migrateVault({ dry: true }, session, vault)
  assert.match(dry.content, /vault migration — dry-run/)
  assert.match(dry.content, /nothing written/)
  assert.equal(dry.invalidate, undefined)
  assert.equal(await vault.format(), "legacy")

  // The real pass: migrated, the tools work from here, the view is stale.
  const done = await migrateVault({}, session, vault)
  assert.match(done.content, /vault migration — migrated/)
  assert.match(done.content, /do not repeat it/)
  assert.equal(done.invalidate, true)
  assert.equal(await vault.format(), "current")
  assert.match(await readFile(join(root, "_vault.json"), "utf8"), /"format": 1/)
})

test("migrate refuses as text, never as a throw; dry takes only a boolean", async (t) => {
  const { root, vault } = await v1(t)
  const session = await seated(t)
  // A vault this tool already writes: nothing to migrate, and the outcome
  // says so instead of throwing.
  await writeFile(join(root, "_vault.json"), '{ "format": 1 }\n')
  const refused = await migrateVault({}, session, vault)
  assert.match(refused.content, /vault migration — refused/)
  assert.match(refused.content, /nothing to migrate/)
  assert.equal(refused.invalidate, undefined)
  await refusal(migrateVault({ dry: "yes" }, session, vault), "invalid-input", /dry must be a boolean/)
})

test("a dream closed with done prints its warnings", async (t) => {
  const { vault } = await fixture(t)
  const session = await seated(t)
  const list: SessionList = async () => {
    throw new Error("a dream closed with done must not walk the sessions")
  }
  const content = await dreamVault({ done: "the fix landed, currently unreleased" }, session, vault, list)
  assert.match(content, /^logged: /m)
  assert.match(content, /warning: the summary carries status words \(currently, unreleased\)/)
})

test("the one error the core throws — an interrupted swap — renders as text too", async (t) => {
  const session = await seated(t)
  const broken = {
    migrate: async () => {
      throw new Error("the swap failed and its rollback failed too: the vault is interrupted")
    },
  } as unknown as Vault
  const rendered = await migrateVault({}, session, broken)
  assert.match(rendered.content, /vault migration — failed/)
  assert.match(rendered.content, /rollback failed/)
  assert.equal(rendered.invalidate, undefined)
})
