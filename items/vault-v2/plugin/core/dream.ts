/**
 * The dream: the vault's consolidation cycle. The stamp lives in
 * `_dreams.md` at the vault root — one line per dream, carrying the
 * dreaming session's id so the next program can subtract its own. The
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

export interface DreamStamp {
  /** `YYYY-MM-DD`, local. */
  date: string
  /** `HH:MM`, local; stamps written without one count from midnight. */
  time?: string
  /** One line on what the dream did. */
  summary: string
  /** The dreaming session's id; stamps older than the tool carry none. */
  source?: string
}

const DREAM_LINE = /^-\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s+—\s+(.*)$/
const SOURCE_TAIL = /\s+\(source:\s+([^()\s]+)\)$/

/** Reads every dream line in the log; anything else is prose, kept as is. */
export function parseDreamStamps(text: string): DreamStamp[] {
  const stamps: DreamStamp[] = []
  for (const line of text.split("\n")) {
    const match = DREAM_LINE.exec(line)
    if (!match || !isDate(match[1])) continue
    const raw = match[3].trim()
    const withSource = SOURCE_TAIL.exec(raw)
    const summary = (withSource ? raw.slice(0, withSource.index) : raw).trim()
    if (summary === "") continue
    stamps.push({ date: match[1], time: match[2], summary, source: withSource?.[1] })
  }
  return stamps
}

/** The line as the log keeps it: `- YYYY-MM-DD HH:MM — summary (source: id)`. */
export function serializeStamp(stamp: DreamStamp): string {
  const when = [stamp.date, stamp.time].filter((part) => part !== undefined).join(" ")
  const source = stamp.source === undefined ? "" : ` (source: ${stamp.source})`
  return `- ${when} — ${stamp.summary}${source}`
}

/** The stamp's local epoch millis; null for a date that is not a day or a
 * time that is not a clock — a hand-edited `25:99` must not roll over into
 * the newest dream. */
export function stampMillis(date: string, time?: string): number | null {
  if (!isDate(date)) return null
  const [year, month, day] = date.split("-").map(Number)
  const [hour = 0, minute = 0] = (time ?? "").split(":").map(Number)
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour > 23 || minute > 59) return null
  return new Date(year, month - 1, day, hour, minute).getTime()
}

/** `YYYY-MM-DD HH:MM`, local — the shape a stamp line carries. */
export function formatStamp(ms: number): string {
  const at = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** The `HH:MM` half of a stamp, from the clock. */
export function stampTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The newest stamp, with its millis; null when the log has none — the
 * first dream. */
export function lastDream(stamps: readonly DreamStamp[]): { stamp: DreamStamp; ms: number } | null {
  let newest: { stamp: DreamStamp; ms: number } | null = null
  for (const stamp of stamps) {
    const ms = stampMillis(stamp.date, stamp.time)
    if (ms !== null && (newest === null || ms > newest.ms)) newest = { stamp, ms }
  }
  return newest
}

/** The sessions the stamps own: the next program subtracts them, so a
 * dream never lists its predecessors. Logs older than the tool contribute
 * nothing — reading them as is, as agreed. */
export function dreamSourceIds(stamps: readonly DreamStamp[]): Set<string> {
  const ids = new Set<string>()
  for (const stamp of stamps) {
    if (stamp.source !== undefined) ids.add(stamp.source)
  }
  return ids
}

/** One session as the program weighs it: what the native listing gives,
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

export interface DreamProgram {
  root: string
  last: { stamp: DreamStamp; ms: number } | null
  selection: DreamSelection
  topics: readonly DreamTopicRef[]
  findings: readonly ReviewFinding[]
}

function sessionLine(row: SessionRow, kind: "archived" | "updated", ms: number | null): string {
  const title = row.title?.trim() ? `"${row.title.trim()}"` : "(untitled)"
  const where = row.directory === undefined ? "" : `  ${row.directory}`
  const when = ms === null ? `${kind} (time unreadable)` : `${kind} ${formatStamp(ms)}`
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
export function renderDreamProgram(program: DreamProgram): string {
  const lines: string[] = [`# Dream (vault ${program.root})`]
  if (program.last === null) {
    lines.push("last dream: never — the first dream covers everything on record")
  } else {
    lines.push(`last dream: ${formatStamp(program.last.ms)} — ${program.last.stamp.summary}`)
  }
  const { closed, open } = program.selection
  if (closed.length > 0) {
    lines.push("", closed.length === 1 ? "1 closed session:" : `${closed.length} closed sessions:`)
    for (const row of closed) lines.push(sessionLine(row, "archived", row.archivedAt))
  }
  if (open.length > 0) {
    const count = open.length === 1 ? "1 open session" : `${open.length} open sessions`
    lines.push("", `${count} never closed with /done — a listing is not work; what to do with them is the dream agent's decision:`)
    for (const row of open) lines.push(sessionLine(row, "updated", row.updated))
  }
  if (program.topics.length > 0) {
    lines.push(
      "",
      program.topics.length === 1 ? "1 topic updated since the last dream:" : `${program.topics.length} topics updated since the last dream:`,
    )
    for (const topic of program.topics) lines.push(`  - ${topic.pocket}/${topic.topic}`)
  }
  lines.push("", renderReview(program.findings))
  return lines.join("\n")
}
