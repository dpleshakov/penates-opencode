import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"

import {
  VAULT_FORMAT,
  FORMAT_FILE,
  classifyFormat,
  formatNotice,
  parseFormatStamp,
  readFormatState,
  serializeFormatStamp,
  Vault,
} from "../core/index.ts"
import { day, fixture, refusal, stampRoot } from "./helpers.ts"

/** An empty temporary root, fresh until the test fills it. */
async function bare(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "vault-format-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

/** A v1 layout: one pocket directory carrying an INDEX.md, plus the registry. */
async function v1(t: TestContext): Promise<{ root: string; vault: Vault }> {
  const root = await bare(t)
  await mkdir(join(root, "global"), { recursive: true })
  await writeFile(join(root, "global", "INDEX.md"), "# Global memory\n")
  await writeFile(join(root, "_paths.json"), '{"roots": [], "paths": {}}\n')
  return { root, vault: new Vault({ root, wsl: false }) }
}

test("the stamp serializes to one plain JSON line and parses back strictly", () => {
  assert.equal(serializeFormatStamp(), `{ "format": ${VAULT_FORMAT} }\n`)
  assert.equal(parseFormatStamp(serializeFormatStamp()), VAULT_FORMAT)
  assert.equal(parseFormatStamp(serializeFormatStamp(7)), 7)
  for (const text of ["{oops", "", '{"format": "1"}', "{}", "[]", "null", '{"format": 1.5}']) {
    assert.equal(parseFormatStamp(text), null, text)
  }
})

test("seven states: a readable stamp decides first, empty is fresh only without one, unreadable is unknown", () => {
  assert.deepEqual(classifyFormat(null, false, false), { state: "fresh", format: null })
  assert.deepEqual(classifyFormat(null, true, false), { state: "fresh", format: null })
  assert.deepEqual(classifyFormat(serializeFormatStamp(), true, false), { state: "current", format: VAULT_FORMAT })
  assert.deepEqual(classifyFormat(serializeFormatStamp(2), false, false), { state: "newer", format: 2 })
  assert.deepEqual(classifyFormat("garbage", false, false), { state: "unknown", format: null })
  assert.deepEqual(classifyFormat(null, true, true), { state: "legacy", format: 0 })
  assert.deepEqual(classifyFormat(null, false, true), { state: "unknown", format: null })
  assert.deepEqual(classifyFormat(serializeFormatStamp(), false, true), { state: "current", format: VAULT_FORMAT })
  assert.deepEqual(classifyFormat(serializeFormatStamp(0), true, true), { state: "older", format: 0 })
  assert.deepEqual(classifyFormat(serializeFormatStamp(2), true, true), { state: "newer", format: 2 })
  assert.deepEqual(classifyFormat("garbage", true, true), { state: "unknown", format: null })
  assert.deepEqual(classifyFormat('{"format": "1"}', false, true), { state: "unknown", format: null })
  // Torn beats fresh, and only there: an empty root beside a backup.
  assert.deepEqual(classifyFormat(null, false, false, "/vault.prev-2026-12-17"), {
    state: "torn",
    format: null,
    backup: "/vault.prev-2026-12-17",
  })
  assert.deepEqual(classifyFormat(serializeFormatStamp(2), false, false, "/vault.prev-2026-12-17"), { state: "newer", format: 2 })
  assert.deepEqual(classifyFormat(null, true, true, "/vault.prev-2026-12-17"), { state: "legacy", format: 0 })
})

test("a root reads into its state: missing and empty are fresh, the v1 signs are legacy", async (t) => {
  const missing = join(await bare(t), "nowhere")
  assert.deepEqual(await readFormatState(missing), { state: "fresh", format: null })
  assert.deepEqual(await readFormatState(await bare(t)), { state: "fresh", format: null })

  const { root, vault } = await v1(t)
  assert.deepEqual(await readFormatState(root), { state: "legacy", format: 0 })
  assert.deepEqual(await vault.format(), "legacy")

  // An INDEX.md inside a pocket is sign enough on its own.
  const indexed = await bare(t)
  await mkdir(join(indexed, "global"))
  await writeFile(join(indexed, "global", "INDEX.md"), "# INDEX\n")
  assert.deepEqual(await readFormatState(indexed), { state: "legacy", format: 0 })
})

test("an empty or missing root beside a migration backup reads as torn, with the backup named", async (t) => {
  const parent = await bare(t)
  const empty = join(parent, "vault")
  const backup = join(parent, "vault.prev-2026-12-17")
  await mkdir(backup, { recursive: true })
  assert.deepEqual(await readFormatState(empty), { state: "torn", format: null, backup })

  // A missing root is torn the same way, when its own backup sits beside it.
  assert.deepEqual(await readFormatState(join(parent, "gone")), { state: "fresh", format: null })
  const goneBackup = join(parent, "gone.prev-2026-12-17")
  await mkdir(goneBackup, { recursive: true })
  assert.deepEqual(await readFormatState(join(parent, "gone")), { state: "torn", format: null, backup: goneBackup })

  // Only a backup the swap itself names trips the gate: a hand's directory
  // with the prefix but no day beside it leaves the root fresh.
  await mkdir(join(parent, "hand.prev-notes"), { recursive: true })
  assert.deepEqual(await readFormatState(join(parent, "hand")), { state: "fresh", format: null })
  assert.deepEqual(await readFormatState(join(parent, "gone")), { state: "torn", format: null, backup: goneBackup })

  // A populated root is never torn, whatever sits beside it: a kept backup
  // after a completed migration reads as the vault it is.
  const live = join(parent, "other")
  await mkdir(join(live, "global"), { recursive: true })
  await writeFile(join(live, "global", "t.md"), "---\nscope: global\ntopic: t\nkind: memory\n---\n\n- 2026-12-14 landed\n")
  await stampRoot(live)
  assert.deepEqual(await readFormatState(live), { state: "current", format: VAULT_FORMAT })
})

test("a root reads into its state: stamped, off-by-one, unknown, and unreadable", async (t) => {
  const current = await bare(t)
  await mkdir(join(current, "global"))
  await writeFile(join(current, "global", "t.md"), "---\nscope: global\ntopic: t\nkind: memory\n---\n\n- 2026-12-14 landed\n")
  await stampRoot(current)
  assert.deepEqual(await readFormatState(current), { state: "current", format: VAULT_FORMAT })

  const ahead = await bare(t)
  await writeFile(join(ahead, FORMAT_FILE), serializeFormatStamp(2))
  assert.deepEqual(await readFormatState(ahead), { state: "newer", format: 2 })

  const behind = await bare(t)
  await writeFile(join(behind, FORMAT_FILE), serializeFormatStamp(0))
  assert.deepEqual(await readFormatState(behind), { state: "older", format: 0 })

  // Files without a stamp and without the v1 signs: debris, not a vault.
  const debris = await bare(t)
  await writeFile(join(debris, "stray.md"), "# Stray\n")
  assert.deepEqual(await readFormatState(debris), { state: "unknown", format: null })

  // A stamp that will not read is unknown even on a v1 layout: a hand fixes that.
  const { root } = await v1(t)
  await writeFile(join(root, FORMAT_FILE), "{oops")
  assert.deepEqual(await readFormatState(root), { state: "unknown", format: null })

  // So is a stamp that cannot be read at all — a directory squatting on the name.
  const blocked = await bare(t)
  await writeFile(join(blocked, "stray.md"), "# Stray\n")
  await mkdir(join(blocked, FORMAT_FILE))
  assert.deepEqual(await readFormatState(blocked), { state: "unknown", format: null })
})

test("on a blocked state the start view is the notice, not the pockets", async (t) => {
  const legacy = await v1(t)
  const view = await legacy.vault.startView()
  assert.match(view, /^# Vault \(/)
  assert.match(view, /^## vault format: the vault shows a v1 layout — format 0, while this tool writes format 1$/m)
  assert.match(view, /migrating to format 1 runs through the vault\.migrate tool, on the user's word only — do not start it yourself/)
  assert.match(view, /until then nothing from this session reaches memory/)
  assert.doesNotMatch(view, /^pockets:/m)

  const ahead = await bare(t)
  await mkdir(join(ahead, "global"))
  await writeFile(join(ahead, FORMAT_FILE), serializeFormatStamp(2))
  const newer = await new Vault({ root: ahead, wsl: false }).startView()
  assert.match(newer, /^## vault format: the vault carries format 2, newer than this tool's format 1$/m)
  assert.match(newer, /the plugin item needs updating to format 2 — do not edit the stamp by hand/)

  const behind = await bare(t)
  await writeFile(join(behind, FORMAT_FILE), serializeFormatStamp(0))
  const older = await new Vault({ root: behind, wsl: false }).startView()
  assert.match(older, /^## vault format: the vault carries format 0, older than this tool's format 1$/m)
  assert.match(older, /migrating to format 1 runs through the vault\.migrate tool/)

  const debris = await bare(t)
  await writeFile(join(debris, "stray.md"), "# Stray\n")
  const unknown = await new Vault({ root: debris, wsl: false }).startView()
  assert.match(unknown, /^## vault format: the vault root holds files, carries no readable format stamp, and shows no v1 layout either$/m)
  assert.match(unknown, /either a _vault\.json stamp belongs at the root, or the root has to be emptied — the user decides/)

  const parent = await bare(t)
  const tornRoot = join(parent, "vault")
  const tornBackup = join(parent, "vault.prev-2026-12-17")
  await mkdir(tornBackup, { recursive: true })
  const torn = await new Vault({ root: tornRoot, wsl: false }).startView()
  assert.match(torn, /^## vault format: the vault path holds nothing while a migration backup sits at .* — a swap died between its two renames$/m)
  assert.match(torn, /rename the backup back to the vault path by hand/)
  assert.doesNotMatch(torn, /^pockets:/m)
})

test("on fresh and current the start view is the ordinary view", async (t) => {
  const empty = await bare(t)
  assert.match(await new Vault({ root: empty, wsl: false }).startView(), /^pockets: none yet$/m)

  const root = await bare(t)
  await mkdir(join(root, "global"))
  await writeFile(join(root, "global", "t.md"), "---\nscope: global\ntopic: t\nkind: memory\nsummary: landed\n---\n\n- 2026-12-14 landed\n")
  await stampRoot(root)
  const view = await new Vault({ root, wsl: false }).startView()
  assert.match(view, /^pockets: global$/m)
  assert.match(view, /^- t \(memory\) — landed$/m)
  assert.doesNotMatch(view, /vault format/)
})

test("every tool's path but the migration refuses a blocked format; the raw reads stay open", async (t) => {
  const { root, vault } = await v1(t)
  const pattern = /locked until its format is current/
  await refusal(vault.pocketView("global"), "vault-format", pattern)
  await refusal(vault.search("anything"), "vault-format", pattern)
  await refusal(vault.review(), "vault-format", pattern)
  await refusal(vault.write({ pocket: "global", topic: "t", kind: "memory", text: "x" }), "vault-format", pattern)
  await refusal(vault.write({ pocket: "new", topic: "t", kind: "memory", text: "x", create: true }), "vault-format", pattern)
  // Closed answers closed before any input check: even a bad name gets the gate.
  await refusal(vault.write({ pocket: "..", topic: "t", kind: "memory", text: "x", create: true }), "vault-format", pattern)
  await refusal(vault.dream({ done: "stamped a dream" }), "vault-format", pattern)
  await refusal(vault.dreamProgram({ rows: [], caller: "ses_x" }), "vault-format", pattern)

  // The raw reads stay open — the migration's verify walks the vault with them.
  assert.deepEqual(await vault.listPockets(), ["global"])
  assert.equal((await vault.listTopics("global"))[0]?.topic, "INDEX")

  // One refusal each on the other blocked states: same gate, same code.
  const debris = await bare(t)
  await writeFile(join(debris, "stray.md"), "# Stray\n")
  await refusal(new Vault({ root: debris, wsl: false }).review(), "vault-format", /no readable format stamp/)
  const ahead = await bare(t)
  await writeFile(join(ahead, FORMAT_FILE), serializeFormatStamp(2))
  await refusal(new Vault({ root: ahead, wsl: false }).pocketView("global"), "vault-format", /carries format 2, newer/)
  const lagging = await bare(t)
  await writeFile(join(lagging, FORMAT_FILE), serializeFormatStamp(0))
  await refusal(new Vault({ root: lagging, wsl: false }).review(), "vault-format", /carries format 0, older/)
  // Torn is the gate's state too: a write into the empty path is refused,
  // the recovery named — the memory sits in the backup, not here.
  const parent = await bare(t)
  const tornRoot = join(parent, "vault")
  await mkdir(join(parent, "vault.prev-2026-12-17"), { recursive: true })
  await refusal(new Vault({ root: tornRoot, wsl: false }).write({ pocket: "p", topic: "t", kind: "memory", text: "x", create: true }), "vault-format", /died between its two renames/)
  // The refusal raised nothing — not for a valid call, not for an invalid
  // one: the vault path stays absent, no lock is left behind, the backup
  // keeps its name whole. A hand's `mv` of the backup cannot land inside
  // a directory that does not exist.
  await refusal(new Vault({ root: tornRoot, wsl: false }).write({ pocket: "..", topic: "t", kind: "memory", text: "x" }), "vault-format", pattern)
  await refusal(new Vault({ root: tornRoot, wsl: false }).dream({ done: "stamped a dream" }), "vault-format", pattern)
  assert.equal(await stat(tornRoot).then(() => "present", () => "absent"), "absent")
  assert.equal(await stat(`${tornRoot}.lock`).then(() => "present", () => "absent"), "absent")
  assert.deepEqual(await readdir(join(parent, "vault.prev-2026-12-17")), [])
})

test("the first write stamps the root; refusals before it leave it fresh", async (t) => {
  const { root, vault } = await fixture(t)
  assert.deepEqual(await vault.format(), "fresh")
  await refusal(vault.write({ pocket: "p", topic: "t", kind: "memory", text: "x" }), "unknown-pocket", /no pockets yet/)
  await refusal(vault.write({ pocket: "p", topic: "t", kind: "todo", text: "x", create: true }), "invalid-expires", /a todo needs expires/)
  assert.deepEqual(await vault.format(), "fresh")
  await assert.rejects(readFile(join(root, FORMAT_FILE), "utf8"), { code: "ENOENT" })

  await vault.write({ pocket: "p", topic: "t", kind: "memory", text: "the first entry", create: true })
  assert.equal(await readFile(join(root, FORMAT_FILE), "utf8"), serializeFormatStamp())
  assert.deepEqual(await vault.format(), "current")

  // A second instance reads the stamped root as current and writes freely.
  const other = new Vault({ root, now: () => day("2026-12-15"), wsl: false })
  await other.write({ pocket: "p", topic: "t", kind: "memory", text: "the next day" })
  assert.equal((await vault.listTopics("p"))[0].entries.length, 2)
})

test("the first dream stamp creates the root and stamps it", async (t) => {
  const { root, vault } = await fixture(t)
  await refusal(vault.dream({ done: "   " }), "invalid-input", /done is missing/)
  assert.deepEqual(await vault.format(), "fresh")

  await vault.dream({ done: "replayed two sessions", source: "ses_d" })
  assert.equal(await readFile(join(root, FORMAT_FILE), "utf8"), serializeFormatStamp())
  assert.deepEqual(await vault.format(), "current")
  assert.match(await readFile(join(root, "_dreams.md"), "utf8"), /replayed two sessions/)
})
