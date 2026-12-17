import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { Vault, type WriteInput } from "../core/index.ts"
import { isFile, LockTimeout, withLock } from "../core/fs.ts"
import { day, fixture } from "./helpers.ts"

const first: WriteInput = { pocket: "p", topic: "t", kind: "memory", text: "first", create: true }

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Waits until the check holds, or fails the test at the cap. */
async function until(what: string, check: () => Promise<boolean>): Promise<void> {
  for (let waited = 0; waited < 5_000; waited += 10) {
    if (await check()) return
    await sleep(10)
  }
  assert.fail(`${what} never held within 5s`)
}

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

test("the first waiter breaks a dead lock within its own patience", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const target = join(dir, "target")
  // The leftover lock starts fresh: the waiter outwaits the stale window
  // and then does the breaking. 1_600 sits inside 2_000 the way the
  // default 8s sits inside the default 10s — the waiter must do the
  // breaking within its own patience, not time out.
  await writeFile(`${target}.lock`, "0 dead")
  const options = { timeoutMs: 2_000, retryMs: 10, staleMs: 1_600 }
  const started = Date.now()
  await withLock(target, async () => {}, options)
  const waited = Date.now() - started
  assert.ok(waited >= 1_500, "the waiter took the lock without outwaiting the stale window")
  assert.ok(waited < 2_000, "the first waiter missed its own patience")
  await assert.rejects(stat(`${target}.lock`), { code: "ENOENT" })
})

test("a dangling symlink at the lock path times out instead of spinning forever", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const target = join(dir, "target")
  await symlink(join(dir, "nowhere"), `${target}.lock`)
  const wall = Date.now()
  const started = process.cpuUsage()
  await assert.rejects(
    withLock(target, async () => {}, { timeoutMs: 400, retryMs: 10 }),
    (error: unknown) => {
      assert.ok(error instanceof LockTimeout, `expected a LockTimeout, got ${String(error)}`)
      return true
    },
  )
  const waited = Date.now() - wall
  const used = process.cpuUsage(started)
  assert.ok(waited >= 380, "the wait ended before its deadline")
  assert.ok(waited < 4_000, "the wait ran far past its deadline")
  // Every turn sleeps: the CPU stays a fraction of the wall time instead
  // of burning a core for the whole patience.
  const cpu = (used.user + used.system) / 1_000
  assert.ok(cpu <= waited / 4, `the wait burned ${cpu}ms of CPU for ${waited}ms on the wall`)
})

test("a holder longer than the stale window keeps its lock against a waiter", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "target")
  const options = { timeoutMs: 2_000, retryMs: 10, staleMs: 900 }
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(() => release()) // a failed assert must not leave a beating holder
  const holder = withLock(path, () => gate, options)
  await until("the holder's lock", () => isFile(`${path}.lock`)) // the holder is in; the heartbeat refreshes from now on
  // A waiter with the same parameters sees a lock that never grows stale —
  // the holder's heartbeat keeps it fresh — and refuses at its own deadline
  // instead of breaking in. The window is wide enough that a stalled beat
  // (one goes every 300ms) does not hand the lock to the waiter.
  const started = Date.now()
  await assert.rejects(withLock(path, async () => {}, options), LockTimeout)
  assert.ok(Date.now() - started >= 1_900, "the waiter gave up before its deadline")
  release()
  await holder
  await assert.rejects(stat(`${path}.lock`), { code: "ENOENT" })
})

test("a broken holder's heartbeat never refreshes its successor's lock", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "target")
  const options = { timeoutMs: 5_000, retryMs: 10, staleMs: 900 }
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(() => release())
  const holder = withLock(path, () => gate, options)
  await until("the holder's lock", () => isFile(`${path}.lock`))
  // The holder's lock is broken; a foreign token takes the name with an
  // aged stamp of its own.
  await rm(`${path}.lock`, { force: true })
  await writeFile(`${path}.lock`, "99999 foreign")
  const age = new Date(Date.now() - 60_000)
  await utimes(`${path}.lock`, age, age)
  await sleep(500) // a beat (every 300ms) passes; the broken holder keeps beating
  const drift = Date.now() - (await stat(`${path}.lock`)).mtimeMs
  assert.ok(drift > 30_000, `the foreign lock was refreshed by the broken holder's heartbeat (drift ${drift}ms)`)
  release()
  await holder
})

test("a broken holder's release leaves the successor's lock in place", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "target")
  const options = { timeoutMs: 5_000, retryMs: 10, staleMs: 900 }
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(() => release())
  const holder = withLock(path, () => gate, options)
  await until("the holder's lock", () => isFile(`${path}.lock`))
  // The holder's lock is broken; a successor takes the name with a fresh
  // lock of its own.
  await rm(`${path}.lock`, { force: true })
  await writeFile(`${path}.lock`, "88888 successor")
  const before = await stat(`${path}.lock`)
  release()
  await holder
  // The stale holder's release must not touch the successor's lock — not
  // by moving it aside to judge it, not by refreshing it.
  assert.equal(await readFile(`${path}.lock`, "utf8"), "88888 successor")
  const after = await stat(`${path}.lock`)
  assert.ok(Math.abs(after.mtimeMs - before.mtimeMs) < 20, "the successor's lock was touched on release")
})

test("two processes breaking one dead lock never share the critical section", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-lock-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const target = join(dir, "target")
  const lock = `${target}.lock`
  // One holder, already dead: the token sits on the file, the stamp is old.
  await writeFile(lock, "0 dead")
  const age = new Date(Date.now() - 60_000)
  await utimes(lock, age, age)
  const child = fileURLToPath(new URL("./lock-child.ts", import.meta.url))
  const run = async (name: string): Promise<[number, number]> => {
    const record = join(dir, `${name}.record`)
    const proc = spawn(process.execPath, [child, target, record, "150", "10000"], {
      stdio: "ignore",
      timeout: 30_000,
    })
    const code = await new Promise<number | null>((resolve, reject) => {
      proc.on("error", reject)
      proc.on("close", resolve)
    })
    const text = await readFile(record, "utf8").catch(() => "")
    assert.equal(code, 0, `${name} exited with ${code}${text.trim() ? `: ${text.trim()}` : " (no record)"}`)
    const stamps = text
      .split("\n")
      .filter((line) => line.startsWith("enter ") || line.startsWith("exit "))
      .map((line) => Number(line.split(" ")[1]))
    assert.equal(stamps.length, 2, `expected one enter and one exit, got: ${text.trim()}`)
    return [stamps[0], stamps[1]]
  }
  const [[leftIn, leftOut], [rightIn, rightOut]] = await Promise.all([run("left"), run("right")])
  // Exit is noted inside the section, the next entry after the release:
  // equal stamps still mean no shared moment.
  assert.ok(
    leftOut <= rightIn || rightOut <= leftIn,
    `the critical sections overlapped: ${leftOut} > ${rightIn} and ${rightOut} > ${leftIn}`,
  )
  await assert.rejects(stat(lock), { code: "ENOENT" })
})
