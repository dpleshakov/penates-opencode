/**
 * The vault: the agent's own memory, one directory per pocket, one file per
 * topic. This is the whole mechanics — pockets, headers, entries, views,
 * search, the pocket hint, the dream log, the review, the format marker and
 * the migration — and imports nothing from the plugin SDK; the adapter does.
 */

import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"

import { appendEntry, toEntry, type Entry, type TopicInfo } from "./document.ts"
import { ensureDirectory, exclusive, isDirectory, readText, withLock, writeFileAtomic, type LockOptions } from "./fs.ts"
import {
  createHeader,
  getHeader,
  parseDocument,
  serializeDocument,
  setHeader,
  type Document,
} from "./frontmatter.ts"
import {
  DREAMS_FILE,
  DREAM_LOG_TEMPLATE,
  dreamSourceIds,
  lastDream,
  parseDreamLog,
  renderDreamBrief,
  selectDreamSessions,
  serializeDreamEntry,
  dreamEntryTime,
  type DreamLogEntry,
  type DreamTopicRef,
  type SessionRow,
} from "./dream.ts"
import {
  formatMessage,
  formatNotice,
  readFormatState,
  writeFormatMarker,
  type FormatRead,
  type FormatState,
} from "./format.ts"
import { detectWsl, folderRoot, gitRemote, gitRoot } from "./git.ts"
import { listPocketsAt, readTopicsAt } from "./listing.ts"
import { errorText, runMigration, type MigrateOutcome } from "./migrate.ts"
import {
  POCKET_META_FILE,
  SHARED_POCKET,
  hintForRoot,
  isSharedPocket,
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
import { reviewFindings, type ReviewFinding, type ReviewPocket } from "./review.ts"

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
  | "vault-format"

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
  /** `YYYY-MM-DD`, the date a todo is removed unless renewed. Null clears it. */
  expires?: string | null
  status?: Status | null
  /** Lets the pocket be created — only after every check has passed. */
  create?: boolean
  /** The writing session's directory; its root — the git checkout, or the
   * folder itself outside git — feeds the pocket hint and, for a project
   * pocket, the root record; the shared pocket takes neither. */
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
    return listPocketsAt(this.root)
  }

  /** The vault's format state, read raw — deciding on it is the caller's
   * job; nothing here refuses. */
  async format(): Promise<FormatState> {
    return (await readFormatState(this.root)).state
  }

  /** Reads the format and refuses every state but `fresh` and `current`: a
   * vault whose layout this plugin cannot write is locked to the tools until
   * the user moves it. Returns the read, so a caller on a fresh root knows
   * it owes the marker. */
  private async requireFormat(): Promise<FormatRead> {
    const read = await readFormatState(this.root)
    if (read.state !== "fresh" && read.state !== "current") {
      throw new VaultError("vault-format", formatMessage(read))
    }
    return read
  }

  /** The pocket a directory most likely belongs to, by the roots the pocket
   * was written from — the git checkout, or the folder itself outside git;
   * null when nothing was written from there yet. The shared pocket never
   * votes: it is every project's, and its record — a stale, hand-made one
   * may exist — is not even read. */
  async hint(directory: string): Promise<PocketHint | null> {
    const root = await this.sessionRoot(directory)
    const candidates = (await this.listPockets()).filter((pocket) => !isSharedPocket(pocket))
    const metas = new Map<string, PocketMeta | null>()
    for (const pocket of candidates) {
      metas.set(pocket, parsePocketMeta(await readText(join(this.pocketDir(pocket), POCKET_META_FILE))))
    }
    return hintForRoot(candidates, metas, root)
  }

  /** The start view: the pockets, an optional hint, and the shared pocket
   * as one line per topic — a contents list; the entries stay in the full
   * view, `vault.read({ pocket: "global" })`. On any state but `fresh` and `current`
   * the pockets give way to the format notice: a locked vault is announced,
   * not browsed. */
  async startView(options: StartViewOptions = {}): Promise<string> {
    const format = await readFormatState(this.root)
    if (format.state !== "fresh" && format.state !== "current") {
      return [`# Vault (${this.root})`, "", formatNotice(format)].join("\n")
    }
    const pockets = await this.listPockets()
    const hint = options.directory ? await this.hint(options.directory) : null
    const shared = pockets.includes(SHARED_POCKET) ? SHARED_POCKET : null
    const global = shared ? await this.readTopics(SHARED_POCKET) : []
    const globalView = renderPocketView(SHARED_POCKET, this.pocketDir(SHARED_POCKET), global, this.today(), options.recent ?? 0, true)
    const text = renderStartView(this.root, pockets, hint, globalView, shared)
    return limitLines(text, options.maxLines ?? START_VIEW_LINES, (hidden) => fullViewNote(SHARED_POCKET, hidden))
  }

  /** The view of one pocket: every topic with its summary and recent entries. */
  async pocketView(pocket: string, options: ViewOptions = {}): Promise<string> {
    await this.requireFormat()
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
    await this.requireFormat()
    const topics: TopicInfo[] = []
    for (const pocket of await this.listPockets()) topics.push(...(await this.readTopics(pocket)))
    return searchTopics(topics, query, options.limit ?? SEARCH_LIMIT)
  }

  /** The mechanical review: expired and undated todos, duplicate pockets,
   * a dead record on the shared pocket, files that disagree with their
   * representation, views over the limits. Reads only — nothing is written,
   * nothing is decided. */
  async review(): Promise<ReviewFinding[]> {
    await this.requireFormat()
    return reviewFindings({ root: this.root, pockets: await this.pocketBundles(), today: this.today() })
  }

  /** Every pocket read once: its topics, its metadata and whether a pocket
   * record exists, as the review and the dream brief both weigh them. The
   * record's presence rides alongside the parse: the dead-record mark is
   * the file's, and a hand-made record may parse to nothing. */
  private async pocketBundles(): Promise<ReviewPocket[]> {
    const bundles: ReviewPocket[] = []
    for (const pocket of await this.listPockets()) {
      const record = await readText(join(this.pocketDir(pocket), POCKET_META_FILE))
      bundles.push({
        pocket,
        directory: this.pocketDir(pocket),
        topics: await this.readTopics(pocket),
        meta: parsePocketMeta(record),
        hasRecord: record !== null,
      })
    }
    return bundles
  }

  /** Logs the dream: one line in `_dreams.md` at the vault root, tagged
   * with the dreaming session's id — the next brief subtracts it, so a
   * dream never lists itself or its predecessors. The summary is flattened
   * to one line: the log is read line by line, by the next dreams. The
   * summary passes the same inspection a write's fields do: a
   * secret-looking or status-worded line is logged, with the warning
   * naming what to look at. */
  async dream(input: { done: string; source?: string }): Promise<{ path: string; line: string; warnings: WriteWarning[] }> {
    return this.underRootLock(async () => {
      const fresh = (await this.requireFormat()).state === "fresh"
      const done = typeof input.done === "string" ? input.done.replace(/\s+/g, " ").trim() : ""
      if (done === "") throw new VaultError("invalid-input", "done is missing: log the dream with one line on what it did")
      const warnings = this.warnFindings(inspectText("summary", done))
      const path = join(this.root, DREAMS_FILE)
      const now = this.clock()
      const entry: DreamLogEntry = {
        date: formatDate(now),
        time: dreamEntryTime(now),
        summary: done,
        source: input.source?.trim() || undefined,
      }
      const line = serializeDreamEntry(entry)
      // A root the first dream creates is marked as it comes into being, so
      // it never sits populated and unmarked — that reads as unknown.
      if (fresh) await writeFormatMarker(this.root)
      await exclusive(path, () =>
        withLock(
          path,
          async () => {
            const existing = await readText(path)
            const text = existing ?? DREAM_LOG_TEMPLATE
            await writeFileAtomic(path, `${text.endsWith("\n") ? text : `${text}\n`}${line}\n`)
          },
          this.lock,
        ),
      )
      return { path, line, warnings }
    })
  }

  /** The dream brief: the last dream, the closed sessions to replay, the
   * ones still open — shown, not counted —, the topics updated since, and
   * the review findings. The rows come from the adapter's native listing;
   * everything here reads the vault read-only, once. */
  async dreamBrief(input: { rows: readonly SessionRow[]; caller?: string }): Promise<string> {
    await this.requireFormat()
    const entries = parseDreamLog((await readText(join(this.root, DREAMS_FILE))) ?? "")
    const last = lastDream(entries)
    const exclude = dreamSourceIds(entries)
    if (input.caller !== undefined) exclude.add(input.caller)
    const selection = selectDreamSessions(input.rows, { last: last?.ms ?? null }, exclude)
    const since = last?.entry.date ?? null
    const bundles = await this.pocketBundles()
    const topics: DreamTopicRef[] = []
    for (const bundle of bundles) {
      for (const topic of bundle.topics) {
        if (topic.updated !== undefined && (since === null || topic.updated >= since)) {
          topics.push({ pocket: topic.pocket, topic: topic.topic, updated: topic.updated })
        }
      }
    }
    return renderDreamBrief({
      root: this.root,
      last,
      selection,
      topics,
      findings: reviewFindings({ root: this.root, pockets: bundles, today: this.today() }),
    })
  }

  /**
   * The migration from format 0 — the v1 layout — to format 1, on the
   * user's word only. The whole pass —
   * state, build, verify, swap — sits under the root's lock, and the
   * format state is re-read under it, so a root that already moved cannot
   * be migrated twice. Neither the root nor its ancestors are created: a
   * missing one is the run's refusal, not a directory the lock leaves
   * behind. The result is structural; the caller renders it.
   */
  async migrate(input: { dry?: boolean } = {}): Promise<MigrateOutcome> {
    // The lock file and the backup both live in the root's parent, so a
    // parent that does not exist refuses before any mkdir: a dry run on a
    // deep missing root builds nothing, not even the vault's ancestors.
    const parent = dirname(this.root)
    if (!(await isDirectory(parent))) {
      return {
        kind: "refused",
        root: this.root,
        state: "fresh",
        message: `${parent} is not an existing directory; the migration builds nothing, not even the vault's ancestors — create the parent or point the root at an existing directory`,
      }
    }
    return this.underRootLock(() => runMigration(this.root, { dry: input.dry ?? false, day: this.today() }), { ensureRoot: false })
  }

  /**
   * Dates the entry, appends it to the topic file and refreshes the header.
   * Everything that can refuse is checked first, so a refusal leaves no
   * pocket and no file behind. Warnings do not refuse: the entry is written
   * and the warning names what to look at.
   *
   * The whole run sits under the root's lock — queue first, entered before
   * any await — so concurrent writes keep their call order, the format gate
   * answers "closed" to any call before the input checks run, and a
   * migration that replaces the root keeps the tools out for its whole
   * pass: a peer on the default lock refuses at its own timeout instead of
   * breaking the pass's lock.
   */
  async write(input: WriteInput): Promise<WriteResult> {
    return this.underRootLock(() => this.writeQueued(input))
  }

  /** The root's own queue and, inside it, the lock file beside the root:
   * the shared outer lock of `write`, `dream` and `migrate`. Lock order is
   * always root → file. The root is ensured — created — only while it reads
   * fresh: on an interrupted path even a refusal must leave nothing behind, and
   * `migrate` passes `ensureRoot: false` — it refuses a missing root
   * itself, and a dry run builds nothing, ancestors included. */
  private underRootLock<T>(task: () => Promise<T>, options: { ensureRoot?: boolean } = {}): Promise<T> {
    return exclusive(this.root, async () => {
      if (options.ensureRoot !== false && (await readFormatState(this.root)).state === "fresh") {
        await ensureDirectory(this.root)
      }
      return withLock(this.root, task, this.lock)
    })
  }

  private async writeQueued(input: WriteInput): Promise<WriteResult> {
    const fresh = (await this.requireFormat()).state === "fresh"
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
      if (needsExpiry) throw new VaultError("invalid-expires", "a todo needs expires: the date it is removed unless renewed")
      // The root exists under the outer lock; on a fresh root the marker
      // lands just before the pocket does, so no failure along the way
      // leaves a populated root the tools would call unknown.
      if (fresh) await writeFormatMarker(this.root)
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

    // The record is a project pocket's alone: a write into the shared pocket
    // skips the root record and the git calls it needs, and leaves no
    // metadata warning behind — the entry itself lands as anywhere else.
    if (input.directory !== undefined && !isSharedPocket(input.pocket)) {
      try {
        const root = await this.sessionRoot(input.directory)
        const remote = await gitRemote(input.directory, { home: homedir(), wsl: this.wsl })
        await this.recordRoot(input.pocket, root, today, remote)
      } catch (error) {
        warnings.push({ kind: "metadata", message: `the pocket's root record was not updated: ${errorText(error)} — the entry itself landed; the record is the tools' own, the user's to repair` })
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
    return renderPocketView(pocket, this.pocketDir(pocket), topics, this.today(), options.recent ?? RECENT_ENTRIES, isSharedPocket(pocket))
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
    return readTopicsAt(this.root, pocket)
  }

  private inspect(entry: Entry, summary: string | null | undefined): WriteWarning[] {
    const findings = [...inspectText("text", entry.lines.join("\n"))]
    if (summary) findings.push(...inspectText("summary", summary))
    return this.warnFindings(findings)
  }

  /** One warning per kind and field; the rules that fired are listed in it. */
  private warnFindings(findings: Finding[]): WriteWarning[] {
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
      throw new VaultError("invalid-expires", `${path}: a todo needs expires: the date it is removed unless renewed`)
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
      throw new VaultError("invalid-expires", `${path}: a todo needs expires; pass the date it is removed unless renewed`)
    }
    doc.header = header
    return doc
  }

  private async recordRoot(pocket: string, root: string, today: string, remote: string | null): Promise<void> {
    const path = join(this.pocketDir(pocket), POCKET_META_FILE)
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
          const next = recordRoot(pocket, base, root, today, remote)
          if (next !== base) await writeFileAtomic(path, serializePocketMeta(next))
        },
        this.lock,
      ),
    )
  }
}
