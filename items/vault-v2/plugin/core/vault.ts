/**
 * The vault: the agent's own memory, one directory per pocket, one file per
 * topic. This is the whole mechanics — pockets, headers, entries, views,
 * search, the pocket hint — and imports nothing from the plugin SDK; the
 * adapter in the plugin's entry file does.
 */

import { readdir } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

import { analyzeTopic, appendEntry, toEntry, type Entry, type TopicInfo } from "./document.ts"
import { ensureDirectory, exclusive, isDirectory, isMissing, readText, withLock, writeFileAtomic, type LockOptions } from "./fs.ts"
import {
  createHeader,
  getHeader,
  parseDocument,
  serializeDocument,
  setHeader,
  type Document,
} from "./frontmatter.ts"
import { detectWsl, folderRoot, gitRemote, gitRoot } from "./git.ts"
import {
  POCKET_META_FILE,
  hintForRoot,
  parsePocketMeta,
  recordRoot,
  serializePocketMeta,
  type PocketHint,
  type PocketMeta,
} from "./pocket.ts"
import { SEARCH_LIMIT, searchTopics, type SearchOptions, type SearchResults } from "./search.ts"
import {
  KINDS,
  STATUSES,
  closestNames,
  dateProblem,
  formatDate,
  inspectText,
  isKind,
  isStatus,
  nameProblem,
  type Finding,
  type Kind,
  type Status,
} from "./text.ts"
import {
  POCKET_VIEW_LINES,
  RECENT_ENTRIES,
  START_VIEW_LINES,
  fullViewNote,
  limitLines,
  renderPocketView,
  renderStartView,
  type ViewOptions,
} from "./view.ts"

export type VaultErrorCode =
  | "invalid-name"
  | "invalid-kind"
  | "invalid-status"
  | "invalid-expires"
  | "invalid-date"
  | "invalid-input"
  | "empty-text"
  | "unknown-pocket"
  | "kind-mismatch"
  | "child-session"
  | "malformed-header"
  | "malformed-metadata"

/** A refusal the agent can act on: the message says what to change. */
export class VaultError extends Error {
  readonly code: VaultErrorCode

  constructor(code: VaultErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "VaultError"
    this.code = code
  }
}

export interface VaultOptions {
  /** The vault root directory. */
  root: string
  /** The clock; local dates derive from it. */
  now?: () => Date
  /** Overrides the WSL detection used to canonicalize paths. */
  wsl?: boolean
  /** The lock's patience; defaults fit a real machine, tests shrink them. */
  lock?: LockOptions
}

/** Where the vault lives: `$VAULT_DIR`, else under the opencode config. */
export function defaultVaultRoot(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  const configured = env.VAULT_DIR?.trim()
  if (!configured) return join(home, ".config", "opencode", "vault")
  return resolve(configured === "~" || configured.startsWith("~/") ? home + configured.slice(1) : configured)
}

export interface WriteInput {
  pocket: string
  topic: string
  kind: Kind
  /** The entry: what happened, in the agent's words. */
  text: string
  /** What the file knows, in a line. Replaces the topic's summary; null clears it. */
  summary?: string | null
  /** `YYYY-MM-DD`, the day a todo dies unless renewed. Null clears it. */
  expires?: string | null
  status?: Status | null
  /** Lets the pocket be created — only after every check has passed. */
  create?: boolean
  /** The writing session's directory; its root — the git checkout, or the
   * folder itself outside git — feeds the pocket hint and the root record. */
  directory?: string
  /** The writing session's ID, kept as the topic's source. */
  source?: string
}

export type WriteWarningKind = Finding["kind"] | "metadata"

export interface WriteWarning {
  kind: WriteWarningKind
  message: string
}

export interface WriteResult {
  pocket: string
  topic: string
  path: string
  /** The topic file was created by this write. */
  created: boolean
  /** The pocket was created by this write. */
  pocketCreated: boolean
  /** The date the entry carries. */
  date: string
  warnings: WriteWarning[]
}

export interface StartViewOptions extends ViewOptions {
  /** The session's directory, for the pocket hint line. */
  directory?: string
}

function show(value: unknown): string {
  return JSON.stringify(value) ?? String(value)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** `undefined` keeps a file's value, `null` clears it, a string sets it. */
function optional(value: unknown, field: string): string | null | undefined {
  if (value === undefined || value === null) return value
  if (typeof value !== "string") throw new VaultError("invalid-input", `${field} must be a string or null; got ${show(value)}`)
  return value.trim() || null
}

export class Vault {
  readonly root: string
  private readonly clock: () => Date
  private readonly wsl: boolean
  private readonly lock: LockOptions

  constructor(options: VaultOptions) {
    this.root = resolve(options.root)
    this.clock = options.now ?? (() => new Date())
    this.wsl = options.wsl ?? detectWsl()
    this.lock = options.lock ?? {}
  }

  /** Every pocket at the root, by name. */
  async listPockets(): Promise<string[]> {
    let entries
    try {
      entries = await readdir(this.root, { withFileTypes: true })
    } catch (error) {
      if (isMissing(error)) return []
      throw error
    }
    return entries
      .filter((entry) => entry.isDirectory() && nameProblem(entry.name) === null)
      .map((entry) => entry.name)
      .sort()
  }

  /** The pocket a directory most likely belongs to, by the roots the pocket
   * was written from — the git checkout, or the folder itself outside git;
   * null when nothing was written from there yet. */
  async hint(directory: string): Promise<PocketHint | null> {
    const root = await this.sessionRoot(directory)
    const pockets = await this.listPockets()
    const metas = new Map<string, PocketMeta | null>()
    for (const pocket of pockets) {
      metas.set(pocket, parsePocketMeta(await readText(join(this.pocketDir(pocket), POCKET_META_FILE))))
    }
    return hintForRoot(pockets, metas, root)
  }

  /** The start view: the pockets, an optional hint, and the `global` pocket
   * as one line per topic — a contents list; the entries stay in the full
   * view, `vault.read("global")`. */
  async startView(options: StartViewOptions = {}): Promise<string> {
    const pockets = await this.listPockets()
    const hint = options.directory ? await this.hint(options.directory) : null
    const global = pockets.includes("global") ? await this.readTopics("global") : []
    const globalView = renderPocketView("global", this.pocketDir("global"), global, this.today(), options.recent ?? 0)
    const text = renderStartView(this.root, pockets, hint, globalView)
    return limitLines(text, options.maxLines ?? START_VIEW_LINES, (hidden) => fullViewNote("global", hidden))
  }

  /** The view of one pocket: every topic with its summary and recent entries. */
  async pocketView(pocket: string, options: ViewOptions = {}): Promise<string> {
    await this.requirePocket(pocket)
    const text = this.renderPocket(pocket, await this.readTopics(pocket), options)
    return limitLines(text, options.maxLines ?? POCKET_VIEW_LINES, (hidden) => fullViewNote(pocket, hidden))
  }

  /** Every topic of one pocket, by name. */
  async listTopics(pocket: string): Promise<TopicInfo[]> {
    await this.requirePocket(pocket)
    return this.readTopics(pocket)
  }

  /** Text search over every pocket; hits carry their pocket and topic. */
  async search(query: string, options: SearchOptions = {}): Promise<SearchResults> {
    const topics: TopicInfo[] = []
    for (const pocket of await this.listPockets()) topics.push(...(await this.readTopics(pocket)))
    return searchTopics(topics, query, options.limit ?? SEARCH_LIMIT)
  }

  /**
   * Dates the entry, appends it to the topic file and refreshes the header.
   * Everything that can refuse is checked first, so a refusal leaves no
   * pocket and no file behind. Warnings do not refuse: the entry is written
   * and the warning names what to look at.
   */
  async write(input: WriteInput): Promise<WriteResult> {
    const today = this.today()
    this.checkName(input.pocket, "pocket")
    this.checkName(input.topic, "topic")
    if (!isKind(input.kind)) {
      throw new VaultError("invalid-kind", `kind must be one of ${KINDS.join(", ")}; got ${show(input.kind)}.`)
    }
    const status = optional(input.status, "status")
    if (status !== undefined && status !== null && !isStatus(status)) {
      throw new VaultError("invalid-status", `status must be ${STATUSES.join(", ")} or null to clear it; got ${show(input.status)}.`)
    }
    const expires = optional(input.expires, "expires")
    if (expires !== undefined && expires !== null) {
      const problem = expires < today ? "that day is already past" : dateProblem(expires)
      if (problem) throw new VaultError("invalid-expires", `expires ${show(expires)} is refused: ${problem}.`)
    }
    const summary = optional(input.summary, "summary")
    const source = input.source?.trim() || undefined
    if (typeof input.text !== "string") throw new VaultError("empty-text", "text is missing")
    const entry = toEntry(input.text, today)
    if (entry === null) throw new VaultError("empty-text", "text is empty: an entry needs words besides its date")
    if (entry.date > today) {
      throw new VaultError(
        "invalid-date",
        `a dated entry cannot lie in the future: ${show(entry.date)} is after today (${today}).`,
      )
    }
    const warnings = this.inspect(entry, summary)
    const needsExpiry = input.kind === "todo" && expires == null

    const pocketDir = this.pocketDir(input.pocket)
    const path = this.topicPath(input.pocket, input.topic)
    const pocketCreated = await exclusive(pocketDir, async () => {
      if (await isDirectory(pocketDir)) return false
      if (input.create !== true) throw await this.unknownPocket(input.pocket)
      if (needsExpiry) throw new VaultError("invalid-expires", "a todo needs expires: the day it dies unless renewed")
      await ensureDirectory(pocketDir)
      return true
    })

    const created = await exclusive(path, () =>
      withLock(
        path,
        async () => {
          const existing = await readText(path)
          const doc =
            existing === null
              ? this.freshDocument(input, today, status, expires, summary, source, path)
              : this.mergedDocument(existing, input, today, status, expires, summary, source, path)
          doc.body = appendEntry(doc.body, entry)
          await writeFileAtomic(path, serializeDocument(doc))
          return existing === null
        },
        this.lock,
      ),
    )

    if (input.directory !== undefined) {
      try {
        const root = await this.sessionRoot(input.directory)
        const remote = await gitRemote(input.directory, { home: homedir(), wsl: this.wsl })
        await this.recordRoot(pocketDir, root, today, remote)
      } catch (error) {
        warnings.push({ kind: "metadata", message: `the pocket's root record was not updated: ${message(error)}` })
      }
    }
    return { pocket: input.pocket, topic: input.topic, path, created, pocketCreated, date: entry.date, warnings }
  }

  private today(): string {
    return formatDate(this.clock())
  }

  /** The root a directory is weighed by: its git checkout, or the folder
   * itself when git holds nothing there. Never null. */
  private async sessionRoot(directory: string): Promise<string> {
    const options = { home: homedir(), wsl: this.wsl }
    return (await gitRoot(directory, options)) ?? (await folderRoot(directory, options))
  }

  private pocketDir(pocket: string): string {
    return join(this.root, pocket)
  }

  private topicPath(pocket: string, topic: string): string {
    return join(this.pocketDir(pocket), `${topic}.md`)
  }

  private renderPocket(pocket: string, topics: readonly TopicInfo[], options: ViewOptions): string {
    return renderPocketView(pocket, this.pocketDir(pocket), topics, this.today(), options.recent ?? RECENT_ENTRIES)
  }

  private checkName(value: unknown, what: "pocket" | "topic"): asserts value is string {
    if (typeof value !== "string") throw new VaultError("invalid-name", `the ${what} name is missing`)
    const problem = nameProblem(value)
    if (problem !== null) throw new VaultError("invalid-name", `${what} name "${value}" is refused: ${problem}`)
  }

  private async requirePocket(pocket: string): Promise<void> {
    this.checkName(pocket, "pocket")
    if (!(await isDirectory(this.pocketDir(pocket)))) throw await this.unknownPocket(pocket)
  }

  private async unknownPocket(pocket: string): Promise<VaultError> {
    const pockets = await this.listPockets()
    const existing = pockets.length > 0 ? `Existing pockets: ${pockets.join(", ")}.` : "The vault has no pockets yet."
    const closest = closestNames(pocket, pockets)
    const nearest = closest.length > 0 ? ` Closest: ${closest.join(", ")}.` : ""
    return new VaultError("unknown-pocket", `Unknown pocket "${pocket}". ${existing}${nearest} Pass create: true on write to make it.`)
  }

  private async readTopics(pocket: string): Promise<TopicInfo[]> {
    const entries = await readdir(this.pocketDir(pocket), { withFileTypes: true })
    // Every markdown file is a topic, whatever a hand named it: a file the
    // tool would refuse to create is still visible in the views and the
    // search; only writing to it is refused.
    const names = entries
      .filter((entry) => entry.isFile() && entry.name.length > 3 && entry.name.endsWith(".md"))
      .map((entry) => entry.name.slice(0, -3))
      .sort()
    const topics = await Promise.all(
      names.map(async (name) => {
        const path = this.topicPath(pocket, name)
        const text = await readText(path)
        return text === null ? null : analyzeTopic(pocket, name, path, text)
      }),
    )
    return topics.filter((topic): topic is TopicInfo => topic !== null)
  }

  private inspect(entry: Entry, summary: string | null | undefined): WriteWarning[] {
    const findings = [...inspectText("text", entry.lines.join("\n"))]
    if (summary) findings.push(...inspectText("summary", summary))
    // One warning per kind and field; the rules that fired are listed in it.
    const details = new Map<string, string[]>()
    for (const finding of findings) {
      const key = `${finding.kind}:${finding.field}`
      details.set(key, [...(details.get(key) ?? []), finding.detail])
    }
    return [...details].map(([key, rules]) => {
      const [kind, field] = key.split(":")
      return kind === "secret"
        ? {
            kind: "secret",
            message: `the ${field} looks like it holds a secret (${rules.join(", ")}); if it does, remove it now — secrets never belong in the vault`,
          }
        : {
            kind: "status-word",
            message: `the ${field} carries status words (${rules.join(", ")}); a dated event does not need them — consider rewriting`,
          }
    })
  }

  private freshDocument(
    input: WriteInput,
    today: string,
    status: string | null | undefined,
    expires: string | null | undefined,
    summary: string | null | undefined,
    source: string | undefined,
    path: string,
  ): Document {
    if (input.kind === "todo" && expires == null) {
      throw new VaultError("invalid-expires", `${path}: a todo needs expires: the day it dies unless renewed`)
    }
    return {
      header: createHeader({
        scope: input.pocket,
        topic: input.topic,
        kind: input.kind,
        status: status ?? undefined,
        expires: expires ?? undefined,
        summary: summary ?? undefined,
        created: today,
        updated: today,
        source,
      }),
      headerProblem: null,
      body: "\n",
    }
  }

  private mergedDocument(
    existing: string,
    input: WriteInput,
    today: string,
    status: string | null | undefined,
    expires: string | null | undefined,
    summary: string | null | undefined,
    source: string | undefined,
    path: string,
  ): Document {
    const doc = parseDocument(existing)
    if (doc.headerProblem !== null) {
      throw new VaultError("malformed-header", `${path} cannot be edited by the tool: ${doc.headerProblem}. Fix the header by hand.`)
    }
    const header = doc.header ?? createHeader({})
    const current = getHeader(header, "kind")
    if (current !== undefined && current !== input.kind) {
      throw new VaultError(
        "kind-mismatch",
        `Topic "${input.topic}" in pocket "${input.pocket}" is kind "${current}"; this entry claims "${input.kind}". ` +
          `Append with kind "${current}", or start a new topic for the ${input.kind}.`,
      )
    }
    if (getHeader(header, "scope") === undefined) setHeader(header, "scope", input.pocket)
    if (getHeader(header, "topic") === undefined) setHeader(header, "topic", input.topic)
    if (current === undefined) setHeader(header, "kind", input.kind)
    if (status !== undefined) setHeader(header, "status", status)
    if (expires !== undefined) setHeader(header, "expires", expires)
    if (summary !== undefined) setHeader(header, "summary", summary)
    if (source !== undefined && getHeader(header, "source") === undefined) setHeader(header, "source", source)
    setHeader(header, "updated", today)
    if (getHeader(header, "kind") === "todo" && getHeader(header, "expires") === undefined) {
      throw new VaultError("invalid-expires", `${path}: a todo needs expires; pass the day it dies unless renewed`)
    }
    doc.header = header
    return doc
  }

  private async recordRoot(pocketDir: string, root: string, today: string, remote: string | null): Promise<void> {
    const path = join(pocketDir, POCKET_META_FILE)
    await exclusive(path, () =>
      withLock(
        path,
        async () => {
          const existing = await readText(path)
          const meta = parsePocketMeta(existing)
          if (existing !== null && meta === null) {
            throw new VaultError("malformed-metadata", `${path} is not readable as pocket metadata`)
          }
          const base = meta ?? { roots: {} }
          const next = recordRoot(base, root, today, remote)
          if (next !== base) await writeFileAtomic(path, serializePocketMeta(next))
        },
        this.lock,
      ),
    )
  }
}
