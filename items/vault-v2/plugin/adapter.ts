/**
 * The plugin's testable half: the tool definitions as data and the mapping
 * from a tool call onto a vault core call. Imports nothing from the plugin
 * SDK — index.ts owns the glue (Plugin.define, the transform, the permission
 * assert), the tests run this on plain node.
 */

import { KINDS, STATUSES, Vault, VaultError, renderSearch, type WriteInput } from "./core/index.ts"

/** The session as the API hands it over: an id, an optional parent, and the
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
    throw new VaultError("invalid-input", "query must be a non-empty string")
  }
  return renderSearch(await vault.search(query))
}

/**
 * `vault.write`: one dated entry. The session supplies the source and the
 * directory — a call cannot forge them. Everything else is the core's to
 * validate; refusals travel to the model as errors.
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

/** One tool the plugin registers: its contract as data, its mechanics as a
 * function of the call, the session and the vault. */
export interface ToolSpec {
  readonly name: string
  readonly description: string
  /** The JSON Schema the framework checks the call against. */
  readonly input: Record<string, unknown>
  /** The permission action asserted before the run; undefined — none. */
  readonly action?: "memory"
  readonly run: (input: unknown, session: SessionFacts, vault: Vault) => Promise<string>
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
      description: "The topic file's fate: memory is kept, docs is maintained, todo dies on expires.",
    },
    text: { type: "string", description: "The entry: an event, in past tense." },
    // These three take null to clear: a draft is agreed away through write,
    // not by editing the file by hand.
    expires: { type: ["string", "null"], description: "YYYY-MM-DD, the day a todo dies unless renewed; required for kind todo; null clears it." },
    status: { type: ["string", "null"], enum: [...STATUSES, null], description: "A mark the topic carries; draft is removed once agreed; null clears it." },
    summary: { type: ["string", "null"], description: "One line the views show for the topic; null clears it." },
    create: { type: "boolean", description: "Create the pocket; pass only when starting it on purpose." },
  },
  required: ["pocket", "topic", "kind", "text"],
  additionalProperties: false,
}

const READ_DESCRIPTION = `Read the vault — the agent's own cross-session memory. With no argument, the start view: every pocket, and the global pocket one line per topic. With a pocket, that pocket's view: every topic with its summary and recent entries.`

const SEARCH_DESCRIPTION = `Text search across every pocket of the vault — summaries, prose cores and dated entries. Terms combine with and, whatever the case. Hits carry their pocket, topic and the matching line.`

const WRITE_DESCRIPTION = `Write one dated entry into the vault — your memory, kept for your next session. Rules of form, hard. The entry is an event in past tense: what happened, what was learned, decided or rejected — never present-tense status, and no status words (unreleased, currently, as of, local-only and their kin): they rot, an event does not. The tool stamps the date; a date the text opens with is honored only in the past — an event has already happened. Never secrets: a secret-looking text is written with a warning you act on. kind is the topic file's fate — memory (kept), docs (a maintained document), todo (dies on its expires date, which is required, YYYY-MM-DD, not past). An unknown pocket is refused with the existing pockets and the closest spellings; pass create: true only when starting that pocket deliberately. summary, when you have one, is the line the views show for the topic.`

/** The three tools, in the order the plugin registers them. */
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
]
