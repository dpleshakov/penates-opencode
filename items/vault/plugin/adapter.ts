/**
 * The plugin's testable half: the tool definitions as data and the mapping
 * from a tool call onto a vault core call. Imports nothing from the plugin
 * SDK — index.ts owns the wiring (Plugin.define, the transform, the permission
 * assert), the tests run this on plain node.
 */

import {
  KINDS,
  STATUSES,
  LockTimeout,
  Vault,
  VaultError,
  errorText,
  renderMigration,
  renderReview,
  renderSearch,
  type MigrateOutcome,
  type SessionRow,
  type WriteInput,
} from "./core/index.ts"

/** The session as the API returns it: an id, an optional parent, and the
 * location the conversation sits in. */
export interface RawSession {
  id: string
  parentID?: string | null
  location: { directory: string }
}

/** A session's facts, normalized: a child names its parent, never itself. */
export interface SessionFacts {
  id: string
  parentID: string | null
  directory: string
}

/** A child session carries its parent's id; a top-level one carries none. */
export function sessionFactsOf(session: RawSession): SessionFacts {
  return { id: session.id, parentID: session.parentID ?? null, directory: session.location.directory }
}

/** Whether the session is a conversation of its own, not a subagent's task. */
export function isTopLevel(session: SessionFacts): boolean {
  return session.parentID === null
}

export const NAMESPACE_DESCRIPTION =
  "The agent's own memory: pockets of topic files with dated entries, stored outside every repository, read at session start and written as events."

function fields(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}
}

/**
 * `vault.read`: no argument — the start view, the pocket hint taken from the
 * session's directory; a pocket — that pocket's full view.
 */
export async function readVault(input: unknown, session: SessionFacts, vault: Vault): Promise<string> {
  const pocket = fields(input).pocket
  if (pocket === undefined || pocket === null) return vault.startView({ directory: session.directory })
  if (typeof pocket !== "string") throw new VaultError("invalid-input", "pocket must be a string")
  return vault.pocketView(pocket)
}

/**
 * `vault.search`: terms combined with and, whatever the case, over every
 * pocket.
 */
export async function searchVault(input: unknown, session: SessionFacts, vault: Vault): Promise<string> {
  const query = fields(input).query
  if (typeof query !== "string" || query.trim() === "") {
    throw new VaultError("invalid-input", "query must be a non-empty string: the words to find")
  }
  return renderSearch(await vault.search(query))
}

/**
 * `vault.write`: one dated entry. The session supplies the source and the
 * directory — a call cannot forge them. Everything else is the core's to
 * validate; refusals reach the model as errors.
 */
export async function writeVault(input: unknown, session: SessionFacts, vault: Vault): Promise<string> {
  const result = await vault.write({
    ...(fields(input) as unknown as WriteInput),
    source: session.id,
    directory: session.directory,
  })
  const made: string[] = []
  if (result.pocketCreated) made.push("pocket created")
  if (result.created) made.push("topic created")
  if (made.length === 0) made.push("appended")
  const lines = [`entry ${result.date} — ${made.join(", ")} — ${result.pocket}/${result.topic}`]
  for (const warning of result.warnings) lines.push(`warning: ${warning.message}`)
  return lines.join("\n")
}

/** What the adapter asks the host with: the query fields flat at the top,
 * in the host's in-process shapes — the root-session filter a real `null`,
 * `archived` a real boolean. The plugin SDK decodes the Type side of the
 * query schema, not the HTTP wire encoding; the string forms (`"null"`,
 * `"true"`) belong to the wire and are rejected in-process. Each page comes
 * back as `{ data, cursor: { next? } }`. */
export type SessionList = (query: Record<string, unknown>) => Promise<unknown>

/** Epoch millis out of whatever the wire carries: a number, a Date, an ISO
 * string. Null when there is nothing readable. */
export function timeMillis(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (value instanceof Date) return value.getTime()
  if (typeof value === "string") {
    const ms = Date.parse(value)
    return Number.isNaN(ms) ? null : ms
  }
  return null
}

/** One listed session, flattened for the dream selection; null for an item
 * without an id. `archived` is the walk that produced the row — the
 * archive filter is the definition of closed. */
export function normalizeSession(raw: unknown, archived: boolean): SessionRow | null {
  const item = fields(raw)
  if (typeof item.id !== "string" || item.id === "") return null
  const time = fields(item.time)
  const location = fields(item.location)
  const title = typeof item.title === "string" && item.title.trim() !== "" ? item.title : undefined
  const directory = typeof location.directory === "string" && location.directory !== "" ? location.directory : undefined
  return {
    id: item.id,
    title,
    directory,
    topLevel: item.parentID === undefined || item.parentID === null,
    archived,
    updated: timeMillis(time.updated) ?? 0,
    archivedAt: timeMillis(time.archived),
  }
}

/** The listing returns the newest fifty when no limit is set; a dream
 * still has to see the old sessions, so the cursor is followed to the end.
 * One walk per archive filter: the cursor carries its page's filters. */
const LIST_PAGE_LIMIT = 1000

export async function walkSessions(list: SessionList, archived: boolean): Promise<SessionRow[]> {
  const rows: SessionRow[] = []
  let cursor: string | undefined
  for (let page = 0; ; page++) {
    if (page >= LIST_PAGE_LIMIT) {
      // Not a VaultError: no input of the call decides convergence — a
      // listing that never ends is the host's fault, not the call's.
      throw new Error("the session listing does not converge; stopped after 1000 pages")
    }
    const raw = await list(cursor === undefined ? { parentID: null, archived } : { cursor })
    const body = fields(raw)
    const items = Array.isArray(body.data) ? body.data : []
    for (const item of items) {
      const row = normalizeSession(item, archived)
      if (row !== null) rows.push(row)
    }
    const next = fields(body.cursor).next
    if (typeof next !== "string" || next === "") return rows
    cursor = next
  }
}

/** `vault.review`: the mechanical findings, read-only, nothing asserted. */
export async function reviewVault(_input: unknown, _session: SessionFacts, vault: Vault, _list: SessionList): Promise<string> {
  return renderReview(await vault.review())
}

/** Whether this call landed memory in the vault: the one thing that
 * clears the archive reminder. A dream closed with `done` writes; the
 * brief, the views, the search, the review and the migration only read —
 * the migration moves the vault, it writes no memory. */
export function marksAsWrite(tool: string, input: unknown): boolean {
  if (tool === "write") return true
  if (tool === "dream") {
    const done = fields(input).done
    return typeof done === "string" && done.trim() !== ""
  }
  return false
}

/** `vault.dream`: the brief — or, with `done`, the log entry that closes one.
 * The log entry passes the same inspection a write does; its warnings
 * appear in the output the way a write's do. */
export async function dreamVault(input: unknown, session: SessionFacts, vault: Vault, list: SessionList): Promise<string> {
  const done = fields(input).done
  if (done !== undefined && done !== null) {
    if (typeof done !== "string" || done.trim() === "") {
      throw new VaultError("invalid-input", "done must be a non-empty string: one line on what the dream did")
    }
    const result = await vault.dream({ done, source: session.id })
    const lines = [`logged: ${result.path}`]
    for (const warning of result.warnings) lines.push(`warning: ${warning.message}`)
    return lines.join("\n")
  }
  const rows = [...(await walkSessions(list, true)), ...(await walkSessions(list, false))]
  return vault.dreamBrief({ rows, caller: session.id })
}

/** What a tool run returns: the text for the model — and, from the
 * migration, whether the call swapped the vault in place, which invalidates
 * the session's start view. A bare string is the plain text. */
export interface ToolOutput {
  content: string
  /** The vault moved under this call: the session's start view snapshot
   * is stale. */
  invalidate?: boolean
}

/** `vault.migrate`: the migration from format 0 — the v1 layout — to
 * format 1, the whole pass in one
 * call, on the user's word. Refusals are outcomes, not throws — every
 * migration outcome renders as text; the one error the core can still
 * raise, an interrupted swap the rollback could not repair, renders as text too:
 * the promise to the model is text, never a throw. Only a malformed `dry`
 * is refused as invalid input. A migrated outcome flags the invalidation, and
 * index.ts resets the session's snapshot. */
export async function migrateVault(input: unknown, _session: SessionFacts, vault: Vault): Promise<ToolOutput> {
  const dry = fields(input).dry
  if (dry !== undefined && dry !== null && typeof dry !== "boolean") {
    throw new VaultError("invalid-input", "dry must be a boolean")
  }
  let outcome: MigrateOutcome
  try {
    outcome = await vault.migrate({ dry: dry === true })
  } catch (error) {
    return {
      content: ["vault migration — failed", errorText(error)].join("\n"),
    }
  }
  const lines = renderMigration(outcome)
  if (outcome.kind === "migrated") {
    lines.push("the vault tools work from this moment on; the start view this session captured still carries the format notice — do not repeat it")
  }
  const content = lines.join("\n")
  return outcome.kind === "migrated" ? { content, invalidate: true } : { content }
}

/** One tool the plugin registers: its contract as data, its mechanics as a
 * function of the call, the session, the vault — and the session listing
 * the dream walks. */
export interface ToolSpec {
  readonly name: string
  readonly description: string
  /** The JSON Schema the framework checks the call against. */
  readonly input: Record<string, unknown>
  /** The permission action asserted before the run; undefined — none. */
  readonly action?: "memory"
  readonly run: (input: unknown, session: SessionFacts, vault: Vault, list: SessionList) => Promise<string | ToolOutput>
}

/** Runs one tool with its failures labeled for a session that may not have
 * loaded the skill: the line names the class first, then the fault, and —
 * for the two classes a call cannot fix — the next step. A VaultError is a
 * refusal, the call's own fault: the message itself carries the fix, so
 * the line adds nothing. A lock timeout is contention, no one's fault: the
 * line ends with the remedy. Anything else is an internal failure, the
 * tool's or the host's: the line ends by sending the session to the user,
 * not into a retry. The original error travels as the cause. */
export async function runVaultTool(
  tool: ToolSpec,
  input: unknown,
  session: SessionFacts,
  vault: Vault,
  list: SessionList,
): Promise<string | ToolOutput> {
  try {
    return await tool.run(input, session, vault, list)
  } catch (error) {
    if (error instanceof VaultError) {
      throw new Error(`vault ${tool.name} — refused: ${errorText(error)}`, { cause: error })
    }
    if (error instanceof LockTimeout) {
      throw new Error(`vault ${tool.name} — busy: ${errorText(error)} — retry the same call unchanged`, { cause: error })
    }
    throw new Error(`vault ${tool.name} — internal failure: ${errorText(error)} — tell the user; do not retry it blind`, { cause: error })
  }
}

const READ_INPUT = {
  type: "object",
  properties: {
    pocket: { type: "string", description: "The pocket to read in full; without it, the start view." },
  },
  additionalProperties: false,
}

const SEARCH_INPUT = {
  type: "object",
  properties: {
    query: { type: "string", description: "Search terms, combined with and, case-insensitive." },
  },
  required: ["query"],
  additionalProperties: false,
}

const WRITE_INPUT = {
  type: "object",
  properties: {
    pocket: { type: "string", description: "The pocket to write into." },
    topic: { type: "string", description: "The topic file this entry belongs to." },
    kind: {
      type: "string",
      enum: [...KINDS],
      description: "The topic file's fate: memory is kept, docs is maintained, todo is removed on expires.",
    },
    text: { type: "string", description: "The entry: an event, in past tense." },
    // These three take null to clear: a draft is agreed away through write,
    // not by editing the file by hand.
    expires: { type: ["string", "null"], description: "YYYY-MM-DD, the date a todo is removed unless renewed; required for kind todo; null clears it." },
    status: { type: ["string", "null"], enum: [...STATUSES, null], description: "A mark the topic carries; draft is removed once agreed; null clears it." },
    summary: { type: ["string", "null"], description: "One line the views show for the topic; null clears it." },
    create: { type: "boolean", description: "Create the pocket; pass only when starting it on purpose." },
  },
  required: ["pocket", "topic", "kind", "text"],
  additionalProperties: false,
}

const REVIEW_INPUT = {
  type: "object",
  properties: {},
  additionalProperties: false,
}

const DREAM_INPUT = {
  type: "object",
  properties: {
    done: { type: "string", description: "One line on what the dream did; passing it logs the dream instead of printing the brief." },
  },
  additionalProperties: false,
}

const MIGRATE_INPUT = {
  type: "object",
  properties: {
    dry: { type: "boolean", description: "Report only: the scan, the plan and the hashes — nothing is built or moved." },
  },
  additionalProperties: false,
}

const READ_DESCRIPTION = `Read the vault — the agent's own cross-session memory. With no argument, the start view: every pocket, and the shared pocket "global" one line per topic. With a pocket, that pocket's view: every topic with its summary and recent entries.`

const SEARCH_DESCRIPTION = `Text search across every pocket of the vault — summaries, prose cores and dated entries. Terms combine with and, whatever the case. Hits carry their pocket, topic and the matching line.`

const WRITE_DESCRIPTION = `Write one dated entry into the vault — your memory, kept for your next session. Rules of form, hard. The entry is an event in past tense: what happened, what was learned, decided or rejected — never present-tense status, and no status words (unreleased, currently, as of, local-only and their kin): they rot, an event does not. The tool writes the date; a date the text opens with is honored only in the past — an event has already happened. Never secrets: a secret-looking text is written with a warning you act on. kind is the topic file's fate — memory (kept), docs (a maintained document), todo (removed on its expires date, which is required, YYYY-MM-DD, not past). An unknown pocket is refused with the existing pockets and the closest names; pass create: true only when starting that pocket deliberately. summary, when you have one, is the line the views show for the topic.`

const REVIEW_DESCRIPTION = `Mechanical review of the vault, read-only. Marks what a machine can see: expired todos and todos without an expires date, duplicate pockets (two pockets sharing one git remote, or one name a prefix of another), a dead pocket record on the shared pocket (remove it by hand), topics without a summary, files without a header the tool can read, views grown over their line limits. It never decides — merging, rewriting or deleting a finding is the dream's judgment.`

const DREAM_DESCRIPTION = `The dream brief — what the consolidation works from. Prints the last dream's date and what it did, the top-level sessions closed (archived) since it, the top-level sessions still open with no /done — a listing is not work, and what to do with them is the dream agent's decision — the topics whose header says updated since the last dream, and the review findings. Logged sessions and the dreaming session itself are subtracted, so a dream never lists itself. With done, logs the dream instead: one line in the dream log at the vault root, tagged with this session's id; like a write, a secret-looking or status-worded line is logged with a warning in the output.`

const MIGRATE_DESCRIPTION = `Migrate a v1 vault — the old layout of INDEX.md files and memory/todo/docs subdirectories — to the format this tool writes. Runs only on the user's word, like a dream: never start it on your own. One call carries the whole pass: the vault is scanned first, and any problem — a lost INDEX line, an unknown file — stops the run with a report and nothing is written; a clean scan is built beside the vault, verified line by line and byte for byte against the old INDEX, then swapped in, with the old layout kept beside it as a backup the report names. Pass dry: true for the report alone — the scan, the plan and the hashes, nothing built or moved. Refusals come back as text, never as errors.`

/** The six tools, in the order the plugin registers them. */
export const TOOL_SPECS: readonly ToolSpec[] = [
  { name: "read", description: READ_DESCRIPTION, input: READ_INPUT, run: readVault },
  { name: "search", description: SEARCH_DESCRIPTION, input: SEARCH_INPUT, run: searchVault },
  {
    name: "write",
    description: WRITE_DESCRIPTION,
    input: WRITE_INPUT,
    action: "memory",
    run: writeVault,
  },
  { name: "review", description: REVIEW_DESCRIPTION, input: REVIEW_INPUT, run: reviewVault },
  {
    name: "dream",
    description: DREAM_DESCRIPTION,
    input: DREAM_INPUT,
    action: "memory",
    run: dreamVault,
  },
  {
    name: "migrate",
    description: MIGRATE_DESCRIPTION,
    input: MIGRATE_INPUT,
    action: "memory",
    run: migrateVault,
  },
]
