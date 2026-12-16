/**
 * One-off migration of a v1 vault — the skill-and-script layout with an
 * `INDEX.md` and `memory/`/`todo/`/`docs/` per pocket, a registry at the
 * root — into the v2 layout the plugin reads: one flat topic file per topic
 * with a full header, `_pocket.json` per pocket, no INDEX, no registry.
 *
 * The source is only ever read: nothing is written to it, and every run
 * that produces a report hashes it before and after to prove that. Dry-run
 * writes nothing; the write goes to a destination directory that does not
 * exist yet or is empty. A header is built only with the core's frontmatter
 * serializer, so the tools read migrated files back without special cases;
 * a pocket with a remote or root seeds gets a `_pocket.json`; a body is
 * carried as the core reads it — line endings normalized to LF, the text
 * itself byte for byte.
 *
 *   node migrate.ts <source> --dry-run         report only, nothing written
 *   node migrate.ts <source> <destination>     write into a fresh directory
 *   node migrate.ts --verify <source> <dest>   old INDEX lines vs new views
 *
 * The run stops with a report and writes nothing when the v1 vault does not
 * match its own INDEX: a line without a file, a file without a line, several
 * lines on one topic, one topic name in two subdirectories, an invalid name,
 * an unknown entry, a todo without a readable `expires`.
 */

import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

import type { TopicInfo } from "./plugin/core/document.ts"
import { createHeader, getHeader, parseDocument, serializeDocument } from "./plugin/core/frontmatter.ts"
import { isMissing } from "./plugin/core/fs.ts"
import { detectWsl, folderRoot, gitRoot, normalizeRemote } from "./plugin/core/git.ts"
import { POCKET_META_FILE, serializePocketMeta, type PocketMeta, type RootWeight } from "./plugin/core/pocket.ts"
import { KINDS, dateProblem, formatDate, isKind, nameProblem, type Kind } from "./plugin/core/text.ts"
import { Vault } from "./plugin/core/vault.ts"

const GLOBAL_SOURCE = "_global"
const GLOBAL_NAME = "global"
/** The only subdirectories a v1 pocket has; their names are the kinds. */
const KIND_DIRS = ["memory", "todo", "docs"] as const

/** A refusal with a message for the operator: nothing was written. */
export class MigrationRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MigrationRefusal"
  }
}

export interface Problem {
  /** Address relative to the source root; `file:line` when a line is known. */
  where: string
  what: string
}

/** One dated entry line of a v1 INDEX, routed to its topic file. */
interface IndexLine {
  /** 1-based line number in the pocket's INDEX.md. */
  at: number
  /** The text between the date and ` — see`; empty when the line has none. */
  summary: string
  subdir: Kind
  topic: string
}

export interface TopicFile {
  pocket: PocketPlan
  subdir: Kind
  topic: string
  path: string
  /** The old file's text below its frontmatter, with CRLF normalized to
   * LF; the text itself is kept byte for byte. */
  body: string
  /** The old file's mtime, as a date; the new header's `updated`. */
  updated: string
  /** Carried from the old todo frontmatter; never invented. */
  expires?: string
  source?: string
  /** The INDEX lines that point here — exactly one when the scan is clean. */
  lines: IndexLine[]
}

export interface PocketPlan {
  /** The pocket's directory name in the source. */
  source: string
  /** The pocket's name in the destination: `_global` becomes `global`. */
  name: string
  path: string
  /** The topic subdirectories the pocket has. */
  dirs: Set<Kind>
  topics: TopicFile[]
  entryLines: IndexLine[]
  indexFile: boolean
  vaultJson: boolean
  /** From `vault.json`, in the core's comparable form; absent when null. */
  remote?: string
  /** Seeds from the registry's live registrations, keyed by canonical root. */
  seeds: Record<string, RootWeight>
}

export interface DroppedRegistration {
  path: string
  key: string
  why: string
}

export interface Plan {
  root: string
  /** The migration day; the `last` of every root seed. */
  day: string
  pockets: PocketPlan[]
  dreams: string | null
  registry: boolean
  droppedRegistrations: DroppedRegistration[]
  problems: Problem[]
  /** Files the source holds, as the source hash counted them. */
  files: number
}

const INDEX_ENTRY = /^- (\d{4}-\d{2}-\d{2}) (.*)$/
const INDEX_SEE = /^(.*) — see (\S+)$/
const INDEX_TARGET = new RegExp(`^(${KINDS.join("|")})/([^/]+)\\.md$`)
const HEADER_KEY = /^([A-Za-z0-9][\w.-]*):/

/**
 * Reads a v1 vault into a plan. Everything that refuses the migration is
 * collected as a problem with an address down to the line; the plan carries
 * the full picture either way, so a report renders from it alone.
 */
export async function scanSource(root: string, day: string = formatDate(new Date())): Promise<Plan> {
  const plan: Plan = {
    root: resolve(root),
    day,
    pockets: [],
    dreams: null,
    registry: false,
    droppedRegistrations: [],
    problems: [],
    files: 0,
  }
  for (const entry of await readdir(plan.root, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await scanPocket(plan, join(plan.root, entry.name), entry.name)
      continue
    }
    if (entry.isFile() && entry.name === "_dreams.md") {
      plan.dreams = join(plan.root, entry.name)
      continue
    }
    if (entry.isFile() && entry.name === "_paths.json") {
      plan.registry = true
      continue
    }
    plan.problems.push({ where: entry.name, what: "unknown file at the vault root" })
  }
  if (plan.registry) await seedRoots(plan, join(plan.root, "_paths.json"))
  const byName = new Map<string, PocketPlan[]>()
  for (const pocket of plan.pockets) {
    const list = byName.get(pocket.name) ?? []
    list.push(pocket)
    byName.set(pocket.name, list)
  }
  for (const [name, list] of byName) {
    if (list.length > 1) {
      plan.problems.push({
        where: list.map((pocket) => pocket.source).join(", "),
        what: `one pocket name in two source directories: ${name}`,
      })
    }
  }
  return plan
}

async function scanPocket(plan: Plan, path: string, source: string): Promise<void> {
  const name = source === GLOBAL_SOURCE ? GLOBAL_NAME : source
  const pocket: PocketPlan = {
    source,
    name,
    path,
    dirs: new Set(),
    topics: [],
    entryLines: [],
    indexFile: false,
    vaultJson: false,
    seeds: {},
  }
  plan.pockets.push(pocket)
  const refused = nameProblem(name)
  if (refused !== null) {
    plan.problems.push({ where: source, what: `the pocket name is refused: ${refused}` })
    return
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const where = `${source}/${entry.name}`
    if (entry.isDirectory()) {
      if (!isKind(entry.name)) {
        plan.problems.push({ where, what: "unknown subdirectory in the pocket" })
        continue
      }
      pocket.dirs.add(entry.name)
      await scanTopics(plan, pocket, entry.name, join(path, entry.name))
      continue
    }
    if (entry.isFile() && entry.name === "INDEX.md") {
      pocket.indexFile = true
      continue
    }
    if (entry.isFile() && entry.name === "vault.json") {
      pocket.vaultJson = true
      await readRemote(plan, pocket, join(path, entry.name))
      continue
    }
    plan.problems.push({ where, what: entry.isFile() ? "unknown file in the pocket" : "neither a file nor a directory" })
  }
  await readIndex(plan, pocket)
  matchLines(plan, pocket)
}

async function scanTopics(plan: Plan, pocket: PocketPlan, subdir: Kind, dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const where = `${pocket.source}/${subdir}/${entry.name}`
    if (!entry.isFile() || !entry.name.endsWith(".md")) {
      plan.problems.push({ where, what: entry.isDirectory() ? "a subdirectory among the topics" : "not a topic file" })
      continue
    }
    const topic = entry.name.slice(0, -3)
    const refused = nameProblem(topic)
    if (refused !== null) {
      plan.problems.push({ where, what: `the topic name is refused: ${refused}` })
      continue
    }
    const at = join(dir, entry.name)
    const text = await readFile(at, "utf8")
    const doc = parseDocument(text)
    if (doc.headerProblem !== null) {
      plan.problems.push({ where, what: `a header the core cannot read: ${doc.headerProblem}` })
      continue
    }
    const file: TopicFile = {
      pocket,
      subdir,
      topic,
      path: at,
      body: doc.body,
      updated: formatDate((await stat(at)).mtime),
      lines: [],
    }
    if (subdir === "todo") {
      const expires = doc.header !== null ? getHeader(doc.header, "expires") : undefined
      if (expires === undefined || dateProblem(expires) !== null) {
        plan.problems.push({ where, what: "a todo without a readable expires" })
        continue
      }
      file.expires = expires
      const source = doc.header !== null ? getHeader(doc.header, "source") : undefined
      if (source !== undefined) file.source = source
      const extra = new Set<string>()
      for (const line of doc.header?.lines ?? []) {
        const key = HEADER_KEY.exec(line)?.[1]
        if (key !== undefined && key !== "expires" && key !== "source") extra.add(key)
      }
      if (extra.size > 0) {
        plan.problems.push({
          where,
          what: `the todo's frontmatter carries keys the migration does not carry: ${[...extra].join(", ")}`,
        })
        continue
      }
    } else if (doc.header !== null) {
      plan.problems.push({ where, what: `frontmatter on a ${subdir} file; the migration carries it only for todos` })
      continue
    }
    pocket.topics.push(file)
  }
}

async function readRemote(plan: Plan, pocket: PocketPlan, at: string): Promise<void> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(at, "utf8"))
  } catch {
    plan.problems.push({ where: `${pocket.source}/vault.json`, what: "not readable JSON" })
    return
  }
  const remote = (parsed as { remote?: unknown } | null)?.remote
  if (remote === undefined || remote === null) return
  if (typeof remote !== "string" || remote.trim() === "") {
    plan.problems.push({ where: `${pocket.source}/vault.json`, what: "the remote is neither a string nor null" })
    return
  }
  pocket.remote = normalizeRemote(remote)
}

/** Roots are seeded from the registry's live registrations only: one day,
 * one count, per canonical root — what a first write from there would do. */
async function seedRoots(plan: Plan, at: string): Promise<void> {
  let parsed: { paths?: unknown } | null
  try {
    parsed = JSON.parse(await readFile(at, "utf8"))
  } catch {
    plan.problems.push({ where: "_paths.json", what: "not readable JSON" })
    return
  }
  const paths = parsed?.paths
  if (typeof paths !== "object" || paths === null || Array.isArray(paths)) {
    plan.problems.push({ where: "_paths.json", what: "the registry has no paths map" })
    return
  }
  const options = { home: homedir(), wsl: detectWsl() }
  for (const [path, spec] of Object.entries(paths as Record<string, { key?: unknown }>)) {
    const key = typeof spec?.key === "string" ? spec.key : ""
    const pocket = key === "" ? undefined : plan.pockets.find((candidate) => candidate.source === key)
    if (pocket === undefined) {
      plan.droppedRegistrations.push({ path, key, why: key === "" ? "no pocket key" : "the pocket does not exist" })
      continue
    }
    let live = false
    try {
      live = (await stat(path)).isDirectory()
    } catch {
      live = false
    }
    if (!live) {
      plan.droppedRegistrations.push({ path, key, why: "the path does not exist" })
      continue
    }
    const root = (await gitRoot(path, options)) ?? (await folderRoot(path, options))
    pocket.seeds[root] = { count: 1, last: plan.day }
  }
}

/** Splits a pocket's INDEX into dated entry lines, each routed to the topic
 * file it names; prose, headings and the template lines are not entries. */
async function readIndex(plan: Plan, pocket: PocketPlan): Promise<void> {
  if (!pocket.indexFile) return
  const text = (await readFile(join(pocket.path, "INDEX.md"), "utf8")).replaceAll("\r\n", "\n")
  text.split("\n").forEach((line, i) => {
    const entry = INDEX_ENTRY.exec(line)
    if (entry === null) return
    const at = i + 1
    const where = `${pocket.source}/INDEX.md:${at}`
    const see = INDEX_SEE.exec(entry[2])
    if (see === null) {
      plan.problems.push({ where, what: "an INDEX entry without a `— see` target" })
      return
    }
    const target = INDEX_TARGET.exec(see[2])
    if (target === null) {
      plan.problems.push({ where, what: `the INDEX target "${see[2]}" does not name a topic file` })
      return
    }
    pocket.entryLines.push({ at, summary: see[1].trim(), subdir: target[1] as Kind, topic: target[2] })
  })
}

/** The 1:1 of lines and files: every line finds its file, every file has a
 * line, no file carries two, no topic name sits in two subdirectories. */
function matchLines(plan: Plan, pocket: PocketPlan): void {
  for (const line of pocket.entryLines) {
    const topic = pocket.topics.find((candidate) => candidate.subdir === line.subdir && candidate.topic === line.topic)
    if (topic === undefined) {
      plan.problems.push({
        where: `${pocket.source}/INDEX.md:${line.at}`,
        what: `the line points at ${line.subdir}/${line.topic}.md, which the pocket does not have`,
      })
      continue
    }
    topic.lines.push(line)
  }
  for (const topic of pocket.topics) {
    const where = `${pocket.source}/${topic.subdir}/${topic.topic}.md`
    if (topic.lines.length === 0) plan.problems.push({ where, what: "a topic file without an INDEX line" })
    else if (topic.lines.length > 1) {
      const at = topic.lines.map((line) => line.at).join(", ")
      plan.problems.push({
        where: `${pocket.source}/INDEX.md`,
        what: `${topic.lines.length} INDEX lines for one topic: ${topic.subdir}/${topic.topic}.md (lines ${at})`,
      })
    }
  }
  const byName = new Map<string, TopicFile[]>()
  for (const topic of pocket.topics) {
    const list = byName.get(topic.topic) ?? []
    list.push(topic)
    byName.set(topic.topic, list)
  }
  for (const [name, list] of byName) {
    if (list.length > 1) {
      plan.problems.push({
        where: `${pocket.source}/${name}.md`,
        what: `one topic name in different subdirectories: ${list.map((topic) => topic.subdir).join(", ")}`,
      })
    }
  }
}

/**
 * Writes the plan into a destination directory that does not exist yet or
 * is empty. The source is never touched; `_dreams.md` is copied as is;
 * `INDEX.md`, `vault.json` and `_paths.json` are left behind. Refuses when
 * the scan still carries problems or the destination overlaps the source.
 */
export async function writeMigration(plan: Plan, destination: string): Promise<void> {
  if (plan.problems.length > 0) {
    throw new MigrationRefusal(`the scan found ${plan.problems.length} problem(s); nothing is written until they are resolved`)
  }
  // Both sides in their real form: a symlinked destination aiming into the
  // source must be refused before anything follows the link, and a missing
  // destination resolves onto its nearest existing ancestor.
  const [source, dest] = await Promise.all([realOf(plan.root), realOf(destination)])
  if (inside(source, dest) || inside(dest, source)) {
    throw new MigrationRefusal(`the destination ${destination} overlaps the source ${plan.root}`)
  }
  const existing = await readdir(resolve(destination)).catch((error: unknown) => {
    if (isMissing(error)) return null
    throw error
  })
  if (existing !== null && existing.length > 0) {
    throw new MigrationRefusal(`the destination ${resolve(destination)} is not empty; the migration writes into a fresh directory`)
  }
  await mkdir(resolve(destination), { recursive: true })
  try {
    for (const pocket of plan.pockets) {
      const dir = join(dest, pocket.name)
      await mkdir(dir, { recursive: true })
      for (const topic of pocket.topics) {
        const summary = topic.lines[0]?.summary || undefined
        const header = createHeader({
          scope: pocket.name,
          topic: topic.topic,
          kind: topic.subdir,
          expires: topic.expires,
          summary,
          updated: topic.updated,
          source: topic.source,
        })
        const text = serializeDocument({ header, headerProblem: null, body: topic.body })
        await writeFile(join(dir, `${topic.topic}.md`), text, "utf8")
      }
      if (pocket.remote !== undefined || Object.keys(pocket.seeds).length > 0) {
        const meta: PocketMeta = { roots: pocket.seeds }
        if (pocket.remote !== undefined) meta.remote = pocket.remote
        await writeFile(join(dir, POCKET_META_FILE), serializePocketMeta(meta), "utf8")
      }
    }
    if (plan.dreams !== null) await copyFile(plan.dreams, join(dest, "_dreams.md"))
  } catch (error) {
    // The destination was empty when the run took it; a failed run leaves
    // nothing behind, so a rerun starts clean.
    await rm(resolve(destination), { recursive: true, force: true })
    throw error
  }
}

export interface VerifyResult {
  /** Scan problems the old vault still carries, if any. */
  sourceProblems: Problem[]
  oldLines: number
  /** Old INDEX lines the new views reproduce in full. */
  reproduced: number
  newTopics: number
  /** New topics an old INDEX line accounts for. */
  accounted: number
  mismatches: string[]
}

/**
 * Compares the old vault's INDEX lines against the new vault's views, read
 * through the core itself: every old line must come back as a topic with
 * the kind its subdirectory named and the summary the line carried, and
 * every new topic must be accounted for by an old line.
 */
export async function verifyMigration(source: string, destination: string): Promise<VerifyResult> {
  const plan = await scanSource(source)
  const vault = new Vault({ root: destination })
  const pockets = await vault.listPockets()
  const views = new Map<string, TopicInfo[]>()
  for (const pocket of pockets) views.set(pocket, await vault.listTopics(pocket))
  const result: VerifyResult = { sourceProblems: plan.problems, oldLines: 0, reproduced: 0, newTopics: 0, accounted: 0, mismatches: [] }
  const expected = new Set<string>()
  for (const pocket of plan.pockets) {
    const view = views.get(pocket.name)
    for (const line of pocket.entryLines) {
      result.oldLines++
      expected.add(`${pocket.name}/${line.topic}`)
      if (view === undefined) {
        result.mismatches.push(`${pocket.source}: the new vault has no pocket "${pocket.name}"`)
        continue
      }
      const topic = view.find((candidate) => candidate.topic === line.topic)
      if (topic === undefined) {
        result.mismatches.push(`${pocket.name}/${line.topic}: the new view has no topic for ${pocket.source}/INDEX.md:${line.at}`)
        continue
      }
      let reproduced = true
      if (topic.kind !== line.subdir) {
        result.mismatches.push(`${pocket.name}/${line.topic}: kind is "${topic.kind}", the old line's subdirectory was "${line.subdir}"`)
        reproduced = false
      }
      const want = line.summary || undefined
      if ((topic.summary?.trim() ?? "") !== (want ?? "")) {
        result.mismatches.push(`${pocket.name}/${line.topic}: summary ${JSON.stringify(topic.summary)} does not carry the INDEX line ${JSON.stringify(want ?? "")}`)
        reproduced = false
      }
      if (reproduced) result.reproduced++
    }
  }
  for (const [pocket, list] of views) {
    if (!plan.pockets.some((candidate) => candidate.name === pocket)) {
      result.mismatches.push(`${pocket}: a pocket the old vault does not have`)
    }
    for (const topic of list) {
      result.newTopics++
      if (expected.has(`${pocket}/${topic.topic}`)) result.accounted++
      else result.mismatches.push(`${pocket}/${topic.topic}: a new topic no old INDEX line accounts for`)
    }
  }
  return result
}

/** The source's whole tree as one digest: any change to any file shows. */
export async function hashTree(root: string): Promise<{ digest: string; files: number }> {
  const hash = createHash("sha256")
  let files = 0
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), path)
        continue
      }
      hash.update(`${path}\0`)
      if (entry.isFile()) {
        files++
        hash.update(await readFile(join(dir, entry.name)))
      }
    }
  }
  await walk(resolve(root), "")
  return { digest: hash.digest("hex"), files }
}

const USAGE = [
  "usage: node migrate.ts <source> --dry-run",
  "       node migrate.ts <source> <destination>",
  "       node migrate.ts --verify <source> <destination>",
].join("\n")

/** The path's real form; a missing tail resolves onto its nearest existing
 * ancestor, so a fresh destination compares truthfully. */
async function realOf(path: string): Promise<string> {
  let at = resolve(path)
  const tail: string[] = []
  for (;;) {
    try {
      return join(await realpath(at), ...tail)
    } catch (error) {
      if (!isMissing(error)) throw error
    }
    const parent = dirname(at)
    if (parent === at) return join(at, ...tail)
    tail.unshift(basename(at))
    at = parent
  }
}

/** Whether `child` sits at or under `parent`, whatever the separators. */
function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  if (rel === "") return true
  if (isAbsolute(rel)) return false
  return rel.split(/[\\/]/)[0] !== ".."
}

function plural(count: number): string {
  return `${count} problem${count === 1 ? "" : "s"}`
}

function renderScan(plan: Plan, title: string, footer: string[]): string[] {
  const out: string[] = [title, `source: ${plan.root} (${plan.files} files under it)`]
  for (const pocket of plan.pockets) {
    out.push(`pocket ${pocket.source} → ${pocket.name}${pocket.topics.length > 0 ? ` — ${pocket.topics.length} topic files` : ""}`)
    const kinds = KIND_DIRS.filter((kind) => pocket.dirs.has(kind))
    if (kinds.length > 0) {
      const byKind = kinds
        .map((kind) => {
          const count = pocket.topics.filter((topic) => topic.subdir === kind).length
          return `${kind} ${count}${count === 0 ? " (empty, dropped)" : ""}`
        })
        .join(", ")
      out.push(`  topics by kind: ${byKind}`)
    }
    const matched = pocket.topics.reduce((count, topic) => count + topic.lines.length, 0)
    const duplicates = pocket.topics.filter((topic) => topic.lines.length > 1).length
    out.push(`  INDEX: ${pocket.entryLines.length} entry lines, ${matched} matched, ${duplicates} duplicate`)
    const expires = pocket.topics.filter((topic) => topic.expires !== undefined).length
    const source = pocket.topics.filter((topic) => topic.source !== undefined).length
    const summaries = pocket.topics.filter((topic) => (topic.lines[0]?.summary ?? "") !== "").length
    out.push(`  headers: ${pocket.topics.length} built; carried from frontmatter: expires ${expires}, source ${source}`)
    out.push(`  summaries: ${summaries} from INDEX lines`)
    const seeds = Object.entries(pocket.seeds)
    const metadata = [
      pocket.remote !== undefined ? `remote ${pocket.remote}` : null,
      seeds.length > 0 ? `${seeds.length} root seed${seeds.length === 1 ? "" : "s"}` : null,
    ].filter((part) => part !== null)
    out.push(`  metadata: ${metadata.join(", ") || "none"}`)
    for (const [root, weight] of seeds) out.push(`    ${root} → {count: ${weight.count}, last: ${weight.last}}`)
    const dropped = [pocket.indexFile ? "INDEX.md" : null, pocket.vaultJson ? "vault.json" : null].filter((part) => part !== null)
    if (dropped.length > 0) out.push(`  dropped: ${dropped.join(", ")}`)
  }
  const rootNotes = [plan.dreams !== null ? "_dreams.md copied as is" : "no _dreams.md", plan.registry ? "_paths.json dropped" : "no _paths.json"]
  out.push(`vault root: ${rootNotes.join("; ")}`)
  for (const drop of plan.droppedRegistrations) out.push(`  registration dropped: ${drop.path} → ${drop.key} (${drop.why})`)
  if (plan.problems.length > 0) {
    out.push(`problems (${plan.problems.length}):`)
    for (const problem of plan.problems) out.push(`  - ${problem.where} — ${problem.what}`)
  } else {
    out.push("problems: none")
  }
  out.push(...footer)
  return out
}

async function runVerify(source: string, destination: string): Promise<number> {
  const before = await hashTree(source)
  const result = await verifyMigration(source, destination)
  const after = await hashTree(source)
  const unchanged = before.digest === after.digest
  const out = [
    "vault migration — verify",
    `old: ${resolve(source)}  new: ${resolve(destination)}`,
    `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED)"}`,
    `old INDEX lines: ${result.oldLines}; reproduced in the new views: ${result.reproduced}`,
    `new topics: ${result.newTopics}; accounted for by old lines: ${result.accounted}`,
  ]
  if (result.sourceProblems.length > 0) {
    out.push(`the old vault still has scan problems (${plural(result.sourceProblems.length)}):`)
    for (const problem of result.sourceProblems) out.push(`  - ${problem.where} — ${problem.what}`)
  }
  if (result.mismatches.length > 0) {
    out.push(`mismatches (${result.mismatches.length}):`)
    for (const mismatch of result.mismatches) out.push(`  - ${mismatch}`)
    out.push("result: failed")
  } else {
    out.push("mismatches: none", "result: verified")
  }
  console.log(out.join("\n"))
  return result.mismatches.length > 0 || !unchanged ? 1 : 0
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  if (argv[0] === "--verify") {
    const [, source, destination] = argv
    if (source === undefined || destination === undefined) {
      console.error(USAGE)
      return 2
    }
    return runVerify(source, destination)
  }
  const dry = argv.includes("--dry-run")
  const rest = argv.filter((argument) => argument !== "--dry-run")
  if (rest.length < 1 || rest.length > 2) {
    console.error(USAGE)
    return 2
  }
  const [source, destination] = rest
  const info = await stat(source).catch(() => null)
  if (info === null || !info.isDirectory()) {
    console.error(`migrate: ${source} is not a directory`)
    return 2
  }
  const before = await hashTree(source)
  const plan = await scanSource(source)
  plan.files = before.files
  const stopped = plan.problems.length > 0
  if (dry) {
    const after = await hashTree(source)
    const unchanged = before.digest === after.digest
    const out = renderScan(plan, "vault migration — dry-run", [
      `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED)"}`,
      stopped
        ? `result: stopped on ${plural(plan.problems.length)} — nothing written`
        : "result: clean — dry-run only, nothing written",
    ])
    console.log(out.join("\n"))
    return stopped || !unchanged ? 1 : 0
  }
  if (destination === undefined) {
    console.error(USAGE)
    return 2
  }
  if (stopped) {
    const after = await hashTree(source)
    const unchanged = before.digest === after.digest
    const out = renderScan(plan, "vault migration — stopped before writing", [
      `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED)"}`,
      `result: stopped on ${plural(plan.problems.length)} — nothing written`,
    ])
    console.log(out.join("\n"))
    return 1
  }
  let refused: string | null = null
  try {
    await writeMigration(plan, destination)
  } catch (error) {
    if (error instanceof MigrationRefusal) refused = error.message
    else throw error
  }
  const after = await hashTree(source)
  const unchanged = before.digest === after.digest
  if (refused !== null) {
    console.log(
      [
        "vault migration — refused",
        refused,
        `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED)"}`,
      ].join("\n"),
    )
    return 1
  }
  const written = plan.pockets.reduce((count, pocket) => count + pocket.topics.length, 0)
  const out = renderScan(plan, "vault migration — written", [
    `result: written — ${plan.pockets.length} pockets, ${written} topic files${plan.dreams !== null ? ", _dreams.md copied" : ""}`,
    `destination: ${resolve(destination)}`,
    `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED — the migration must not touch the source)"}`,
    `verify: node migrate.ts --verify ${resolve(source)} ${resolve(destination)}`,
  ])
  console.log(out.join("\n"))
  return unchanged ? 0 : 1
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invoked) {
  process.exitCode = await main().catch((error: unknown) => {
    console.error(`migrate: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  })
}
