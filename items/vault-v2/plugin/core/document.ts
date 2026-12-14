/**
 * A topic file as the tool sees it: a header, an optional undated core, and
 * dated entries below it. Entries are the unit the views quote and the
 * search matches; only the tool's own entry is ever rendered back, existing
 * text is kept byte for byte.
 */

import { getHeader, parseDocument, type Document } from "./frontmatter.ts"
import { isDate } from "./text.ts"

export interface Entry {
  date: string
  /** The text after the date: the first line, then the continuation lines
   * with their two-space indent removed. */
  lines: string[]
}

export interface TopicInfo {
  pocket: string
  topic: string
  path: string
  doc: Document
  kind?: string
  status?: string
  expires?: string
  summary?: string
  created?: string
  updated?: string
  source?: string
  /** `summary` from the header, else the first line of prose in the body. */
  summaryText?: string
  /** The undated text above the first entry. */
  core: string
  entries: Entry[]
}

const ENTRY_LINE = /^(?:[-*][ \t]+)?(\d{4}-\d{2}-\d{2})(?:[ \t]+(.*))?$/

/** The date when the line opens an entry, null otherwise. */
export function entryDate(line: string): string | null {
  const match = ENTRY_LINE.exec(line)
  return match && isDate(match[1]) ? match[1] : null
}

function undent(line: string): string {
  return line.replace(/^(?: {2}|\t)/, "")
}

/** Splits the body into the undated core and the dated entries. An entry
 * runs from its dated line to the next one; blank lines at its end belong
 * to the gap, not to it. */
export function parseBody(body: string): { core: string; entries: Entry[] } {
  const lines = body.split("\n")
  const starts: number[] = []
  lines.forEach((line, at) => {
    if (entryDate(line) !== null) starts.push(at)
  })
  const core = lines.slice(0, starts[0] ?? lines.length).join("\n").trim()
  const entries = starts.map((start, n) => {
    const block = lines.slice(start, starts[n + 1] ?? lines.length)
    while (block.length > 0 && block[block.length - 1].trim() === "") block.pop()
    const first = ENTRY_LINE.exec(block[0])
    return {
      date: first?.[1] ?? "",
      lines: [first?.[2] ?? "", ...block.slice(1).map(undent)],
    }
  })
  return { core, entries }
}

export function entryHead(entry: Entry): string {
  return entry.lines.find((line) => line.trim() !== "") ?? ""
}

/** The text of a write as an entry. A date the agent put first is honored
 * as the entry's date — a future one is the caller's refusal, an event has
 * already happened; otherwise the tool's date stands. Null when nothing
 * but the date remains. */
export function toEntry(text: string, today: string): Entry | null {
  const normalized = text.replaceAll("\r\n", "\n").trim()
  const cut = normalized.indexOf("\n")
  const firstLine = cut < 0 ? normalized : normalized.slice(0, cut)
  const rest = cut < 0 ? [] : normalized.slice(cut + 1).split("\n")
  const match = ENTRY_LINE.exec(firstLine)
  const dated = match && isDate(match[1]) ? match : null
  const date = dated ? dated[1] : today
  const lines = [dated ? (dated[2] ?? "") : firstLine, ...rest].map((line) => line.trimEnd())
  if (lines.every((line) => line.trim() === "")) return null
  return { date, lines }
}

export function renderEntry(entry: Entry): string {
  const head = entry.lines[0].trim() === "" ? `- ${entry.date}` : `- ${entry.date} ${entry.lines[0]}`
  const tail = entry.lines.slice(1).map((line) => (line.trim() === "" ? "" : `  ${line}`))
  return [head, ...tail].join("\n")
}

/** Appends an entry at the end of the body. The entry joins the list tightly
 * when the last line already belongs to an entry; after prose or a heading
 * a blank line separates it. */
export function appendEntry(body: string, entry: Entry): string {
  const lead = /^(?:[ \t]*\n)*/.exec(body)?.[0] ?? ""
  const content = body.replace(/\s+$/, "").slice(lead.length)
  const lastLine = content === "" ? "" : (content.match(/[^\n]*$/) ?? [""])[0]
  const tight = entryDate(lastLine) !== null || /^[ \t]/.test(lastLine)
  const separator = content === "" ? "" : tight ? "\n" : "\n\n"
  return lead + content + separator + renderEntry(entry) + "\n"
}

/** The first line of prose: not empty, not a heading, without a list marker
 * or an entry's date. */
export function firstProseLine(body: string): string | undefined {
  for (const raw of body.split("\n")) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#")) continue
    const entry = ENTRY_LINE.exec(line)
    if (entry && isDate(entry[1])) {
      const rest = (entry[2] ?? "").trim()
      if (rest !== "") return rest
      continue
    }
    return line.replace(/^[-*][ \t]+/, "")
  }
  return undefined
}

export function analyzeTopic(pocket: string, topic: string, path: string, text: string): TopicInfo {
  const doc = parseDocument(text)
  const { core, entries } = parseBody(doc.body)
  const header = doc.header
  const summary = header ? getHeader(header, "summary") : undefined
  return {
    pocket,
    topic,
    path,
    doc,
    kind: header ? getHeader(header, "kind") : undefined,
    status: header ? getHeader(header, "status") : undefined,
    expires: header ? getHeader(header, "expires") : undefined,
    summary,
    created: header ? getHeader(header, "created") : undefined,
    updated: header ? getHeader(header, "updated") : undefined,
    source: header ? getHeader(header, "source") : undefined,
    summaryText: summary?.trim() || firstProseLine(doc.body),
    core,
    entries,
  }
}
