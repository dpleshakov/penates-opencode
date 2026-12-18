/**
 * The dream: the vault's consolidation cycle. The log lives in
 * `_dreams.md` at the vault root — one line per dream, carrying the
 * dreaming session's id so the next brief can subtract its own. The
 * selection is pure over session rows the adapter lists natively: closed
 * sessions count by `time.archived` — the archive is the one "closed"
 * signal — so a session merely touched after the last dream never poses as
 * work. Sessions still open are listed separately: a listing is not work,
 * and what to do with them is the dream agent's decision, never the
 * mechanics'.
 */

import type { ReviewFinding } from "./review.ts"
import { renderReview } from "./review.ts"
import { isDate } from "./text.ts"

/** The dream log: one file at the vault root, beside the pockets. */
export const DREAMS_FILE = "_dreams.md"

export const DREAM_LOG_TEMPLATE = `# Dreams

One line per dream, newest last: \`- YYYY-MM-DD HH:MM — what the dream did\`.

## Dreams
`

export interface DreamLogEntry {
  /** `YYYY-MM-DD`, local. */
  date: string
  /** `HH:MM`, local; entries written without one count from midnight. */
  time?: string
  /** One line on what the dream did. */
  summary: string
  /** The dreaming session's id; entries older than the tool carry none. */
  source?: string
}

const DREAM_LINE = /^-\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s+—\s+(.*)$/
const SOURCE_TAIL = /\s+\(source:\s+([^()\s]+)\)$/

/** Reads every dream line in the log; anything else is prose, kept as is. */
export function parseDreamLog(text: string): DreamLogEntry[] {
  const entries: DreamLogEntry[] = []
  for (const line of text.split("\n")) {
    const match = DREAM_LINE.exec(line)
    if (!match || !isDate(match[1])) continue
    const raw = match[3].trim()
    const withSource = SOURCE_TAIL.exec(raw)
    const summary = (withSource ? raw.slice(0, withSource.index) : raw).trim()
    if (summary === "") continue
    entries.push({ date: match[1], time: match[2], summary, source: withSource?.[1] })
  }
  return entries
}

/** The line as the log keeps it: `- YYYY-MM-DD HH:MM — summary (source: id)`. */
export function serializeDreamEntry(entry: DreamLogEntry): string {
  const when = [entry.date, entry.time].filter((part) => part !== undefined).join(" ")
  const source = entry.source === undefined ? "" : ` (source: ${entry.source})`
  return `- ${when} — ${entry.summary}${source}`
}

/** The entry's local epoch millis; null for a date that is not a day or a
 * time that is not a clock — a hand-edited `25:99` must not roll over into
 * the newest dream. */
export function dreamEntryMillis(date: string, time?: string): number | null {
  if (!isDate(date)) return null
  const [year, month, day] = date.split("-").map(Number)
  const [hour = 0, minute = 0] = (time ?? "").split(":").map(Number)
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return null
  return new Date(year, month - 1, day, hour, minute).getTime()
}

/** `YYYY-MM-DD HH:MM`, local — the shape an entry line carries. */
export function formatTimestamp(ms: number): string {
  const at = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** The `HH:MM` half of an entry, from the clock. */
export function dreamEntryTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The newest entry, with its millis; null when the log has none — the
 * first dream. */
export function lastDream(entries: readonly DreamLogEntry[]): { entry: DreamLogEntry; ms: number } | null {
  let newest: { entry: DreamLogEntry; ms: number } | null = null
  for (const entry of entries) {
    const ms = dreamEntryMillis(entry.date, entry.time)
    if (ms !== null && (newest === null || ms > newest.ms)) newest = { entry, ms }
  }
  return newest
}

/** The sessions the entries own: the next brief subtracts them, so a
 * dream never lists its predecessors. Logs older than the tool contribute
 * nothing — reading them as is, as agreed. */
export function dreamSourceIds(entries: readonly DreamLogEntry[]): Set<string> {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (entry.source !== undefined) ids.add(entry.source)
  }
  return ids
}

/** One session as the brief weighs it: what the native listing gives,
 * flattened. */
export interface SessionRow {
  id: string
  title?: string
  directory?: string
  /** A conversation of its own, not a subagent's task. */
  topLevel: boolean
  /** Which listing produced the row: the archive filter is the definition
   * of closed, `archivedAt` only dates it for the window. */
  archived: boolean
  /** Last activity, epoch millis. */
  updated: number
  /** When the session was archived, epoch millis; null — never archived,
   * or archived at a time the listing did not carry readably (such a row
   * replays, its line shown as time-unreadable). */
  archivedAt: number | null
}

export interface DreamSelection {
  /** Archived in the window: the replay list, oldest first. */
  closed: SessionRow[]
  /** Never archived, active in the window: shown, not counted. Oldest
   * first. */
  open: SessionRow[]
}

/** The two lists of a dream, top-level only, the dream's own sessions
 * subtracted. Which list a row belongs to is what its listing answered
 * to — the archive filter, not a timestamp guess. The closed list takes a
 * session only when its archive falls in the window — being touched is
 * not work; without a last dream, everything on record. An archived row
 * whose archive time did not read counts as inside the window: the
 * listing said archived, the timestamp only dates the window. */
export function selectDreamSessions(
  rows: readonly SessionRow[],
  window: { last: number | null },
  exclude: ReadonlySet<string>,
): DreamSelection {
  const mine = rows.filter((row) => row.topLevel && row.id !== "" && !exclude.has(row.id))
  const closed = mine
    .filter((row) => row.archived && (window.last === null || row.archivedAt === null || row.archivedAt >= window.last))
    .sort((a, b) => (a.archivedAt ?? 0) - (b.archivedAt ?? 0))
  const open = mine
    .filter((row) => !row.archived && (window.last === null || row.updated >= window.last))
    .sort((a, b) => a.updated - b.updated)
  return { closed, open }
}

export interface DreamTopicRef {
  pocket: string
  topic: string
  updated?: string
}

export interface DreamBrief {
  root: string
  last: { entry: DreamLogEntry; ms: number } | null
  selection: DreamSelection
  topics: readonly DreamTopicRef[]
  findings: readonly ReviewFinding[]
}

function sessionLine(row: SessionRow, kind: "archived" | "updated", ms: number | null): string {
  const title = row.title?.trim() ? `"${row.title.trim()}"` : "(untitled)"
  const where = row.directory === undefined ? "" : `  ${row.directory}`
  const when = ms === null ? `${kind} (time unreadable)` : `${kind} ${formatTimestamp(ms)}`
  return `  - ${when}  ${row.id}  ${title}${where}`
}

/**
 * ```text
 * # Dream (vault /root/of/vault)
 * last dream: 2026-12-12 09:30 — replayed five sessions
 * 2 closed sessions:
 *   - archived 2026-12-14 18:01  ses_x  "Fix the runner"  /dir
 * 1 open session never closed with /done — a listing is not work; ...
 *   - updated 2026-12-15 10:00  ses_y  "Islands"  /dir
 * 3 topics updated since the last dream:
 *   - global/vault-scheme
 * review findings:
 * - ...
 * ```
 */
export function renderDreamBrief(brief: DreamBrief): string {
  const lines: string[] = [`# Dream (vault ${brief.root})`]
  if (brief.last === null) {
    lines.push("last dream: never — the first dream covers everything on record")
  } else {
    lines.push(`last dream: ${formatTimestamp(brief.last.ms)} — ${brief.last.entry.summary}`)
  }
  const { closed, open } = brief.selection
  if (closed.length > 0) {
    lines.push("", closed.length === 1 ? "1 closed session:" : `${closed.length} closed sessions:`)
    for (const row of closed) lines.push(sessionLine(row, "archived", row.archivedAt))
  }
  if (open.length > 0) {
    const count = open.length === 1 ? "1 open session" : `${open.length} open sessions`
    lines.push("", `${count} never closed with /done — a listing is not work; what to do with them is the dream agent's decision:`)
    for (const row of open) lines.push(sessionLine(row, "updated", row.updated))
  }
  if (brief.topics.length > 0) {
    lines.push(
      "",
      brief.topics.length === 1 ? "1 topic updated since the last dream:" : `${brief.topics.length} topics updated since the last dream:`,
    )
    for (const topic of brief.topics) lines.push(`  - ${topic.pocket}/${topic.topic}`)
  }
  lines.push("", renderReview(brief.findings))
  return lines.join("\n")
}
