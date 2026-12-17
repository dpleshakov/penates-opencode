import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"

import { Vault } from "../core/index.ts"
import { formatDate } from "../core/text.ts"
import { MigrationRefusal, hashTree, scanSource, verifyMigration, writeMigration } from "../../migrate.ts"
import { stampRoot } from "./helpers.ts"

const run = promisify(execFile)
const migratePath = fileURLToPath(new URL("../../migrate.ts", import.meta.url))

/** A v1 vault: `_global` with two memory topics, one todo with frontmatter
 * and an empty docs; `penates` with a remote, a docs topic, a registration;
 * the registry, the dream log. Everything else the tests add is a flaw. */
async function v1(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "vault-v1-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, "_global", "memory"), { recursive: true })
  await mkdir(join(root, "_global", "todo"), { recursive: true })
  await mkdir(join(root, "_global", "docs"), { recursive: true })
  await writeFile(
    join(root, "_global", "INDEX.md"),
    [
      "# Global memory",
      "",
      "One line per topic, newest last: `- YYYY-MM-DD what the file knows — see memory/<topic>.md`.",
      "",
      "## Entries",
      "",
      "- 2026-12-01 native node first on PATH — see memory/wsl-node.md",
      "- 2026-12-02 the map of the plugin system — see memory/opencode-plugins.md",
      "- 2026-12-03 rotation due in March — see todo/gh-token-rotation.md",
      "",
    ].join("\n"),
  )
  await writeFile(join(root, "_global", "memory", "wsl-node.md"), "# Node in WSL\n\nCore: native node first on PATH.\n\n- 2026-12-01 node 26.15.0 installed\n")
  await writeFile(join(root, "_global", "memory", "opencode-plugins.md"), "# Plugins\n\n- 2026-12-02 discovery and API laws\n")
  await writeFile(
    join(root, "_global", "todo", "gh-token-rotation.md"),
    "---\nexpires: 2027-03-12\nsource: ses_abc123\n---\n\n# gh token rotation\n\n- 2026-12-03 due 2027-03-12\n",
  )
  await mkdir(join(root, "penates", "memory"), { recursive: true })
  await mkdir(join(root, "penates", "docs"), { recursive: true })
  await writeFile(
    join(root, "penates", "INDEX.md"),
    "# INDEX\n\n## Entries\n\n- 2026-11-04 project start — see memory/project-start.md\n- 2026-11-05 the architecture map — see docs/architecture.md\n",
  )
  await writeFile(join(root, "penates", "memory", "project-start.md"), "# Start\n\n- 2026-11-04 tfscli reference\n")
  await writeFile(join(root, "penates", "docs", "architecture.md"), "# Architecture\n\nThe kit is a tree of items.\n")
  await writeFile(
    join(root, "penates", "vault.json"),
    '{\n  "created": "2026-11-04",\n  "remote": "github.com/me/penates",\n  "aliases": [],\n  "members": []\n}\n',
  )
  await writeFile(
    join(root, "_paths.json"),
    `${JSON.stringify(
      {
        roots: [root],
        paths: { [join(root, "penates")]: { key: "penates" }, "/gone/away": { key: "penates" }, "/nowhere/x": { key: "ghost" } },
      },
      null,
      2,
    )}\n`,
  )
  await writeFile(join(root, "_dreams.md"), "# Dreams\n\n- 2026-12-10 03:00 — replayed five sessions\n")
  return root
}

/** The clean fixture with one flaw appended by the test. */
async function flawed(t: TestContext, mutate: (root: string) => Promise<void>): Promise<string> {
  const root = await v1(t)
  await mutate(root)
  return root
}

/** Appends one line to the `_global` INDEX, keeping its shape. */
async function appendGlobalIndex(root: string, line: string): Promise<void> {
  const at = join(root, "_global", "INDEX.md")
  await writeFile(at, (await readFile(at, "utf8")) + `${line}\n`)
}

/** A destination directory beside the source: outside it, fresh. */
function beside(root: string): string {
  return `${root}-dest`
}

function problem(plan: { problems: Array<{ where: string; what: string }> }, pattern: RegExp): { where: string; what: string } {
  const found = plan.problems.find((candidate) => pattern.test(candidate.what))
  assert.ok(found !== undefined, `no problem matches ${pattern}: ${JSON.stringify(plan.problems)}`)
  return found
}

/** The line the appended flaw lands on in the `_global` INDEX. */
const APPENDED_AT = 10

async function cli(args: string[]): Promise<{ status: number; stdout: string }> {
  return run("node", [migratePath, ...args]).then(
    ({ stdout }) => ({ status: 0, stdout }),
    (error: { code?: number | string; stdout?: string }) => ({ status: Number(error.code), stdout: error.stdout ?? "" }),
  )
}

test("a clean v1 vault scans into a plan without problems", async (t) => {
  const root = await v1(t)
  const plan = await scanSource(root, "2026-12-16")
  assert.deepEqual(plan.problems, [])
  assert.equal(plan.pockets.length, 2)
  assert.equal(plan.droppedRegistrations.length, 2)

  const global = plan.pockets.find((pocket) => pocket.source === "_global")
  assert.ok(global !== undefined)
  assert.equal(global.name, "global")
  assert.equal(global.topics.length, 3)
  assert.equal(global.entryLines.length, 3)
  assert.ok(global.dirs.has("memory") && global.dirs.has("todo") && global.dirs.has("docs"))
  const node = global.topics.find((topic) => topic.topic === "wsl-node")
  assert.ok(node !== undefined)
  assert.equal(node.subdir, "memory")
  assert.equal(node.body, "# Node in WSL\n\nCore: native node first on PATH.\n\n- 2026-12-01 node 26.15.0 installed\n")
  assert.equal(node.lines[0].summary, "native node first on PATH")
  assert.equal(node.updated, formatDate((await stat(node.path)).mtime))
  const rotation = global.topics.find((topic) => topic.topic === "gh-token-rotation")
  assert.ok(rotation !== undefined)
  assert.equal(rotation.expires, "2027-03-12")
  assert.equal(rotation.source, "ses_abc123")

  const penates = plan.pockets.find((pocket) => pocket.source === "penates")
  assert.ok(penates !== undefined)
  assert.equal(penates.remote, "github.com/me/penates")
  const seeded = await realpath(join(root, "penates"))
  assert.deepEqual(penates.seeds[seeded], { count: 1, last: "2026-12-16" })
  const dropped = plan.droppedRegistrations.map((drop) => drop.why).sort()
  assert.deepEqual(dropped, ["the path does not exist", "the pocket does not exist"])
})

test("the write produces a vault the tools read back, and the source stays untouched", async (t) => {
  const root = await v1(t)
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const sourceBefore = await hashTree(root)
  await writeMigration(await scanSource(root, "2026-12-16"), dest)
  const sourceAfter = await hashTree(root)
  assert.equal(sourceBefore.digest, sourceAfter.digest)

  const updated = formatDate((await stat(join(root, "_global", "memory", "wsl-node.md"))).mtime)
  assert.equal(
    await readFile(join(dest, "global", "wsl-node.md"), "utf8"),
    `---\nscope: global\ntopic: wsl-node\nkind: memory\nsummary: "native node first on PATH"\nupdated: ${updated}\n---\n` +
      "# Node in WSL\n\nCore: native node first on PATH.\n\n- 2026-12-01 node 26.15.0 installed\n",
  )
  assert.equal(
    await readFile(join(dest, "global", "gh-token-rotation.md"), "utf8"),
    `---\nscope: global\ntopic: gh-token-rotation\nkind: todo\nexpires: 2027-03-12\nsummary: "rotation due in March"\nupdated: ${updated}\nsource: ses_abc123\n---\n` +
      "\n# gh token rotation\n\n- 2026-12-03 due 2027-03-12\n",
  )
  const docs = await readFile(join(dest, "penates", "architecture.md"), "utf8")
  assert.match(docs, /^---\nscope: penates\ntopic: architecture\nkind: docs\nsummary: "the architecture map"\n/)
  assert.match(docs, /\n---\n# Architecture\n\nThe kit is a tree of items\.\n$/)

  for (const missing of [
    join(dest, "_paths.json"),
    join(dest, "global", "INDEX.md"),
    join(dest, "penates", "INDEX.md"),
    join(dest, "penates", "vault.json"),
    join(dest, "global", "docs"),
    join(dest, "global", "_pocket.json"),
  ]) {
    const gone = await stat(missing).then(
      () => false,
      () => true,
    )
    assert.ok(gone, `expected to be absent: ${missing}`)
  }
  assert.equal(await readFile(join(dest, "_dreams.md"), "utf8"), "# Dreams\n\n- 2026-12-10 03:00 — replayed five sessions\n")
  const seeded = await realpath(join(root, "penates"))
  const meta = JSON.parse(await readFile(join(dest, "penates", "_pocket.json"), "utf8"))
  assert.deepEqual(meta, { remote: "github.com/me/penates", roots: { [seeded]: { count: 1, last: "2026-12-16" } } })

  // Until the migration stamps what it builds (task 10), stamp by hand so
  // the tools read the destination at all.
  await stampRoot(dest)
  const vault = new Vault({ root: dest, wsl: false })
  const view = await vault.pocketView("global")
  assert.match(view, /- wsl-node \(memory\) — native node first on PATH/)
  await vault.write({ pocket: "global", topic: "wsl-node", kind: "memory", text: "a post-migration entry" })
  const edited = await readFile(join(dest, "global", "wsl-node.md"), "utf8")
  assert.match(edited, /^summary: "native node first on PATH"$/m)
  assert.match(edited, /a post-migration entry/)
})

test("verify passes on a fresh migration and catches a corrupted one", async (t) => {
  const root = await v1(t)
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  await writeMigration(await scanSource(root, "2026-12-16"), dest)
  const clean = await verifyMigration(root, dest)
  assert.deepEqual(clean.mismatches, [])
  assert.deepEqual(clean.sourceProblems, [])
  assert.equal(clean.oldLines, 5)
  assert.equal(clean.reproduced, 5)
  assert.equal(clean.newTopics, 5)
  assert.equal(clean.accounted, 5)

  await writeFile(join(dest, "global", "wsl-node.md"), "---\nscope: global\ntopic: wsl-node\nkind: memory\nsummary: \"rewritten by hand\"\n---\n# Node in WSL\n")
  const broken = await verifyMigration(root, dest)
  assert.ok(broken.mismatches.some((mismatch) => /summary .* does not carry the INDEX line/.test(mismatch)), JSON.stringify(broken.mismatches))
  assert.equal(broken.reproduced, clean.reproduced - 1)
})

test("an INDEX line without a file stops the scan", async (t) => {
  const root = await flawed(t, (root) => appendGlobalIndex(root, "- 2026-12-04 ghost line — see memory/absent.md"))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /points at memory\/absent\.md, which the pocket does not have/)
  assert.equal(found.where, `_global/INDEX.md:${APPENDED_AT}`)
})

test("a file without an INDEX line stops the scan", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "orphan.md"), "# Orphan\n"))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /a topic file without an INDEX line/)
  assert.equal(found.where, "_global/memory/orphan.md")
})

test("two INDEX lines on one topic stop the scan", async (t) => {
  const root = await flawed(t, (root) => appendGlobalIndex(root, "- 2026-12-05 the node, restated — see memory/wsl-node.md"))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /2 INDEX lines for one topic: memory\/wsl-node\.md \(lines 7, 10\)/)
  assert.equal(found.where, "_global/INDEX.md")
})

test("one topic name in two subdirectories stops the scan", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, "_global", "todo", "wsl-node.md"), "---\nexpires: 2027-01-01\n---\n\n- 2026-12-04 a todo of the same name\n"))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /one topic name in different subdirectories: memory, todo/)
  assert.equal(found.where, "_global/wsl-node.md")
})

test("an invalid topic name stops the scan", async (t) => {
  const root = await flawed(t, async (root) => {
    await writeFile(join(root, "_global", "memory", "bad name.md"), "# Bad\n")
    await writeFile(join(root, "_global", "memory", "_under.md"), "# Under\n")
  })
  const plan = await scanSource(root, "2026-12-16")
  const refused = plan.problems.filter((p) => /the topic name is refused/.test(p.what))
  assert.deepEqual(refused.map((p) => p.where).sort(), ["_global/memory/_under.md", "_global/memory/bad name.md"])
  assert.ok(refused.every((p) => /is refused/.test(p.what)))
})

test("unknown entries at every level stop the scan", async (t) => {
  const root = await flawed(t, async (root) => {
    await writeFile(join(root, "_global", "memory", "notes.txt"), "not a topic")
    await mkdir(join(root, "_global", "memory", "sub"))
    await writeFile(join(root, "_global", "memory", "sub", "x.md"), "# X\n")
    await writeFile(join(root, "_global", "stray.json"), "{}\n")
    await writeFile(join(root, "stray.txt"), "not a pocket\n")
  })
  const plan = await scanSource(root, "2026-12-16")
  assert.equal(problem(plan, /not a topic file/).where, "_global/memory/notes.txt")
  assert.equal(problem(plan, /a subdirectory among the topics/).where, "_global/memory/sub")
  assert.equal(problem(plan, /unknown file in the pocket/).where, "_global/stray.json")
  assert.equal(problem(plan, /unknown file at the vault root/).where, "stray.txt")
})

test("a todo without a readable expires stops the scan", async (t) => {
  const root = await flawed(t, async (root) => {
    await writeFile(join(root, "_global", "todo", "no-expiry.md"), "# No expiry\n")
    await writeFile(join(root, "_global", "todo", "bad-expiry.md"), "---\nexpires: soon\n---\n\n# Bad expiry\n")
  })
  const plan = await scanSource(root, "2026-12-16")
  assert.equal(plan.problems.filter((p) => /a todo without a readable expires/.test(p.what)).length, 2)
})

test("frontmatter on a memory file, and keys on a todo beyond expires and source, stop the scan", async (t) => {
  const root = await flawed(t, async (root) => {
    await writeFile(join(root, "_global", "memory", "with-fm.md"), "---\nsource: ses_x\n---\n\n# With frontmatter\n")
    await writeFile(join(root, "_global", "todo", "extra-key.md"), "---\nexpires: 2027-01-01\nstatus: draft\n---\n\n# Extra key\n")
  })
  const plan = await scanSource(root, "2026-12-16")
  assert.equal(problem(plan, /frontmatter on a memory file/).where, "_global/memory/with-fm.md")
  assert.equal(problem(plan, /keys the migration does not carry: status/).where, "_global/todo/extra-key.md")
})

test("an entry the INDEX cannot route stops the scan", async (t) => {
  const root = await flawed(t, async (root) => {
    await appendGlobalIndex(root, "- 2026-12-04 just words")
    await appendGlobalIndex(root, "- 2026-12-05 words — see elsewhere.md")
  })
  const plan = await scanSource(root, "2026-12-16")
  assert.equal(problem(plan, /an INDEX entry without a `— see` target/).where, `_global/INDEX.md:${APPENDED_AT}`)
  assert.equal(problem(plan, /the INDEX target "elsewhere\.md" does not name a topic file/).where, `_global/INDEX.md:${APPENDED_AT + 1}`)
})

test("the write refuses an overlapping or non-empty destination", async (t) => {
  const root = await v1(t)
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const plan = await scanSource(root, "2026-12-16")
  await assert.rejects(writeMigration(plan, join(root, "inside")), MigrationRefusal)
  await mkdir(dest)
  await writeFile(join(dest, "occupied"), "x\n")
  await assert.rejects(writeMigration(plan, dest), /is not empty/)
})

test("the write refuses a destination that a symlink aims into the source", async (t) => {
  const root = await v1(t)
  const plan = await scanSource(root, "2026-12-16")
  const linked = `${root}-link`
  t.after(() => rm(linked, { force: true }))
  await mkdir(join(root, "inside"), { recursive: true })
  await symlink(join(root, "inside"), linked)
  await assert.rejects(writeMigration(plan, linked), /overlaps/)
  // A fresh destination under the symlinked parent resolves through it.
  await assert.rejects(writeMigration(plan, join(linked, "child")), /overlaps/)
})

test("the write refuses while the scan carries problems, on both layers", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "orphan.md"), "# Orphan\n"))
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const plan = await scanSource(root, "2026-12-16")
  await assert.rejects(writeMigration(plan, dest), MigrationRefusal)
  assert.deepEqual(await readdir(dest).then(() => "present", () => "absent"), "absent")
  const run = await cli([root, dest])
  assert.equal(run.status, 1, run.stdout)
  assert.match(run.stdout, /vault migration — stopped before writing/)
  assert.match(run.stdout, /result: stopped on 1 problem — nothing written/)
  assert.deepEqual(await readdir(dest).then(() => "present", () => "absent"), "absent")
})

test("CRLF sources migrate as the core reads them: LF endings, the text intact", async (t) => {
  const root = await v1(t)
  const index = join(root, "_global", "INDEX.md")
  await writeFile(index, (await readFile(index, "utf8")).replaceAll("\n", "\r\n"))
  const topic = join(root, "_global", "memory", "wsl-node.md")
  await writeFile(topic, (await readFile(topic, "utf8")).replaceAll("\n", "\r\n"))
  const plan = await scanSource(root, "2026-12-16")
  assert.deepEqual(plan.problems, [])
  const node = plan.pockets.find((pocket) => pocket.source === "_global")?.topics.find((candidate) => candidate.topic === "wsl-node")
  assert.ok(node !== undefined)
  assert.equal(node.body, "# Node in WSL\n\nCore: native node first on PATH.\n\n- 2026-12-01 node 26.15.0 installed\n")
  assert.equal(node.lines[0].summary, "native node first on PATH")
})

test("frontmatter that never closes stops the scan", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "unclosed.md"), "---\nsource: ses_x\n\n# Never closed\n"))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /a header the core cannot read/)
  assert.equal(found.where, "_global/memory/unclosed.md")
})

test("two source pockets mapping onto one destination name stop the scan", async (t) => {
  const root = await flawed(t, (root) => mkdir(join(root, "global")))
  const plan = await scanSource(root, "2026-12-16")
  const found = problem(plan, /one pocket name in two source directories: global/)
  assert.equal(found.where, "_global, global")
})

test("the CLI dry-run reports and exits by the result; write and verify wire through", async (t) => {
  const clean = await v1(t)
  const cleanRun = await cli([clean, "--dry-run"])
  assert.equal(cleanRun.status, 0, cleanRun.stdout)
  assert.match(cleanRun.stdout, /result: clean — dry-run only, nothing written/)
  assert.match(cleanRun.stdout, /problems: none/)

  const dirty = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "orphan.md"), "# Orphan\n"))
  const dirtyRun = await cli([dirty, "--dry-run"])
  assert.equal(dirtyRun.status, 1, dirtyRun.stdout)
  assert.match(dirtyRun.stdout, /result: stopped on 1 problem — nothing written/)
  assert.equal((await hashTree(dirty)).files, 11)

  const dest = beside(clean)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const written = await cli([clean, dest])
  assert.equal(written.status, 0, written.stdout)
  assert.match(written.stdout, /result: written — 2 pockets, 5 topic files, _dreams\.md copied/)
  const verified = await cli(["--verify", clean, dest])
  assert.equal(verified.status, 0, verified.stdout)
  assert.match(verified.stdout, /result: verified/)
})
