import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import { Vault, canon, gitRoot, type WriteInput } from "../core/index.ts"
import { gitRemote, normalizeRemote, type GitRunner } from "../core/git.ts"
import { fixture, markRoot } from "./helpers.ts"

const run = promisify(execFile)
const options = { home: "/home/u", wsl: false }
const skip: boolean | string = await run("git", ["--version"]).then(
  () => false,
  () => "git is not installed",
)

/** A repository with one commit, so that worktrees can be added to it. */
async function repo(directory: string): Promise<string> {
  await run("git", ["init", "-q", directory])
  await run("git", [
    "-C",
    directory,
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "init",
  ])
  return directory
}

test("canon keeps POSIX paths and strips trailing separators", () => {
  assert.equal(canon("/a//b/", options), "/a/b")
  assert.equal(canon("/", options), "/")
  assert.equal(canon("~/x", options), "/home/u/x")
  assert.equal(canon("~", options), "/home/u")
  assert.equal(canon("C:/Users/x", options), "C:/Users/x")
  assert.equal(canon("/a\\b\\c/", options), "/a/b/c")
})

test("canon maps Windows path forms onto the mounts under WSL", () => {
  const wsl = { home: "/home/u", wsl: true }
  assert.equal(canon("C:/Users/x", wsl), "/mnt/c/Users/x")
  assert.equal(canon("c:\\Users\\x\\", wsl), "/mnt/c/Users/x")
  assert.equal(canon("//wsl$/Ubuntu/home/u/x", wsl), "/home/u/x")
  assert.equal(canon("//wsl.localhost/Ubuntu/home/u/x/", wsl), "/home/u/x")
  assert.equal(canon("//wsl$/Ubuntu", wsl), "/")
})

test("the git root of a subdirectory is the checkout; a linked worktree maps to its main checkout", { skip }, async (t) => {
  const { root } = await fixture(t)
  const main = await repo(join(root, "main"))
  const nested = join(main, "a", "b")
  await mkdir(nested, { recursive: true })
  const expected = await realpath(main)
  assert.equal(await gitRoot(nested, options), expected)
  assert.equal(await gitRoot(main, options), expected)
  const linked = join(root, "linked")
  await run("git", ["-C", main, "worktree", "add", "-q", "-b", "side", linked])
  assert.equal(await gitRoot(linked, options), expected)
  const plain = join(root, "plain")
  await mkdir(plain)
  assert.equal(await gitRoot(plain, options), null)
  assert.equal(await gitRoot(join(root, "missing"), options), null)
})

test("the hint follows the root the pocket was written from on the most days", { skip }, async (t) => {
  const { root, vault, setDay } = await fixture(t)
  const a = await repo(join(root, "a"))
  const b = await repo(join(root, "b"))
  const plain = join(root, "plain")
  await mkdir(plain)
  await markRoot(root) // the repos fill the root by hand; a first write would have marked it
  const toX: WriteInput = { pocket: "x", topic: "t", kind: "memory", text: "x", create: true }
  const toY: WriteInput = { pocket: "y", topic: "t", kind: "memory", text: "y", create: true }
  assert.equal(await vault.hint(a), null)

  setDay("2026-12-10")
  await vault.write({ ...toX, directory: a })
  await vault.write({ ...toY, directory: b })
  setDay("2026-12-11")
  await vault.write({ ...toX, directory: a })
  await vault.write({ ...toY, directory: b })
  setDay("2026-12-12")
  // A session in b wrote about x once: a cross-write must not flip the hint.
  await vault.write({ ...toX, directory: b })
  await vault.write({ ...toY, directory: b })
  setDay("2026-12-14")
  assert.deepEqual(await vault.hint(a), { pocket: "x", weight: 2 })
  assert.deepEqual(await vault.hint(b), { pocket: "y", weight: 3 })
  assert.equal(await vault.hint(join(a, "nowhere")), null)
  assert.equal(await vault.hint(plain), null)

  // The same day counts once, however many writes it carries.
  await vault.write({ ...toX, directory: a })
  await vault.write({ ...toX, directory: a })
  assert.deepEqual(await vault.hint(a), { pocket: "x", weight: 3 })
  // A linked worktree of a weighs like a.
  const linked = join(root, "linked-a")
  await run("git", ["-C", a, "worktree", "add", "-q", "--detach", linked])
  assert.deepEqual(await vault.hint(linked), { pocket: "x", weight: 3 })

  const rootA = await realpath(a)
  const rootB = await realpath(b)
  const meta = JSON.parse(await readFile(join(root, "x", "_pocket.json"), "utf8"))
  assert.deepEqual(Object.keys(meta.roots), [rootA, rootB])
  assert.deepEqual(meta.roots[rootA], { count: 3, last: "2026-12-14" })
  assert.deepEqual(meta.roots[rootB], { count: 1, last: "2026-12-12" })
  assert.match(await vault.startView({ directory: a }), /^hint: this directory looks like pocket "x"$/m)
  assert.doesNotMatch(await vault.startView({ directory: plain }), /^hint:/m)
})

test("the hint never names the shared pocket: its record is not even read", { skip }, async (t) => {
  const { root, vault, setDay } = await fixture(t)
  const a = await repo(join(root, "a"))
  await markRoot(root) // the repo fills the root by hand; a first write would have marked it
  setDay("2026-12-10")
  await vault.write({ pocket: "x", topic: "t", kind: "memory", text: "one", create: true, directory: a })
  // A stale, hand-made record votes global for the same root with a weight
  // no project pocket can beat: the role decides, and the hint reads no
  // record for the shared pocket.
  await mkdir(join(root, "global"), { recursive: true })
  await writeFile(
    join(root, "global", "_pocket.json"),
    `{\n  "remote": "git@github.com:me/x",\n  "roots": { "${await realpath(a)}": { "count": 9, "last": "2026-12-10" } }\n}\n`,
  )
  assert.deepEqual(await vault.hint(a), { pocket: "x", weight: 1 })
})

test("an unreadable pocket record warns and does not stop the entry", { skip }, async (t) => {
  const { root, vault } = await fixture(t)
  const a = await repo(join(root, "a"))
  await markRoot(root) // the repo fills the root by hand; a first write would have marked it
  await vault.write({ pocket: "x", topic: "t", kind: "memory", text: "one", create: true, directory: a })
  assert.deepEqual(await vault.hint(a), { pocket: "x", weight: 1 })
  const record = join(root, "x", "_pocket.json")
  await writeFile(record, "{oops")
  const result = await vault.write({ pocket: "x", topic: "t", kind: "memory", text: "two", directory: a })
  assert.deepEqual(result.warnings, [
    { kind: "metadata", message: `the pocket's root record was not updated: ${record} is not readable as pocket metadata — the entry itself landed; the record is the tools' own, the user's to repair` },
  ])
  assert.equal((await vault.listTopics("x"))[0].entries.length, 2)
  // A scan degrades on an unreadable record, and the tool does not write over it.
  assert.equal(await vault.hint(a), null)
  assert.equal(await readFile(record, "utf8"), "{oops")
})

test("remote URLs fold to one comparable form, credentials never included", () => {
  for (const [url, want] of [
    ["git@github.com:u/r.git", "github.com/u/r"],
    ["https://github.com/u/r.git", "github.com/u/r"],
    ["ssh://git@github.com/u/r.git", "github.com/u/r"],
    ["https://user@github.com/u/r", "github.com/u/r"],
    ["https://github.com/u/r.git?token=abc123", "github.com/u/r"],
    ["https://github.com/u/r#readme", "github.com/u/r"],
    ["git@github.com:u/r.git?token=abc123", "github.com/u/r"],
  ] as const) {
    assert.equal(normalizeRemote(url), want, url)
  }
  const withToken = normalizeRemote("https://x-access-token:ghp_secret@github.com/u/r.git")
  assert.equal(withToken, "github.com/u/r")
  assert.ok(!withToken.includes("@"))
})

test("the remote lands in the pocket record; folders outside git are hinted by their own path", { skip }, async (t) => {
  const { root, vault } = await fixture(t)
  const a = await repo(join(root, "a"))
  await run("git", ["-C", a, "remote", "add", "origin", "git@github.com:u/r.git"])
  const plain = join(root, "plain")
  await mkdir(plain)
  await markRoot(root) // the repo fills the root by hand; a first write would have marked it
  const toX: WriteInput = { pocket: "x", topic: "t", kind: "memory", text: "one", create: true }

  await vault.write({ ...toX, directory: a })
  await vault.write({ ...toX, pocket: "y", directory: plain })
  assert.equal(JSON.parse(await readFile(join(root, "x", "_pocket.json"), "utf8")).remote, "github.com/u/r")
  const metaY = JSON.parse(await readFile(join(root, "y", "_pocket.json"), "utf8"))
  assert.equal(metaY.remote, undefined)
  assert.deepEqual(Object.keys(metaY.roots), [await realpath(plain)])

  assert.deepEqual(await vault.hint(a), { pocket: "x", weight: 1 })
  assert.deepEqual(await vault.hint(plain), { pocket: "y", weight: 1 })
  assert.equal(await vault.hint(join(plain, "sub")), null)

  // A second write the same day from the same repo rewrites the record not at all.
  const meta = await readFile(join(root, "x", "_pocket.json"), "utf8")
  await vault.write({ ...toX, text: "two", directory: a })
  assert.equal(await readFile(join(root, "x", "_pocket.json"), "utf8"), meta)
  assert.equal((await vault.listTopics("x"))[0].entries.length, 2)
})

test("every git call carries windowsHide, so a host without a console gives none of them a window", async () => {
  // The answers git would give a checkout with one remote named upstream: an
  // error for the origin it does not have, its output elsewhere.
  const answers: Record<string, string | Error> = {
    "rev-parse --show-toplevel": "/nowhere/repo\n",
    "rev-parse --path-format=absolute --git-common-dir": "/nowhere/repo/.git\n",
    "rev-parse --path-format=absolute --git-dir": "/nowhere/repo/.git\n",
    "remote get-url origin": new Error("no origin configured"),
    remote: "upstream\n",
    "remote get-url upstream": "git@github.com:u/r.git\n",
  }
  const seen: boolean[] = []
  const standIn: GitRunner = async (args, _cwd, options) => {
    seen.push(options.windowsHide)
    const answer = answers[args.join(" ")]
    if (answer === undefined) throw new Error(`a call the test did not expect: git ${args.join(" ")}`)
    if (answer instanceof Error) throw answer
    return { stdout: answer }
  }
  const withStandIn = { ...options, run: standIn }
  assert.equal(await gitRoot("/nowhere/repo/a", withStandIn), "/nowhere/repo")
  assert.equal(await gitRemote("/nowhere/repo", withStandIn), "github.com/u/r")
  // Three call sites in the root lookup, three in the remote lookup.
  assert.deepEqual(seen, [true, true, true, true, true, true])
})
