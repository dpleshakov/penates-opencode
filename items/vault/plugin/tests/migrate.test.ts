import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { chmod, mkdtemp, mkdir, readFile, readdir, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"

import {
  FORMAT_FILE,
  MigrationRefusal,
  MigrationInterrupted,
  Vault,
  buildMigration,
  hashTree,
  renderMigration,
  runMigration,
  scanSource,
  serializeFormatMarker,
  swapMigration,
  verifyMigration,
  verifyPlan,
  type Plan,
  type VerifyResult,
} from "../core/index.ts"
import { formatDate } from "../core/text.ts"
import { day } from "./helpers.ts"

const run = promisify(execFile)
const migratePath = fileURLToPath(new URL("../migrate.ts", import.meta.url))

/** A v1 vault: `_global` with two memory topics, one todo with frontmatter,
 * an empty docs, and a vault.json whose remote the shared pocket must not
 * carry; `penates` with a remote, a docs topic, a registration; the
 * registry, the dream log. Everything else the tests add is a flaw.
 * The root sits inside a scratch parent: the migration builds and backs up
 * beside the root, so the siblings land in the parent and the cleanup
 * removes them all — no fixture directory stays behind in /tmp. */
async function v1(t: TestContext): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), "vault-v1-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = join(parent, "vault")
  await mkdir(join(root, "_global", "memory"), { recursive: true })
  await mkdir(join(root, "_global", "todo"), { recursive: true })
  await mkdir(join(root, "_global", "docs"), { recursive: true })
  await writeFile(join(root, "_global", "vault.json"), '{\n  "created": "2026-11-01",\n  "remote": "github.com/me/global",\n  "aliases": [],\n  "members": []\n}\n')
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
  await writeFile(join(root, "penates", "memory", "project-start.md"), "# Start\n\n- 2026-11-04 a project reference\n")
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

/** A Vault over a v1 fixture, its clock pinned — the migration day, and so
 * the backup's name, stay the same across runs. */
function vaultAt(root: string): Vault {
  return new Vault({ root, now: () => day("2026-12-16"), wsl: false })
}

/** A clean build of the fixture in a fresh directory beside it. */
async function built(t: TestContext): Promise<{ root: string; plan: Plan; dest: string }> {
  const root = await v1(t)
  const plan = await scanSource(root, "2026-12-16")
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  await buildMigration(plan, dest)
  return { root, plan, dest }
}

function problem(plan: { problems: Array<{ where: string; what: string }> }, pattern: RegExp): { where: string; what: string } {
  const found = plan.problems.find((candidate) => pattern.test(candidate.what))
  assert.ok(found !== undefined, `no problem matches ${pattern}: ${JSON.stringify(plan.problems)}`)
  return found
}

/** The line the appended flaw lands on in the `_global` INDEX. */
const APPENDED_AT = 10

/** A VerifyResult that names one forced mismatch: what a verify seam returns
 * when a test drives the discard path. */
function forced(mismatches: string[]): VerifyResult {
  return { sourceProblems: [], oldLines: 0, reproduced: 0, newTopics: 0, accounted: 0, bodies: 0, mismatches }
}

/** The v1 layout, as the fixture root lists it. */
const V1_LAYOUT = ["_dreams.md", "_global", "_paths.json", "penates"]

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
  assert.equal(plan.marker, false)

  const global = plan.pockets.find((pocket) => pocket.source === "_global")
  assert.ok(global !== undefined)
  assert.equal(global.name, "global")
  // The v1 vault.json carried a remote; the shared pocket does not carry it.
  assert.equal(global.remote, undefined)
  assert.deepEqual(global.seeds, {})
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

test("a format marker at the root is seen, not a problem", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, FORMAT_FILE), serializeFormatMarker(0)))
  const plan = await scanSource(root, "2026-12-16")
  assert.deepEqual(plan.problems, [])
  assert.equal(plan.marker, true)
})

test("a registration seeding the shared pocket is dropped, and the pocket takes no seeds", async (t) => {
  const root = await flawed(t, (root) =>
    writeFile(
      join(root, "_paths.json"),
      `${JSON.stringify(
        { roots: [root], paths: { [join(root, "_global")]: { key: "_global" }, [join(root, "penates")]: { key: "penates" } } },
        null,
        2,
      )}\n`,
    ),
  )
  const plan = await scanSource(root, "2026-12-16")
  assert.deepEqual(plan.problems, [])
  const global = plan.pockets.find((pocket) => pocket.source === "_global")
  assert.ok(global !== undefined)
  assert.deepEqual(global.seeds, {})
  const dropped = plan.droppedRegistrations.find((drop) => drop.key === "_global")
  assert.ok(dropped !== undefined)
  assert.equal(dropped.why, "the shared pocket takes no seeds")
  const penates = plan.pockets.find((pocket) => pocket.source === "penates")
  assert.ok(penates !== undefined)
  assert.deepEqual(Object.keys(penates.seeds), [await realpath(join(root, "penates"))])
})

test("the build produces a vault the tools read back, and the source stays untouched", async (t) => {
  const root = await v1(t)
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const sourceBefore = await hashTree(root)
  await buildMigration(await scanSource(root, "2026-12-16"), dest)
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
  // The build marks itself: the tools read the destination without a hand.
  assert.equal(await readFile(join(dest, FORMAT_FILE), "utf8"), serializeFormatMarker())
  const seeded = await realpath(join(root, "penates"))
  const meta = JSON.parse(await readFile(join(dest, "penates", "_pocket.json"), "utf8"))
  assert.deepEqual(meta, { remote: "github.com/me/penates", roots: { [seeded]: { count: 1, last: "2026-12-16" } } })

  const vault = new Vault({ root: dest, wsl: false })
  const view = await vault.pocketView("global")
  assert.match(view, /- wsl-node \(memory\) — native node first on PATH/)
  await vault.write({ pocket: "global", topic: "wsl-node", kind: "memory", text: "a post-migration entry" })
  const edited = await readFile(join(dest, "global", "wsl-node.md"), "utf8")
  assert.match(edited, /^summary: "native node first on PATH"$/m)
  assert.match(edited, /a post-migration entry/)
})

test("verify passes on a fresh migration and catches a corrupted one", async (t) => {
  const { root, dest } = await built(t)
  const clean = await verifyMigration(root, dest)
  assert.deepEqual(clean.mismatches, [])
  assert.deepEqual(clean.sourceProblems, [])
  assert.equal(clean.oldLines, 5)
  assert.equal(clean.reproduced, 5)
  assert.equal(clean.newTopics, 5)
  assert.equal(clean.accounted, 5)
  assert.equal(clean.bodies, 5)

  await writeFile(
    join(dest, "global", "wsl-node.md"),
    "---\nscope: global\ntopic: wsl-node\nkind: memory\nsummary: \"rewritten by hand\"\n---\n# Node in WSL\n",
  )
  const broken = await verifyMigration(root, dest)
  assert.ok(broken.mismatches.some((mismatch) => /summary .* does not carry the INDEX line/.test(mismatch)), JSON.stringify(broken.mismatches))
  assert.ok(broken.mismatches.some((mismatch) => /body does not match the plan byte for byte/.test(mismatch)))
  assert.equal(broken.reproduced, clean.reproduced - 1)
  assert.equal(broken.bodies, clean.bodies - 1)
})

test("the stronger verify catches a tampered body, dream log, metadata, an extra file and a missing marker", async (t) => {
  const { plan, dest } = await built(t)
  assert.deepEqual((await verifyPlan(plan, dest)).mismatches, [])

  const cases: Array<[string, string, (dest: string) => Promise<void>]> = [
    [
      "a body that drifted from the plan",
      /body does not match the plan byte for byte/,
      async (dest) =>
        await writeFile(
          join(dest, "global", "wsl-node.md"),
          "---\nscope: global\ntopic: wsl-node\nkind: memory\nsummary: \"native node first on PATH\"\n---\n# Node in WSL, retold\n",
        ),
    ],
    [
      "a dream log that drifted",
      /_dreams\.md: does not match the source byte for byte/,
      async (dest) => await writeFile(join(dest, "_dreams.md"), (await readFile(join(dest, "_dreams.md"), "utf8")) + "- 2026-12-11 04:00 — extra\n"),
    ],
    [
      "a dream log the plan carries, the build does not",
      /the dream log the plan carries is missing/,
      async (dest) => await rm(join(dest, "_dreams.md")),
    ],
    [
      "metadata that disagrees with the plan",
      /_pocket\.json: does not match the plan/,
      async (dest) => await writeFile(join(dest, "penates", "_pocket.json"), '{ "remote": "github.com/me/other", "roots": {} }\n'),
    ],
    [
      "a file the plan does not name",
      /in the build, not named by the plan/,
      async (dest) => await writeFile(join(dest, "global", "stray.md"), "# Stray\n"),
    ],
    [
      "a marker the build owes",
      /_vault\.json: expected by the plan, absent in the build/,
      async (dest) => await rm(join(dest, FORMAT_FILE)),
    ],
  ]
  for (const [name, pattern, mutate] of cases) {
    const fresh = await built(t)
    await mutate(fresh.dest)
    const result = await verifyPlan(fresh.plan, fresh.dest)
    assert.ok(
      result.mismatches.some((mismatch) => pattern.test(mismatch)),
      `${name}: no mismatch matches ${pattern}: ${JSON.stringify(result.mismatches)}`,
    )
  }
})

test("the build refuses an overlapping or non-empty destination", async (t) => {
  const root = await v1(t)
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const plan = await scanSource(root, "2026-12-16")
  await assert.rejects(buildMigration(plan, join(root, "inside")), MigrationRefusal)
  await mkdir(dest)
  await writeFile(join(dest, "occupied"), "x\n")
  await assert.rejects(buildMigration(plan, dest), /is not empty/)
})

test("the build refuses a destination that a symlink aims into the source", async (t) => {
  const root = await v1(t)
  const plan = await scanSource(root, "2026-12-16")
  const linked = `${root}-link`
  t.after(() => rm(linked, { force: true }))
  await mkdir(join(root, "inside"), { recursive: true })
  await symlink(join(root, "inside"), linked)
  await assert.rejects(buildMigration(plan, linked), /overlaps/)
  // A fresh destination under the symlinked parent resolves through it.
  await assert.rejects(buildMigration(plan, join(linked, "child")), /overlaps/)
})

test("the build refuses while the scan carries problems, on both layers", async (t) => {
  const root = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "orphan.md"), "# Orphan\n"))
  const dest = beside(root)
  t.after(() => rm(dest, { recursive: true, force: true }))
  const plan = await scanSource(root, "2026-12-16")
  await assert.rejects(buildMigration(plan, dest), MigrationRefusal)
  assert.deepEqual(await readdir(dest).then(() => "present", () => "absent"), "absent")
  const dryRun = await cli(["--dry-run", "--root", root])
  assert.equal(dryRun.status, 1, dryRun.stdout)
  assert.match(dryRun.stdout, /vault migration — stopped/)
  assert.match(dryRun.stdout, /result: stopped on 1 problem — nothing written/)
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
  const root = await flawed(t, (root) =>
    writeFile(
      join(root, "_global", "todo", "wsl-node.md"),
      "---\nexpires: 2027-01-01\n---\n\n- 2026-12-04 a todo of the same name\n",
    ),
  )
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

test("the v1 forms the migration does not carry are refused by name", async (t) => {
  const root = await flawed(t, async (root) => {
    await mkdir(join(root, "_global", "members", "copy", "todo"), { recursive: true })
    await writeFile(join(root, "_global", "members", "copy", "todo", "second.md"), "# Second copy\n")
    await mkdir(join(root, "_global", "docs", "areas", "web"), { recursive: true })
    await writeFile(join(root, "_global", "docs", "areas", "web", "page.md"), "# Page\n")
  })
  const plan = await scanSource(root, "2026-12-16")
  const members = problem(plan, /members/)
  assert.equal(members.where, "_global/members")
  assert.match(members.what, /second working copy/)
  const areas = problem(plan, /areas/)
  assert.equal(areas.where, "_global/docs/areas")
  assert.match(areas.what, /monorepo/)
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

test("the swap moves the build in and reverses a failed second rename", async () => {
  const calls: string[] = []
  const record = (from: string, to: string): Promise<void> => {
    calls.push(`${from} → ${to}`)
    return Promise.resolve()
  }
  await swapMigration("/vault", "/vault.prev-2026-12-16", record)
  assert.deepEqual(calls, ["/vault → /vault.prev-2026-12-16", "/vault.new → /vault"])

  calls.length = 0
  const failsOnBuild = (from: string, to: string): Promise<void> =>
    from === "/vault.new" ? Promise.reject(new Error("occupied")) : record(from, to)
  await assert.rejects(swapMigration("/vault", "/vault.prev-2026-12-16", failsOnBuild), /occupied/)
  assert.deepEqual(calls, ["/vault → /vault.prev-2026-12-16", "/vault.prev-2026-12-16 → /vault"])
})

test("a swap whose rollback also fails throws MigrationInterrupted, naming the backup", async () => {
  let call = 0
  const failsAfterTheFirst = (from: string, to: string): Promise<void> =>
    ++call === 1 ? Promise.resolve() : Promise.reject(new Error("occupied"))
  await assert.rejects(swapMigration("/vault", "/vault.prev-2026-12-16", failsAfterTheFirst), (error: unknown) => {
    assert.ok(error instanceof MigrationInterrupted, `expected MigrationInterrupted, got ${String(error)}`)
    assert.match(error.message, /occupied/)
    assert.match(error.message, /\/vault\.prev-2026-12-16/)
    assert.match(error.message, /the swap was interrupted; rename the backup back/)
    assert.match(error.message, /remove the verified build still sitting at \/vault\.new/)
    return true
  })
})

test("a symlink at the vault path is refused, the real directory named", async (t) => {
  const real = await v1(t)
  const link = `${real}-link`
  t.after(() => rm(link, { force: true }))
  await symlink(real, link)
  const outcome = await vaultAt(link).migrate()
  assert.ok(outcome.kind === "refused", `expected refused, got: ${renderMigration(outcome).join(" | ")}`)
  assert.match(outcome.message, /is a symlink/)
  assert.ok(outcome.message.includes(await realpath(real)), outcome.message)
  // Nothing moved, nothing was built: the link and the v1 layout stand.
  assert.equal(await readlink(link), real)
  assert.deepEqual((await readdir(real)).sort(), V1_LAYOUT)
  assert.equal(await readdir(`${link}.new`).then(() => "present", () => "absent"), "absent")
})

test("a deep missing root refuses without building its ancestors", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "vault-deep-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const missing = join(parent, "a", "b", "vault")
  for (const dry of [true, false]) {
    const outcome = await vaultAt(missing).migrate({ dry })
    assert.ok(outcome.kind === "refused", `dry=${dry}: expected refused, got ${outcome.kind}`)
    assert.match(outcome.message, /is not an existing directory/)
    assert.equal(await stat(join(parent, "a")).then(() => "present", () => "absent"), "absent", `dry=${dry} built ancestors`)
  }
})

test("a file squatting on the build path is a refused outcome, not a throw", async (t) => {
  const root = await v1(t)
  const squatter = `${root}.new`
  t.after(() => rm(squatter, { force: true }))
  await writeFile(squatter, "a file, not a directory\n")
  const outcome = await vaultAt(root).migrate()
  assert.ok(outcome.kind === "refused", `expected refused, got: ${renderMigration(outcome).join(" | ")}`)
  assert.match(outcome.message, /\.new/)
  // The file is named, not removed; the vault is untouched.
  assert.equal(await readFile(squatter, "utf8"), "a file, not a directory\n")
  assert.deepEqual((await readdir(root)).sort(), V1_LAYOUT)
})

test("a directory the mount refuses to walk is a refused outcome with the path", async (t) => {
  if (typeof process.geteuid === "function" && process.geteuid() === 0) {
    t.skip("root reads through any permission bits; the refusal needs a real DAC block")
  }
  const root = await v1(t)
  const locked = join(root, "_global", "memory")
  await chmod(locked, 0o000)
  try {
    const outcome = await vaultAt(root).migrate()
    assert.ok(outcome.kind === "refused", `expected refused, got: ${renderMigration(outcome).join(" | ")}`)
    assert.match(outcome.message, /memory/)
  } finally {
    // The fixture's cleanup walks the tree; restore before any hook runs.
    await chmod(locked, 0o755)
  }
})

test("a migration swaps the vault in place: the backup sits beside, the tools read the new layout", async (t) => {
  const root = await v1(t)
  const vault = vaultAt(root)
  const outcome = await vault.migrate()
  assert.ok(
    outcome.kind === "migrated",
    `expected migrated, got: ${renderMigration(outcome).join(" | ")}`,
  )
  const backup = `${root}.prev-2026-12-16`
  assert.equal(outcome.backup, backup)
  assert.deepEqual(outcome.verify.mismatches, [])
  assert.deepEqual(outcome.plan.problems, [])

  // The old layout sits in the backup, whole; the vault carries the new one.
  assert.deepEqual((await readdir(backup)).sort(), V1_LAYOUT)
  assert.deepEqual((await readdir(root)).sort(), ["_dreams.md", "_vault.json", "global", "penates"])
  assert.equal(await readFile(join(root, FORMAT_FILE), "utf8"), serializeFormatMarker())
  // No build and no lock stay behind.
  assert.equal(await readdir(`${root}.new`).then(() => "present", () => "absent"), "absent")
  assert.equal(await readdir(`${root}.lock`).then(() => "present", () => "absent"), "absent")

  assert.equal(await vault.format(), "current")
  const view = await vault.pocketView("global")
  assert.match(view, /- wsl-node \(memory\) — native node first on PATH/)
  await vault.write({ pocket: "global", topic: "wsl-node", kind: "memory", text: "a post-migration entry" })
  const edited = await readFile(join(root, "global", "wsl-node.md"), "utf8")
  assert.match(edited, /a post-migration entry/)

  // A second run on the migrated root refuses: the vault is current now.
  const again = await vault.migrate()
  assert.ok(again.kind === "refused")
  assert.equal(again.state, "current")
  assert.match(again.message, /nothing to migrate/)
})

test("a root marked with format 0 declares the v1 layout and migrates", async (t) => {
  const root = await v1(t)
  await writeFile(join(root, FORMAT_FILE), serializeFormatMarker(0))
  const outcome = await vaultAt(root).migrate()
  assert.ok(outcome.kind === "migrated", `expected migrated, got ${outcome.kind}`)
  assert.deepEqual(outcome.plan.problems, [])
  assert.equal(outcome.plan.marker, true)
  assert.equal(await new Vault({ root, wsl: false }).format(), "current")
})

test("migrate refuses every state that is not a v1 layout, and writes nothing", async (t) => {
  const freshRoot = await mkdtemp(join(tmpdir(), "vault-fresh-"))
  t.after(() => rm(freshRoot, { recursive: true, force: true }))
  const fresh = await vaultAt(freshRoot).migrate()
  assert.ok(fresh.kind === "refused")
  assert.equal(fresh.state, "fresh")
  assert.match(fresh.message, /nothing to migrate/)

  const currentRoot = await mkdtemp(join(tmpdir(), "vault-current-"))
  t.after(() => rm(currentRoot, { recursive: true, force: true }))
  await writeFile(join(currentRoot, FORMAT_FILE), serializeFormatMarker())
  const current = await vaultAt(currentRoot).migrate()
  assert.ok(current.kind === "refused")
  assert.equal(current.state, "current")
  assert.match(current.message, /nothing to migrate/)

  const newerRoot = await mkdtemp(join(tmpdir(), "vault-newer-"))
  t.after(() => rm(newerRoot, { recursive: true, force: true }))
  await mkdir(join(newerRoot, "global"))
  await writeFile(join(newerRoot, FORMAT_FILE), serializeFormatMarker(2))
  const newer = await vaultAt(newerRoot).migrate()
  assert.ok(newer.kind === "refused")
  assert.equal(newer.state, "newer")
  assert.match(newer.message, /newer than this tool's format 1/)

  const unknownRoot = await mkdtemp(join(tmpdir(), "vault-unknown-"))
  t.after(() => rm(unknownRoot, { recursive: true, force: true }))
  await writeFile(join(unknownRoot, "stray.md"), "# Stray\n")
  const unknown = await vaultAt(unknownRoot).migrate()
  assert.ok(unknown.kind === "refused")
  assert.equal(unknown.state, "unknown")

  // Nothing written anywhere: no build beside a refused root, no lock left.
  for (const root of [freshRoot, currentRoot, newerRoot, unknownRoot]) {
    assert.equal(await readdir(`${root}.new`).then(() => "present", () => "absent"), "absent")
    assert.equal(await readdir(`${root}.lock`).then(() => "present", () => "absent"), "absent")
  }
})

test("a dry run names a half-built tree and leaves it; a real run clears it", async (t) => {
  const root = await v1(t)
  const build = `${root}.new`
  await mkdir(join(build, "global"), { recursive: true })
  await writeFile(join(build, "global", "half.md"), "half-built")
  // The crashed build carries the marker the build writes first.
  await writeFile(join(build, "_migrate-build.json"), '{"migration-build": "2026-12-16"}\n')
  const before = await hashTree(root)
  const dry = await vaultAt(root).migrate({ dry: true })
  assert.ok(dry.kind === "dry")
  assert.match(dry.note, /a half-built tree sits at/)
  assert.match(renderMigration(dry).join("\n"), /a half-built tree sits at/)
  // The dry run removed nothing: the build stands, the backup was not made.
  assert.deepEqual((await readdir(build)).sort(), ["_migrate-build.json", "global"])
  assert.equal(await readdir(`${root}.prev-2026-12-16`).then(() => "present", () => "absent"), "absent")
  assert.equal(before.digest, (await hashTree(root)).digest)

  const outcome = await vaultAt(root).migrate()
  assert.ok(outcome.kind === "migrated", `expected migrated, got: ${renderMigration(outcome).join(" | ")}`)
  assert.equal(await readdir(build).then(() => "present", () => "absent"), "absent")
  // The real run swapped: the old layout waits in the backup.
  assert.deepEqual((await readdir(`${root}.prev-2026-12-16`)).sort(), V1_LAYOUT)
})

test("a foreign directory at <root>.new is refused, not removed", async (t) => {
  const root = await v1(t)
  const build = `${root}.new`
  await mkdir(join(build, "mine"), { recursive: true })
  await writeFile(join(build, "mine", "keep.txt"), "keep me")
  const outcome = await vaultAt(root).migrate({ dry: true })
  assert.ok(outcome.kind === "refused")
  assert.match(outcome.message, /carries no migration build marker/)
  // The foreign tree survives; the vault is untouched.
  assert.equal(await readFile(join(build, "mine", "keep.txt"), "utf8"), "keep me")
  assert.deepEqual((await readdir(root)).sort(), V1_LAYOUT)
})

test("an absent root beside a backup refuses with the recovery named", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "vault-interrupted-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  // A swap that stopped between its two renames: the vault path holds nothing,
  // the backup sits beside it.
  const root = join(parent, "vault")
  await mkdir(`${root}.prev-2026-12-16`, { recursive: true })
  const outcome = await vaultAt(root).migrate()
  assert.ok(outcome.kind === "refused")
  assert.equal(outcome.state, "interrupted")
  assert.match(outcome.message, /stopped between its two renames/)
  assert.match(outcome.message, /rename the backup back to the vault path by hand/)
})

test("a missing root refuses without being created", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "vault-migrate-"))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const missing = join(parent, "nowhere")
  const outcome = await vaultAt(missing).migrate()
  assert.ok(outcome.kind === "refused")
  assert.equal(outcome.state, "fresh")
  assert.match(outcome.message, /nothing to migrate/)
  assert.equal(await stat(missing).then(() => "present", () => "absent"), "absent")
})

test("a backup left by an earlier run today refuses as an outcome", async (t) => {
  const root = await v1(t)
  await mkdir(`${root}.prev-2026-12-16`)
  const outcome = await vaultAt(root).migrate()
  assert.ok(outcome.kind === "refused")
  assert.match(outcome.message, /an earlier run today left its backup/)
  // Nothing was built and the vault is untouched.
  assert.equal(await readdir(`${root}.new`).then(() => "present", () => "absent"), "absent")
  assert.deepEqual((await readdir(root)).sort(), V1_LAYOUT)
})

test("a build that fails its verify is discarded and the vault stays untouched", async (t) => {
  const root = await v1(t)
  // The verify seam forces what production never reaches honestly: a build
  // that disagrees with its own plan.
  const outcome = await runMigration(root, { day: "2026-12-16", verify: async () => forced(["forced mismatch"]) })
  assert.ok(outcome.kind === "aborted", `expected aborted, got: ${renderMigration(outcome).join(" | ")}`)
  assert.match(outcome.reason, /failed its verify/)
  assert.match(renderMigration(outcome).join("\n"), /the vault is untouched, the failed build is removed/)
  assert.equal(await readdir(`${root}.new`).then(() => "present", () => "absent"), "absent")
  assert.deepEqual((await readdir(root)).sort(), V1_LAYOUT)
})

test("a source that changes under the run is treated the same way", async (t) => {
  const root = await v1(t)
  // The hash seam reports a different digest after the build: someone wrote
  // into the source while the run worked.
  let call = 0
  const hash = async (): Promise<{ digest: string; files: number }> => (call++ === 0 ? { digest: "before", files: 11 } : { digest: "after", files: 11 })
  const outcome = await runMigration(root, { day: "2026-12-16", hash })
  assert.ok(outcome.kind === "aborted", `expected aborted, got: ${renderMigration(outcome).join(" | ")}`)
  assert.match(outcome.reason, /the source changed while the migration ran/)
  assert.equal(outcome.hash.before, "before")
  assert.equal(outcome.hash.after, "after")
  assert.equal(await readdir(`${root}.new`).then(() => "present", () => "absent"), "absent")
  assert.deepEqual((await readdir(root)).sort(), V1_LAYOUT)
})

test("verify compares the carried header fields against the plan", async (t) => {
  const { plan, dest } = await built(t)
  const todo = join(dest, "global", "gh-token-rotation.md")
  const original = await readFile(todo, "utf8")
  await writeFile(todo, original.replace("expires: 2027-03-12", "expires: 2027-04-12"))
  const result = await verifyPlan(plan, dest)
  assert.ok(
    result.mismatches.some((mismatch) => /header expires "2027-04-12" does not match the plan \("2027-03-12"\)/.test(mismatch)),
    JSON.stringify(result.mismatches),
  )
  await writeFile(todo, original.replace("source: ses_abc123", "source: ses_other"))
  const again = await verifyPlan(plan, dest)
  assert.ok(
    again.mismatches.some((mismatch) => /header source "ses_other" does not match the plan \("ses_abc123"\)/.test(mismatch)),
    JSON.stringify(again.mismatches),
  )
  await writeFile(todo, original)
  assert.deepEqual((await verifyPlan(plan, dest)).mismatches, [])
})

test("the CLI dry-run reports and exits by the result; verify wires through", async (t) => {
  const clean = await v1(t)
  const cleanRun = await cli(["--dry-run", "--root", clean])
  assert.equal(cleanRun.status, 0, cleanRun.stdout)
  assert.match(cleanRun.stdout, /result: clean — dry-run only, nothing written/)
  assert.match(cleanRun.stdout, /problems: none/)

  const dirty = await flawed(t, (root) => writeFile(join(root, "_global", "memory", "orphan.md"), "# Orphan\n"))
  const dirtyRun = await cli(["--dry-run", "--root", dirty])
  assert.equal(dirtyRun.status, 1, dirtyRun.stdout)
  assert.match(dirtyRun.stdout, /result: stopped on 1 problem — nothing written/)
  assert.equal((await hashTree(dirty)).files, 12)

  // An unknown, empty or incomplete argument is a usage error, not a migration.
  assert.equal((await cli(["--bogus"])).status, 2)
  assert.equal((await cli(["--root"])).status, 2)
  assert.equal((await cli(["--root", ""])).status, 2)

  const dest = beside(clean)
  t.after(() => rm(dest, { recursive: true, force: true }))
  await buildMigration(await scanSource(clean, "2026-12-16"), dest)
  const verified = await cli(["--verify", clean, dest])
  assert.equal(verified.status, 0, verified.stdout)
  assert.match(verified.stdout, /result: verified/)
  assert.match(verified.stdout, /bodies byte for byte: 5/)
})
