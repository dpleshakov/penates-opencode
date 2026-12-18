/**
 * The header of a topic file: YAML frontmatter reduced to flat `key: value`
 * lines. The tool owns a handful of keys and leaves every other line —
 * comments, unknown keys — exactly as a hand wrote it.
 */

export interface Header {
  /** The lines between the delimiters, as written; `set` rewrites in place. */
  lines: string[]
  /** Line index of each key's first occurrence. */
  index: Map<string, number>
}

export interface Document {
  /** Null when the file opens without `---`. */
  header: Header | null
  /** Set when a header is present but the tool cannot edit it safely. */
  headerProblem: string | null
  /** Everything after the closing delimiter, verbatim. */
  body: string
}

/** The order the tool writes its own keys in. */
export const HEADER_KEYS = [
  "scope",
  "topic",
  "kind",
  "status",
  "expires",
  "summary",
  "created",
  "updated",
  "source",
] as const

const KEY_LINE = /^([A-Za-z0-9][\w.-]*):(?:[ \t]+(.*))?[ \t]*$/
const BLOCK_SCALAR = /^[|>][+-]?\d*$/
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/

function lineKey(line: string): { key: string; raw: string } | null {
  const match = KEY_LINE.exec(line)
  return match ? { key: match[1], raw: match[2] ?? "" } : null
}

/** The scalar after `key:` as text; undefined for an empty value. */
export function decodeScalar(raw: string): string | undefined {
  let value = raw.trim()
  if (value === "") return undefined
  if (value.startsWith('"')) {
    // A double-quoted scalar is JSON; a comment may follow it on the line.
    const quoted = /^"(?:[^"\\]|\\.)*"/.exec(value)?.[0]
    if (quoted !== undefined) {
      try {
        const parsed: unknown = JSON.parse(quoted)
        if (typeof parsed === "string") return parsed === "" ? undefined : parsed
      } catch {
        // fall through to the stripped form
      }
    }
    const stripped = value.slice(1, value.endsWith('"') ? -1 : undefined).replace(/[ \t]+#.*$/, "").trimEnd()
    return stripped === "" ? undefined : stripped
  }
  if (value.startsWith("'")) {
    // The scalar ends at a quote that is not doubled; what follows it is a
    // comment or junk, not the value.
    let end = -1
    for (let at = 1; at < value.length; at++) {
      if (value[at] !== "'") continue
      if (value[at + 1] === "'") {
        at++
        continue
      }
      end = at
      break
    }
    const stripped = (end < 0 ? value.slice(1) : value.slice(1, end)).replaceAll("''", "'")
    return stripped === "" ? undefined : stripped
  }
  value = value.replace(/[ \t]+#.*$/, "").trimEnd()
  return value === "" ? undefined : value
}

/** A value as the tool writes it: bare when it is a plain token, a JSON
 * string (also a valid YAML double-quoted scalar) otherwise. */
export function encodeScalar(value: string): string {
  return PLAIN.test(value) ? value : JSON.stringify(value)
}

export function getHeader(header: Header, key: string): string | undefined {
  const at = header.index.get(key)
  if (at === undefined) return undefined
  const parsed = lineKey(header.lines[at])
  return parsed ? decodeScalar(parsed.raw) : undefined
}

/** Replaces the key's line in place, adds a key at its place in the tool's
 * order, or removes the key when the value is null. */
export function setHeader(header: Header, key: string, value: string | null): void {
  const at = header.index.get(key)
  if (value === null) {
    if (at !== undefined) {
      header.lines.splice(at, 1)
      reindex(header)
    }
    return
  }
  const line = `${key}: ${encodeScalar(value)}`
  if (at !== undefined) {
    header.lines[at] = line
    return
  }
  // A new key goes before the first line that holds a key coming later in
  // the tool's order, so the tool's keys read in order even when added over
  // time; comments and unknown keys keep their place.
  const rank = (HEADER_KEYS as readonly string[]).indexOf(key)
  let before = -1
  if (rank >= 0) {
    for (const later of HEADER_KEYS.slice(rank + 1)) {
      const laterAt = header.index.get(later)
      if (laterAt !== undefined && (before < 0 || laterAt < before)) before = laterAt
    }
  }
  if (before < 0) {
    header.index.set(key, header.lines.length)
    header.lines.push(line)
  } else {
    header.lines.splice(before, 0, line)
    reindex(header)
  }
}

/** A fresh header with the given fields in the tool's order; undefined
 * fields are left out. */
export function createHeader(fields: Record<string, string | undefined>): Header {
  const header: Header = { lines: [], index: new Map() }
  for (const key of HEADER_KEYS) {
    const value = fields[key]
    if (value !== undefined) {
      header.index.set(key, header.lines.length)
      header.lines.push(`${key}: ${encodeScalar(value)}`)
    }
  }
  return header
}

function reindex(header: Header): void {
  header.index.clear()
  header.lines.forEach((line, at) => {
    const parsed = lineKey(line)
    if (parsed && !header.index.has(parsed.key)) header.index.set(parsed.key, at)
  })
}

export function parseDocument(text: string): Document {
  const normalized = text.replaceAll("\r\n", "\n")
  const opening = normalized.startsWith("---\n") ? 4 : normalized === "---" ? 3 : 0
  if (opening === 0) return { header: null, headerProblem: null, body: normalized }

  const lines = normalized.slice(opening).split("\n")
  const closing = lines.findIndex((line) => line === "---")
  if (closing < 0) {
    return { header: null, headerProblem: "the opening `---` has no closing `---`", body: normalized }
  }

  const header: Header = { lines: lines.slice(0, closing), index: new Map() }
  reindex(header)
  for (const line of header.lines) {
    const parsed = lineKey(line)
    if (parsed && BLOCK_SCALAR.test(parsed.raw.trim())) {
      return {
        header: null,
        headerProblem: "a block scalar (`|` or `>`) in the header is not supported; keep values on one line",
        body: normalized,
      }
    }
  }
  return { header, headerProblem: null, body: lines.slice(closing + 1).join("\n") }
}

export function serializeDocument(doc: Document): string {
  if (doc.header === null) return doc.body
  const lines = doc.header.lines.length > 0 ? `${doc.header.lines.join("\n")}\n` : ""
  return `---\n${lines}---\n${doc.body}`
}
