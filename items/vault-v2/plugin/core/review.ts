/**
 * The mechanical review of the vault: what a machine can see without
 * deciding anything — expired todos, twin pockets, files that disagree with
 * their representation, views grown over the ceilings. It only marks; what
 * to merge, rewrite or delete is the dream's judgment.
 */

import type { TopicInfo } from "./document.ts"
import { entryDate } from "./document.ts"
import type { PocketMeta } from "./pocket.ts"
import { dateProblem } from "./text.ts"
import { POCKET_VIEW_LINES, RECENT_ENTRIES, START_VIEW_LINES, clip, renderPocketView, renderStartView } from "./view.ts"

export type ReviewCode =
  | "expired-todo"
  | "todo-without-expires"
  | "unreadable-expires"
  | "topic-without-summary"
  | "unreadable-header"
  | "undated-entry"
  | "twin-pockets"
  | "view-size"

export interface ReviewFinding {
  code: ReviewCode
  message: string
}

/** One pocket as the review weighs it: its topics, its metadata, and where
 * it lives — the views are rendered from the same data the tools show. */
export interface ReviewPocket {
  pocket: string
  directory: string
  topics: TopicInfo[]
  meta: PocketMeta | null
}

export interface ReviewInput {
  root: string
  pockets: readonly ReviewPocket[]
  today: string
}

/** A continuation line that opens a list item of its own: it reads as an
 * entry but carries no date, so the views fold it into the entry above. */
const UNDATED_LINE = /^[-*][ \t]\S/

function topicFindings(bundle: ReviewPocket, today: string): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (const topic of bundle.topics) {
    const where = `${bundle.pocket}/${topic.topic}`
    if (topic.kind === "todo") {
      if (topic.expires === undefined) findings.push({ code: "todo-without-expires", message: `todo without expires: ${where}` })
      else if (dateProblem(topic.expires) !== null) {
        findings.push({ code: "unreadable-expires", message: `todo with an unreadable expires (${topic.expires}): ${where}` })
      } else if (topic.expires < today) findings.push({ code: "expired-todo", message: `expired todo (${topic.expires}): ${where}` })
    }
    if (topic.summary === undefined) findings.push({ code: "topic-without-summary", message: `topic without a summary: ${where}` })
    if (topic.doc.headerProblem !== null) {
      findings.push({ code: "unreadable-header", message: `no readable header (${topic.doc.headerProblem}): ${where}` })
    } else if (topic.doc.header === null) {
      findings.push({ code: "unreadable-header", message: `no header at all: ${where}` })
    }
    for (const entry of topic.entries) {
      for (const line of entry.lines.slice(1)) {
        // A continuation that carries its own date is misnested, not
        // undated — the fold into the entry above is the view's to show.
        if (!UNDATED_LINE.test(line) || entryDate(line) !== null) continue
        findings.push({ code: "undated-entry", message: `an entry line without a date (${clip(line)}): ${where}` })
      }
    }
  }
  return findings
}

/** Twin pockets: two names for one project waiting to confuse the hint and
 * the search. The remote is exact; the prefix is a mechanical suspicion. */
function twinFindings(pockets: readonly ReviewPocket[]): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (let one = 0; one < pockets.length; one++) {
    for (let two = one + 1; two < pockets.length; two++) {
      const first = pockets[one]
      const second = pockets[two]
      const remote = first.meta?.remote
      if (remote && second.meta?.remote === remote) {
        findings.push({
          code: "twin-pockets",
          message: `twin pockets "${first.pocket}" and "${second.pocket}" share the remote ${remote}`,
        })
        continue
      }
      const [small, large] = first.pocket.length <= second.pocket.length ? [first, second] : [second, first]
      if (large.pocket.startsWith(small.pocket)) {
        findings.push({
          code: "twin-pockets",
          message: `twin pockets: "${small.pocket}" is a name-prefix of "${large.pocket}"`,
        })
      }
    }
  }
  return findings
}

/** The views measured at the settings the tools render them: a pocket view
 * with its recent entries, the start view without them. The hint line a
 * session's directory can add is not in the measure — the review runs
 * without a directory and cannot know it. */
function sizeFindings(input: ReviewInput): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (const bundle of input.pockets) {
    const view = renderPocketView(bundle.pocket, bundle.directory, bundle.topics, input.today, RECENT_ENTRIES)
    const lines = view.split("\n").length
    if (lines > POCKET_VIEW_LINES) {
      findings.push({ code: "view-size", message: `the view of pocket "${bundle.pocket}" is ${lines} lines, over the ${POCKET_VIEW_LINES}-line ceiling` })
    }
  }
  const global = input.pockets.find((bundle) => bundle.pocket === "global")
  if (global) {
    const view = renderStartView(
      input.root,
      input.pockets.map((bundle) => bundle.pocket),
      null,
      renderPocketView("global", global.directory, global.topics, input.today, 0),
    )
    const lines = view.split("\n").length
    if (lines > START_VIEW_LINES) {
      findings.push({ code: "view-size", message: `the start view is ${lines} lines, over the ${START_VIEW_LINES}-line ceiling` })
    }
  }
  return findings
}

/** Every finding a machine can state about the vault, in reading order:
 * the pockets' files first, then the pockets against each other, then the
 * sizes. */
export function reviewFindings(input: ReviewInput): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (const bundle of input.pockets) findings.push(...topicFindings(bundle, input.today))
  findings.push(...twinFindings(input.pockets))
  findings.push(...sizeFindings(input))
  return findings
}

/** ```text
 * review findings:
 * - expired todo (2026-12-01): global/plan
 * ```
 *
 * `review: clean` when there is nothing to mark. */
export function renderReview(findings: readonly ReviewFinding[]): string {
  if (findings.length === 0) return "review: clean"
  return ["review findings:", ...findings.map((finding) => `- ${finding.message}`)].join("\n")
}
