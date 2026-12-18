/**
 * Text search over the whole vault: every pocket, every topic, in the
 * summary, the undated core and the entries. A hit is one such unit that
 * contains every term of the query, whatever the case.
 */

import { type TopicInfo } from "./document.ts"
import { clip } from "./view.ts"

export interface SearchHit {
  pocket: string
  topic: string
  kind?: string
  /** The entry's date; absent for the summary and the core. */
  date?: string
  /** The first line of the unit that matched. */
  text: string
}

export interface SearchResults {
  query: string
  terms: string[]
  hits: SearchHit[]
  total: number
  truncated: boolean
}

export interface SearchOptions {
  limit?: number
}

export const SEARCH_LIMIT = 50

interface Unit {
  date?: string
  text: string
}

function units(topic: TopicInfo): Unit[] {
  const result: Unit[] = []
  if (topic.summary?.trim()) result.push({ text: topic.summary })
  for (const paragraph of topic.core.split(/\n[ \t]*\n/)) {
    const text = paragraph.trim()
    if (text) result.push({ text })
  }
  for (const entry of topic.entries) result.push({ date: entry.date, text: entry.lines.join("\n").trim() })
  return result
}

export function searchTopics(topics: readonly TopicInfo[], query: string, limit: number): SearchResults {
  const terms = query.trim().toLowerCase().split(/\s+/).filter((term) => term !== "")
  const hits: SearchHit[] = []
  if (terms.length > 0) {
    for (const topic of topics) {
      for (const unit of units(topic)) {
        const haystack = unit.text.toLowerCase()
        if (!terms.every((term) => haystack.includes(term))) continue
        const firstLine = (unit.text.split("\n").find((line) => line.trim() !== "") ?? "").replace(/^#+\s*/, "")
        hits.push({ pocket: topic.pocket, topic: topic.topic, kind: topic.kind, date: unit.date, text: clip(firstLine) })
      }
    }
  }
  return { query, terms, hits: hits.slice(0, limit), total: hits.length, truncated: hits.length > limit }
}

/**
 * ```text
 * 3 hits for "worktree cache" (first 2 shown):
 * - personal_penates-opencode/peer-chat (memory) — ...
 * - global/vault-scheme (memory, 2026-12-14) — ...
 * ```
 */
export function renderSearch(results: SearchResults): string {
  const noun = results.total === 1 ? "hit" : "hits"
  const shown = results.truncated ? ` (first ${results.hits.length} shown)` : ""
  const head = results.total === 0 ? `No hits for "${results.query}".` : `${results.total} ${noun} for "${results.query}"${shown}:`
  const lines = results.hits.map((hit) => {
    const meta = [hit.kind, hit.date].filter((part) => part !== undefined).join(", ")
    return `- ${hit.pocket}/${hit.topic}${meta ? ` (${meta})` : ""} — ${hit.text}`
  })
  return [head, ...lines].join("\n")
}
