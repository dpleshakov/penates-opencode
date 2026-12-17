import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { Vault, type WriteInput } from "../core/index.ts"
import { LockTimeout, withLock } from "../core/fs.ts"
import { day, fixture } from "./helpers.ts"

const first: WriteInput = { pocket: "p", topic: "t", kind: "memory", text: "first", create: true }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

test("parallel writes to one topic all land, and no temporary file stays behind", async (t) => {
  const { root, vault } = await fixture(t)
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => vault.write({ ...first, text: `entry ${i}` })),
  )
  assert.equal(results.filter((result) => result.created).length, 1)
  assert.equal(results.filter((result) => result.pocketCreated).length, 1)
  const [topic] = await vault.listTopics("p")
  assert.equal(topic.entries.length, 12)
  assert.equal(new Set(topic.entries.map((entry) => entry.lines[0])).size, 12)
  assert.equal(topic.updated, "2026-12-14")
  assert.deepEqual(await readdir(join(root, "p")), ["t.md"])
})

test("two vault instances over one root never lose an entry", async (t) => {
  const { root } = await fixture(t)
  const left = new Vault({ root, now: () => day("2026-12-14"), wsl: false })
  const right = new Vault({ root, now: () => day("2026-12-14"), wsl: false })
  const writes = [
    ...Array.from({ length: 10 }, (_, i) => () => left.write({ ...first, text: `left ${i}` })),
    ...Array.from({ length: 10 }, (_, i) => () => right.write({ ...first, text: `right ${i}` })),
  ]
  await Promise.all(writes.map((write) => write()))
  const [topic] = await left.listTopics("p")
  assert.equal(topic.entries.length, 20)
  assert.equal(new Set(topic.entries.map((entry) => entry.lines[0])).size, 20)
})

test("a refusing write does not block the writes queued behind it", async (t) => {
  const { vault } = await fixture(t)
  await vault.write(first)
  const outcomes = await Promise.allSettled([
    vault.write({ ...first, kind: "docs", text: "refused" }),
    vault.write({ ...first, text: "second" }),
    vault.write({ ...first, text: "third" }),
  ])
  assert.deepEqual(
    outcomes.map((outcome) => outcome.status),
    ["rejected", "fulfilled", "fulfilled"],
  )
  const [topic] = await vault.listTopics("p")
  assert.deepEqual(
    topic.entries.map((entry) => entry.lines[0]),
    ["first", "second", "third"],
  )
})

test("a write under a live foreign lock waits, times out, and leaves the file alone", async (t) => {
  const { root, vault } = await fixture(t, { lock: { timeoutMs: 150, retryMs: 10, staleMs: 60_000 } })
  await vault.write(first)
  const path = join(root, "p", "t.md")
  const before = await readFile(path, "utf8")
  // A holder in another process: a lock file with a fresh timestamp.
  await writeFile(`${path}.lock`, "99999 foreign")
  const started = Date.now()
  await assert.rejects(
    vault.write({ ...first, text: "second" }),
    (error: unknown) => {
      assert.ok(error instanceof LockTimeout, `expected a LockTimeout, got ${String(error)}`)
      assert.match(error.message, /stayed held by another writer for 150ms/)
      return true
    },
  )
  assert.ok(Date.now() - started >= 140, "the write gave up before the timeout")
  assert.equal(await readFile(path, "utf8"), before)
  // The foreign lock is untouched; once it is gone, the write goes through.
  assert.ok((await stat(`${path}.lock`)).isFile())
  await rm(`${path}.lock`)
  await vault.write({ ...first, text: "second" })
  assert.equal((await vault.listTopics("p"))[0].entries.length, 2)
})

test("a lock left by a dead holder is broken and taken", async (t) => {
  const { root, vault } = await fixture(t, { lock: { timeoutMs: 2_000, retryMs: 10, staleMs: 50 } })
  await vault.write(first)
  const path = join(root, "p", "t.md")
  await writeFile(`${path}.lock`, "1234 2026-01-01T00:00:00.000Z")
  const age = new Date(Date.now() - 60_000)
  await utimes(`${path}.lock`, age, age)
  await vault.write({ ...first, text: "second" })
  assert.equal((await vault.listTopics("p"))[0].entries.length, 2)
  await assert.rejects(stat(`${path}.lock`), { code: "ENOENT" })
})

test("a holder longer than the stale window keeps its lock against a waiter", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "target")
  const options = { timeoutMs: 1_000, retryMs: 10, staleMs: 450 }
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(() => release()) // a failed assert must not leave a beating holder
  const holder = withLock(path, () => gate, options)
  await sleep(50) // the holder is in; the heartbeat refreshes from now on
  // A waiter with the same parameters sees a lock that never grows stale —
  // the holder's heartbeat keeps it fresh — and refuses at its own deadline
  // instead of breaking in.
  const started = Date.now()
  await assert.rejects(withLock(path, async () => {}, options), LockTimeout)
  assert.ok(Date.now() - started >= 900, "the waiter gave up before its deadline")
  release()
  await holder
  await assert.rejects(stat(`${path}.lock`), { code: "ENOENT" })
})

test("a broken holder's heartbeat never refreshes its successor's lock", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "target")
  const options = { timeoutMs: 5_000, retryMs: 10, staleMs: 300 }
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(() => release())
  const holder = withLock(path, () => gate, options)
  await sleep(50)
  // The holder's lock is broken; a foreign token takes the name with an
  // aged stamp of its own.
  await rm(`${path}.lock`, { force: true })
  await writeFile(`${path}.lock`, "99999 foreign")
  const age = new Date(Date.now() - 60_000)
  await utimes(`${path}.lock`, age, age)
  await sleep(500) // several beats pass; the broken holder keeps beating
  const drift = Date.now() - (await stat(`${path}.lock`)).mtimeMs
  assert.ok(drift > 30_000, `the foreign lock was refreshed by the broken holder's heartbeat (drift ${drift}ms)`)
  release()
  await holder
})
