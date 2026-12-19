/**
 * The two views a session reads: the start view (the shared pocket and the
 * list of pockets) and the view of one pocket. Both are text with a limit
 * in lines; what the limit cuts is announced, never hidden. The shared
 * pocket is passed in by the callers — the renderers only format it.
 */

import { entryHead, type TopicInfo } from "./document.ts"
import type { PocketHint } from "./pocket.ts"

export interface ViewOptions {
  /** Limit for the whole text, the truncation note included. */
  maxLines?: number
  /** Entries shown per topic, the newest ones; the start view defaults to
   * zero, the pocket view to `RECENT_ENTRIES`. */
  recent?: number
}

export const START_VIEW_LINES = 40
export const POCKET_VIEW_LINES = 200
export const RECENT_ENTRIES = 3

const CLIP = 200

/** One line of at most `max` characters; longer text is cut with an ellipsis. */
export function clip(text: string, max: number = CLIP): string {
  const line = text.trim()
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Most recently updated first; topics without an `updated` date last. */
export function sortTopics(topics: readonly TopicInfo[]): TopicInfo[] {
  return [...topics].sort((a, b) => compare(b.updated ?? "", a.updated ?? "") || compare(a.topic, b.topic))
}

function tags(topic: TopicInfo, today: string): string {
  const parts: string[] = []
  if (topic.kind) parts.push(topic.kind)
  if (topic.status) parts.push(topic.status)
  if (topic.expires) parts.push(topic.expires < today ? `expired ${topic.expires}` : `expires ${topic.expires}`)
  return parts.length > 0 ? ` (${parts.join(", ")})` : ""
}

/**
 * ```text
 * ## pocket "penates" (/path/to/vault/penates) — 19 topics
 * ## shared pocket "global" (/path/to/vault/global) — 19 topics
 * - gh-token-rotation (todo, expires 2027-03-12) — the summary line
 *   - 2026-12-12 the first line of a recent entry
 * ```
 */
export function renderPocketView(
  pocket: string,
  directory: string,
  topics: readonly TopicInfo[],
  today: string,
  recent: number,
  shared: boolean,
): string {
  const count = topics.length === 0 ? "no topics yet" : topics.length === 1 ? "1 topic" : `${topics.length} topics`
  const head = shared ? `## shared pocket "${pocket}"` : `## pocket "${pocket}"`
  const lines = [`${head} (${directory}) — ${count}`]
  for (const topic of sortTopics(topics)) {
    lines.push(`- ${topic.topic}${tags(topic, today)} — ${clip(topic.summaryText ?? "(no summary)")}`)
    // Zero asks for no entries; slice(-0) would return the whole list.
    const shown = recent > 0 ? topic.entries.slice(-recent) : []
    for (const entry of shown) {
      lines.push(`  - ${entry.date} ${clip(entryHead(entry)) || "…"}`)
    }
  }
  return lines.join("\n")
}

/**
 * ```text
 * # Vault (/path/to/vault)
 * pockets: global (shared), penates, sandbox
 * hint: this directory looks like pocket "penates"
 *
 * ## shared pocket "global" (...) — 19 topics
 * ...
 * ```
 *
 * `shared` names the pocket holding the shared role — its entry on the
 * pockets line is marked; null when this vault has none.
 */
export function renderStartView(root: string, pockets: readonly string[], hint: PocketHint | null, globalView: string, shared: string | null): string {
  const named = pockets.map((pocket) => (pocket === shared ? `${pocket} (shared)` : pocket))
  const lines = [`# Vault (${root})`, `pockets: ${named.length > 0 ? named.join(", ") : "none yet"}`]
  if (hint) lines.push(`hint: this directory looks like pocket "${hint.pocket}"`)
  lines.push("", globalView)
  return lines.join("\n")
}

export function fullViewNote(pocket: string, hidden: number): string {
  return `- … ${hidden} more line${hidden === 1 ? "" : "s"} — the full view: vault.read({ pocket: "${pocket}" })`
}

/** Cuts the text to `maxLines` lines and closes it with a note saying how
 * many lines were cut. */
export function limitLines(text: string, maxLines: number, note: (hidden: number) => string): string {
  const lines = text.split("\n")
  if (lines.length <= maxLines) return text
  const kept = lines.slice(0, Math.max(0, maxLines - 1))
  while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop()
  return [...kept, note(lines.length - kept.length)].join("\n")
}
