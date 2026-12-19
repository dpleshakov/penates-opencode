/**
 * The format 0 → 1 migration as a mechanism: a v1 vault — the skill-and-script
 * layout with an `INDEX.md` and `memory`/`todo`/`docs` subdirectories per
 * pocket, a registry at the root — is scanned into a plan, built beside the
 * vault into `<root>.new`, verified against the plan, and swapped in under
 * a backup.
 *
 * The source is only ever read; every run hashes it before and after to
 * prove that. The build writes a fresh directory and marks it with the
 * current format, so the tools read migrated files back without special
 * cases. The swap renames the old root to `<root>.prev-<day>` and moves the
 * build into its place; a failed second rename is reversed. `Vault.migrate`
 * runs the whole pass under the root's lock — state, build, verify and swap
 * together — and this module takes no locks of its own: the caller brings
 * them.
 *
 * Refusals and read errors return as `refused` outcomes, never as throws —
 * the one exception is a swap that stopped mid-way and could not roll back:
 * `MigrationInterrupted`, because a refused outcome would promise "nothing was
 * written", and that state is exactly the promise broken.
 */

import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"

import { type TopicInfo } from "./document.ts"
import { DREAMS_FILE } from "./dream.ts"
import { FORMAT_FILE, VAULT_FORMAT, formatMessage, readFormatState, writeFormatMarker, type FormatRead, type FormatState } from "./format.ts"
import { createHeader, getHeader, parseDocument, serializeDocument } from "./frontmatter.ts"
import { isFile, isMissing, readText } from "./fs.ts"
import { detectWsl, folderRoot, gitRoot, normalizeRemote } from "./git.ts"
import { listPocketsAt, readTopicsAt } from "./listing.ts"
import { POCKET_META_FILE, SHARED_POCKET, isSharedPocket, parsePocketMeta, serializePocketMeta, type PocketMeta, type RootWeight } from "./pocket.ts"
import { KINDS, dateProblem, formatDate, isDate, isKind, nameProblem, type Kind } from "./text.ts"

const GLOBAL_SOURCE = "_global"
/** The only subdirectories a v1 pocket has; their names are the kinds. */
const KIND_DIRS = ["memory", "todo", "docs"] as const
/** Marks a directory as this module's half-built tree, from its first file
 * to the format marker: a run removes only builds carrying it, never a foreign
 * directory that happens to sit at `<root>.new`. */
const BUILD_MARKER = "_migrate-build.json"

/** A refusal with a message for the operator: nothing was written. */
export class MigrationRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MigrationRefusal"
  }
}

/** The swap stopped between its renames and the rollback could not put the old
 * layout back: the old tree sits in the backup while the vault path holds
 * nothing. Thrown, not returned — a `refused` outcome would say "nothing
 * was written", and this state breaks that promise. */
export class MigrationInterrupted extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MigrationInterrupted"
  }
}

/** An error's text, whatever the throw was. The one fold in the core:
 * everything that turns a caught error into a line uses it. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
  /** From a project pocket's `vault.json`, in the core's comparable form;
   * the shared pocket's remote is not carried. */
  remote?: string
  /** Seeds from the registry's live registrations, keyed by canonical root;
   * the shared pocket takes none. */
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
  /** The root carries a format marker — an older one names the v1 layout. */
  marker: boolean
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
    marker: false,
    droppedRegistrations: [],
    problems: [],
    files: 0,
  }
  for (const entry of await readdir(plan.root, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await scanPocket(plan, join(plan.root, entry.name), entry.name)
      continue
    }
    if (entry.isFile() && entry.name === DREAMS_FILE) {
      plan.dreams = join(plan.root, entry.name)
      continue
    }
    if (entry.isFile() && entry.name === "_paths.json") {
      plan.registry = true
      continue
    }
    if (entry.isFile() && entry.name === FORMAT_FILE) {
      // The layout marker: data for the format gate, not for any pocket.
      plan.marker = true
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
  const name = source === GLOBAL_SOURCE ? SHARED_POCKET : source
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
        plan.problems.push({
          where,
          what:
            entry.name === "members"
              ? "a members directory — the second working copy's layout (members/<copy>), which the migration does not carry"
              : "unknown subdirectory in the pocket",
        })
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
      // The shared pocket takes no record, so its v1 remote is not carried:
      // the file is dropped with the layout, and its content is not policed.
      if (!isSharedPocket(name)) await readRemote(plan, pocket, join(path, entry.name))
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
      plan.problems.push({
        where,
        what:
          entry.isDirectory() && entry.name === "areas"
            ? "an areas directory — the monorepo layout (docs/areas/<name>), which the migration does not carry"
            : entry.isDirectory()
              ? "a subdirectory among the topics"
              : "not a topic file",
      })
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

/** Roots are seeded from the registry's live registrations only — one day,
 * one count, per canonical root, what a first write from there would do;
 * registrations onto the shared pocket are dropped, it takes no seeds. */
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
    if (isSharedPocket(pocket.name)) {
      plan.droppedRegistrations.push({ path, key, why: "the shared pocket takes no seeds" })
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
 * Builds the plan into a fresh directory and marks it with the current
 * format. The source is never touched; `_dreams.md` is copied as is;
 * `INDEX.md`, `vault.json` and `_paths.json` are left behind. Refuses when
 * the scan still carries problems or the destination overlaps the source.
 */
export async function buildMigration(plan: Plan, destination: string): Promise<void> {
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
    // The build marker goes down first: from this moment the tree is a build
    // this module owns and may clear, whatever fails below.
    await writeFile(join(dest, BUILD_MARKER), `${JSON.stringify({ "migration-build": plan.day })}\n`, "utf8")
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
    if (plan.dreams !== null) await copyFile(plan.dreams, join(dest, DREAMS_FILE))
    // The format marker goes down last: a tree the build leaves behind reads as
    // current, whatever later failed above it.
    await writeFormatMarker(dest)
    await rm(join(dest, BUILD_MARKER))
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
  /** Topic bodies that match the plan byte for byte, as the core reads them. */
  bodies: number
  mismatches: string[]
}

/**
 * Checks the built vault against the plan, stronger than a human eye: every
 * old INDEX line reproduced as a view, every body byte for byte as the core
 * reads it, the dream log byte for byte, each pocket's metadata equal to the
 * plan, and the file set exactly what the plan names — the marker included,
 * nothing besides.
 */
export async function verifyPlan(plan: Plan, destination: string): Promise<VerifyResult> {
  const pockets = await listPocketsAt(destination)
  const views = new Map<string, TopicInfo[]>()
  for (const pocket of pockets) views.set(pocket, await readTopicsAt(destination, pocket))
  const result: VerifyResult = { sourceProblems: plan.problems, oldLines: 0, reproduced: 0, newTopics: 0, accounted: 0, bodies: 0, mismatches: [] }
  const expected = new Set<string>([FORMAT_FILE])
  const lineTopics = new Set<string>()
  for (const pocket of plan.pockets) {
    const view = views.get(pocket.name)
    for (const topic of pocket.topics) expected.add(`${pocket.name}/${topic.topic}.md`)
    for (const line of pocket.entryLines) {
      result.oldLines++
      lineTopics.add(`${pocket.name}/${line.topic}`)
      if (view === undefined) {
        result.mismatches.push(`${pocket.source}: the built vault has no pocket "${pocket.name}"`)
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
        result.mismatches.push(
          `${pocket.name}/${line.topic}: summary ${JSON.stringify(topic.summary)} does not carry the INDEX line ${JSON.stringify(want ?? "")}`,
        )
        reproduced = false
      }
      if (reproduced) result.reproduced++
    }
    if (pocket.remote !== undefined || Object.keys(pocket.seeds).length > 0) {
      expected.add(`${pocket.name}/${POCKET_META_FILE}`)
      const built = parsePocketMeta(await readText(join(destination, pocket.name, POCKET_META_FILE)))
      const wanted: PocketMeta = { roots: pocket.seeds }
      if (pocket.remote !== undefined) wanted.remote = pocket.remote
      if (built === null) {
        result.mismatches.push(`${pocket.name}/${POCKET_META_FILE}: the metadata the plan carries does not read back`)
      } else if (!metaEqual(built, wanted)) {
        result.mismatches.push(`${pocket.name}/${POCKET_META_FILE}: does not match the plan`)
      }
    } else if (await isFile(join(destination, pocket.name, POCKET_META_FILE))) {
      result.mismatches.push(`${pocket.name}/${POCKET_META_FILE}: the build carries it, the plan does not name it`)
    }
  }
  for (const [pocket, list] of views) {
    if (!plan.pockets.some((candidate) => candidate.name === pocket)) {
      result.mismatches.push(`${pocket}: a pocket the old vault does not have`)
    }
    for (const topic of list) {
      result.newTopics++
      if (lineTopics.has(`${pocket}/${topic.topic}`)) result.accounted++
      else result.mismatches.push(`${pocket}/${topic.topic}: a new topic no old INDEX line accounts for`)
    }
  }
  if (plan.dreams !== null) {
    expected.add(DREAMS_FILE)
    const wanted = await readFile(plan.dreams, "utf8")
    const built = await readText(join(destination, DREAMS_FILE))
    if (built === null) result.mismatches.push(`${DREAMS_FILE}: the dream log the plan carries is missing`)
    else if (built !== wanted) result.mismatches.push(`${DREAMS_FILE}: does not match the source byte for byte`)
  } else if (await isFile(join(destination, DREAMS_FILE))) {
    result.mismatches.push(`${DREAMS_FILE}: the build carries it, the plan does not name it`)
  }
  // Bodies byte for byte, through the views the listing already parsed —
  // a planned topic absent from the build is named by the file-set check.
  // The header fields the build carried over are checked against the plan
  // as well: a rewritten `expires` must not pass as a matching body.
  for (const pocket of plan.pockets) {
    const view = views.get(pocket.name) ?? []
    for (const topic of pocket.topics) {
      const built = view.find((candidate) => candidate.topic === topic.topic)
      if (built === undefined) continue
      if (built.doc.headerProblem !== null) {
        result.mismatches.push(`${pocket.name}/${topic.topic}: a header the core cannot read: ${built.doc.headerProblem}`)
        continue
      }
      const fields: Array<[string, string | undefined, string | undefined]> = [
        ["scope", built.doc.header ? getHeader(built.doc.header, "scope") : undefined, pocket.name],
        ["topic", built.doc.header ? getHeader(built.doc.header, "topic") : undefined, topic.topic],
        ["kind", built.kind, topic.subdir],
        ["expires", built.expires, topic.expires],
        ["source", built.source, topic.source],
      ]
      for (const [key, carried, planned] of fields) {
        if (carried !== planned) {
          result.mismatches.push(
            `${pocket.name}/${topic.topic}: header ${key} ${JSON.stringify(carried ?? null)} does not match the plan (${JSON.stringify(planned ?? null)})`,
          )
        }
      }
      if (built.doc.body !== topic.body) {
        result.mismatches.push(`${pocket.name}/${topic.topic}: the body does not match the plan byte for byte`)
        continue
      }
      result.bodies++
    }
  }
  // The whole tree: exactly the files the plan names, the marker included.
  const built = new Set<string>()
  await collectFiles(destination, built)
  for (const file of built) if (!expected.has(file)) result.mismatches.push(`${file}: in the build, not named by the plan`)
  for (const file of expected) if (!built.has(file)) result.mismatches.push(`${file}: expected by the plan, absent in the build`)
  return result
}

/** Pocket metadata carries one optional key and a map of weights. A seed's
 * `last` is the day the migration ran — a verify that re-scans the source
 * on a later day derives a different one, so the check holds the keys and
 * the counts and lets the day be any date. */
function metaEqual(built: PocketMeta, wanted: PocketMeta): boolean {
  if ((built.remote ?? null) !== (wanted.remote ?? null)) return false
  const builtRoots = Object.entries(built.roots)
  if (builtRoots.length !== Object.keys(wanted.roots).length) return false
  return builtRoots.every(([root, weight]) => {
    const other = wanted.roots[root]
    return other !== undefined && weight.count === other.count && isDate(weight.last)
  })
}

/** Compares the old vault against the new one: the old vault is scanned, the
 * built tree is checked against the plan. The source hash around the call is
 * the caller's job. */
export async function verifyMigration(source: string, destination: string): Promise<VerifyResult> {
  return verifyPlan(await scanSource(source), destination)
}

/** The source's whole tree as one digest: any change to any file shows. */
export async function hashTree(root: string): Promise<{ digest: string; files: number }> {
  const hash = createHash("sha256")
  let files = 0
  await walkTree(root, async (path, at) => {
    files++
    hash.update(`${path}\0`)
    hash.update(await readFile(at))
  })
  return { digest: hash.digest("hex"), files }
}

/** Every file of a tree, once, in a stable shape: the relative path and the
 * full one. */
async function walkTree(root: string, visit: (path: string, at: string) => Promise<void>): Promise<void> {
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), path)
        continue
      }
      if (entry.isFile()) await visit(path, join(dir, entry.name))
    }
  }
  await walk(resolve(root), "")
}

async function collectFiles(root: string, into: Set<string>): Promise<void> {
  await walkTree(root, async (path) => {
    into.add(path)
  })
}

/**
 * Moves the built tree into place: the old root moves aside as the backup,
 * the build takes its path. A failed second rename is reversed — the vault
 * keeps its old path and its old content whatever happens; a rollback that
 * also fails is `MigrationInterrupted`, the one state neither this module
 * nor any code can repair. Between the two renames the vault path briefly holds
 * nothing; lockless readers can see that gap. Pure: the renames are
 * injected, so a test can run it against a table.
 */
export async function swapMigration(
  root: string,
  backup: string,
  rename: (from: string, to: string) => Promise<void>,
): Promise<void> {
  await rename(root, backup)
  try {
    await rename(`${root}.new`, root)
  } catch (error) {
    try {
      await rename(backup, root)
    } catch (rollback) {
      throw new MigrationInterrupted(
        `the swap failed (${errorText(error)}) and its rollback failed too (${errorText(rollback)}): ` +
          `the old layout sits at ${backup} while the vault path ${root} holds nothing — the swap was interrupted; ` +
          `rename the backup back to ${root} by hand, then remove the verified build still sitting at ${root}.new`,
      )
    }
    throw error
  }
}

/** The source's digest before and after the run: the proof it was only read. */
export interface SourceHash {
  before: string
  after: string
}

export type MigrateOutcome =
  /** The root's format is not a v1 layout, or a precondition is missing —
   * a foreign tree at the build path, a backup left by an earlier run. */
  | { kind: "refused"; root: string; message: string; state?: FormatState }
  /** The scan found problems: the report is the whole effect. */
  | { kind: "stopped"; plan: Plan; hash: SourceHash }
  /** A clean scan on a dry run: the report is the whole effect — and a
   * half-built tree it found is named, not removed. */
  | { kind: "dry"; plan: Plan; hash: SourceHash; note?: string }
  /** The build failed its verify, or the source changed under the run:
   * the build is removed, the vault keeps its old layout. */
  | { kind: "aborted"; plan: Plan; hash: SourceHash; reason: string }
  /** The build is in place; the old layout sits beside it as the backup. */
  | { kind: "migrated"; plan: Plan; hash: SourceHash; backup: string; verify: VerifyResult }

/** Why the run refuses a root: a word for every state that is not a v1
 * layout. `older` is not among them — a marker naming format 0 declares the
 * very layout this run migrates, and the scan decides what the root holds. */
function migrateRefusal(read: FormatRead): string {
  switch (read.state) {
    case "interrupted":
      return formatMessage(read)
    case "fresh":
      return `the vault root is fresh — empty or absent; nothing to migrate, the first write marks it as format ${VAULT_FORMAT}`
    case "current":
      return `the vault already carries format ${VAULT_FORMAT} — nothing to migrate`
    case "newer":
      return `the vault carries a format newer than this tool's format ${VAULT_FORMAT} — update the plugin item instead; migration does not run`
    default:
      return "the vault root holds files, carries no readable format marker, and shows no v1 layout either — the user decides what this root is; migration does not run"
  }
}

/**
 * One migration pass over the root: read the state, hash the source, scan
 * it, and — unless the run is dry or the scan stopped — clear a build a
 * crashed run left behind, build beside the vault, verify the build, hash
 * the source again, and swap. A verify failure or a changed hash discards
 * the build and leaves the vault untouched; a foreign tree at the build
 * path, a backup left by an earlier run today, and every read error the
 * pass hits refuse as outcomes. The one throw that escapes is an
 * interrupted swap the rollback could not repair — `MigrationInterrupted`,
 * which the caller renders as text. A dry run removes nothing: it names
 * what it found. The caller holds the root's lock for the whole pass; the
 * state here is read under it.
 *
 * `hash` and `verify` are seams a test drives: a table can force the
 * discard path that production never reaches honestly. Production callers
 * pass nothing and get the real reads.
 */
export async function runMigration(
  root: string,
  options: {
    dry?: boolean
    day?: string
    hash?: (root: string) => Promise<{ digest: string; files: number }>
    verify?: (plan: Plan, destination: string) => Promise<VerifyResult>
  } = {},
): Promise<MigrateOutcome> {
  const hashTreeOf = options.hash ?? hashTree
  const verifyPlanOf = options.verify ?? verifyPlan
  const state = await readFormatState(root)
  if (state.state !== "legacy" && state.state !== "older") {
    return { kind: "refused", root: resolve(root), state: state.state, message: migrateRefusal(state) }
  }
  const at = resolve(root)
  // A symlink at the vault path would be renamed as the link itself: the
  // swap would quietly move the vault out of the directory it points at.
  // Refuse before anything runs, naming the real directory.
  const linked = await lstat(root).then(
    (info) => info.isSymbolicLink(),
    () => false,
  )
  if (linked) {
    const real = await realpath(root).catch(() => "its target")
    return {
      kind: "refused",
      root: at,
      state: state.state,
      message: `${root} is a symlink to ${real}; the swap renames the link, and the vault would move out of ${real} — migrate ${real} itself`,
    }
  }
  const build = `${at}.new`
  // From the first hash to the swap every throw — a file squatting on the
  // build path, a directory the mount refuses to walk — comes back as a
  // refused outcome with the path and the reason, the way the tool's
  // description promises; the build, once taken, is cleaned up first.
  let built = false
  try {
    const before = await hashTreeOf(root)
    const plan = await scanSource(root, options.day)
    plan.files = before.files
    const after = () => hashTreeOf(root).then(({ digest }) => ({ before: before.digest, after: digest }))
    if (plan.problems.length > 0) return { kind: "stopped", plan, hash: await after() }
    // The build path is inspected before the dry exit: on a clean scan a
    // foreign tree refuses both dry and real runs, a half-built one is named
    // on dry and removed on a real run. A stopped run never reaches here.
    const stuck = await inspectStuck(build)
    if (stuck === "foreign") {
      return {
        kind: "refused",
        root: at,
        message: `${build} exists and carries no migration build marker; the run removes only its own half-built trees — remove it by hand if it is yours`,
      }
    }
    if (options.dry) {
      return {
        kind: "dry",
        plan,
        hash: await after(),
        note: stuck === "own" ? `a half-built tree sits at ${build}; a real run removes it` : undefined,
      }
    }
    if (stuck === "own") await rm(build, { recursive: true, force: true })
    const backup = `${at}.prev-${plan.day}`
    const occupied = await stat(backup).then(
      () => true,
      () => false,
    )
    if (occupied) {
      return {
        kind: "refused",
        root: at,
        message: `${backup} is still there — an earlier run today left its backup; delete or move it by hand, then run again`,
      }
    }
    await buildMigration(plan, build)
    built = true
    const verified = await verifyPlanOf(plan, build)
    const hash = await after()
    const reason =
      before.digest !== hash.after
        ? "the source changed while the migration ran; the build is discarded"
        : verified.mismatches.length > 0
          ? `the built vault failed its verify (${plural(verified.mismatches.length)}); the build is discarded`
          : null
    if (reason !== null) {
      await rm(build, { recursive: true, force: true })
      return { kind: "aborted", plan, hash, reason }
    }
    await swapMigration(at, backup, rename)
    return { kind: "migrated", plan, hash, backup, verify: verified }
  } catch (error) {
    // An interrupted vault is thrown past the catch: the refused rendering would
    // promise "nothing was written", and this state breaks that promise.
    if (error instanceof MigrationInterrupted) throw error
    if (built) await rm(build, { recursive: true, force: true }).catch(() => {})
    return { kind: "refused", root: at, state: state.state, message: `${at}: ${errorText(error)}` }
  }
}

/** What sits at the build path: nothing, a tree this module's build marked
 * — an empty directory included, the build makes it before it marks it —
 * or a foreign directory the run must not touch. */
async function inspectStuck(build: string): Promise<"own" | "foreign" | null> {
  const entries = await readdir(build).catch((error: unknown) => {
    if (isMissing(error)) return null
    throw error
  })
  if (entries === null) return null
  if (entries.length === 0) return "own"
  return (await isFile(join(build, BUILD_MARKER))) ? "own" : "foreign"
}

/** The report for an outcome: what happened, what exists now, what to do
 * next. The CLI prints the lines; the tool returns them to the agent. */
export function renderMigration(outcome: MigrateOutcome): string[] {
  switch (outcome.kind) {
    case "refused":
      return ["vault migration — refused", `vault: ${outcome.root}`, outcome.message]
    case "stopped":
      return renderScan(outcome.plan, "vault migration — stopped", [
        hashLine(outcome.hash),
        `result: stopped on ${plural(outcome.plan.problems.length)} — nothing written`,
      ])
    case "dry":
      return renderScan(outcome.plan, "vault migration — dry-run", [
        hashLine(outcome.hash),
        ...(outcome.note !== undefined ? [outcome.note] : []),
        "result: clean — dry-run only, nothing written",
      ])
    case "aborted":
      return renderScan(outcome.plan, "vault migration — aborted", [
        outcome.reason,
        hashLine(outcome.hash),
        "result: the vault is untouched, the failed build is removed",
      ])
    case "migrated": {
      const written = outcome.plan.pockets.reduce((count, pocket) => count + pocket.topics.length, 0)
      const verify = outcome.verify
      return renderScan(outcome.plan, "vault migration — migrated", [
        `result: migrated — ${outcome.plan.pockets.length} pockets, ${written} topic files${outcome.plan.dreams !== null ? `, ${DREAMS_FILE} carried` : ""}`,
        `backup: ${outcome.backup} — the old layout, delete it by hand when satisfied`,
        `verify: ${verify.reproduced} of ${verify.oldLines} INDEX lines reproduced, ${verify.bodies} bodies byte for byte, ${plural(verify.mismatches.length)}`,
        hashLine(outcome.hash),
      ])
    }
  }
}

function hashLine(hash: SourceHash): string {
  return `source hash: ${hash.before} → ${hash.after}${hash.before === hash.after ? " (unchanged)" : " (CHANGED)"}`
}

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
  const rootNotes = [
    plan.dreams !== null ? `${DREAMS_FILE} copied as is` : `no ${DREAMS_FILE}`,
    plan.registry ? "_paths.json dropped" : "no _paths.json",
    plan.marker ? `a format marker is present (${FORMAT_FILE})` : `no format marker (${FORMAT_FILE})`,
  ]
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
