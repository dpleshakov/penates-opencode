/**
 * The mechanical review of the vault: what a machine can see without
 * deciding anything — expired todos, duplicate pockets, a dead record on
 * the shared pocket, files that disagree with their representation, views
 * grown over the limits. It only marks; what to merge, rewrite or delete
 * is the dream's judgment.
 */

import type { TopicInfo } from "./document.ts"
import { isSharedPocket, POCKET_META_FILE, SHARED_POCKET, type PocketMeta } from "./pocket.ts"
import { dateProblem } from "./text.ts"
import { POCKET_VIEW_LINES, RECENT_ENTRIES, START_VIEW_LINES, renderPocketView, renderStartView } from "./view.ts"

export type ReviewCode =
  | "expired-todo"
  | "todo-without-expires"
  | "unreadable-expires"
  | "topic-without-summary"
  | "unreadable-header"
  | "duplicate-pockets"
  | "dead-record"
  | "view-size"

export interface ReviewFinding {
  code: ReviewCode
  message: string
}

/** One pocket as the review weighs it: its topics, its metadata, and where
 * it lives — the views are rendered from the same data the tools show.
 * `hasRecord` says whether a pocket record file sits in the pocket: the
 * dead-record mark decides on that, not on `meta`, which is null both for
 * an absent record and for one that does not parse. */
export interface ReviewPocket {
  pocket: string
  directory: string
  topics: TopicInfo[]
  meta: PocketMeta | null
  hasRecord: boolean
}

export interface ReviewInput {
  root: string
  pockets: readonly ReviewPocket[]
  today: string
}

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
  }
  return findings
}

/** A pocket record on the shared pocket is a dead file: the role decides,
 * the writer takes no record. The mark is the file's presence, not its
 * parse — a stale, hand-made record may parse to null and would escape a
 * parse-keyed check. Review marks, never deletes. */
function deadRecordFindings(pockets: readonly ReviewPocket[]): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (const bundle of pockets) {
    if (isSharedPocket(bundle.pocket) && bundle.hasRecord) {
      findings.push({
        code: "dead-record",
        message: `the shared pocket "${bundle.pocket}" carries a pocket record (${POCKET_META_FILE}) — a dead file: the shared pocket takes no record, remove it by hand`,
      })
    }
  }
  return findings
}

/** Duplicate pockets: two names for one project waiting to confuse the hint and
 * the search. The remote is exact; the prefix is a mechanical suspicion. The
 * comparison runs over project pockets alone — the shared pocket is every
 * project's, and its remote would pair it with each one here. */
function duplicateFindings(pockets: readonly ReviewPocket[]): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  const project = pockets.filter((bundle) => !isSharedPocket(bundle.pocket))
  for (let one = 0; one < project.length; one++) {
    for (let two = one + 1; two < project.length; two++) {
      const first = project[one]
      const second = project[two]
      const remote = first.meta?.remote
      if (remote && second.meta?.remote === remote) {
        findings.push({
          code: "duplicate-pockets",
          message: `duplicate pockets "${first.pocket}" and "${second.pocket}" share the remote ${remote}`,
        })
        continue
      }
      const [small, large] = first.pocket.length <= second.pocket.length ? [first, second] : [second, first]
      if (large.pocket.startsWith(small.pocket)) {
        findings.push({
          code: "duplicate-pockets",
          message: `duplicate pockets: "${small.pocket}" is a name-prefix of "${large.pocket}"`,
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
    const view = renderPocketView(bundle.pocket, bundle.directory, bundle.topics, input.today, RECENT_ENTRIES, isSharedPocket(bundle.pocket))
    const lines = view.split("\n").length
    if (lines > POCKET_VIEW_LINES) {
      findings.push({ code: "view-size", message: `the view of pocket "${bundle.pocket}" is ${lines} lines, over the ${POCKET_VIEW_LINES}-line limit` })
    }
  }
  const shared = input.pockets.find((bundle) => bundle.pocket === SHARED_POCKET)
  if (shared) {
    const view = renderStartView(
      input.root,
      input.pockets.map((bundle) => bundle.pocket),
      null,
      renderPocketView(SHARED_POCKET, shared.directory, shared.topics, input.today, 0, true),
      SHARED_POCKET,
    )
    const lines = view.split("\n").length
    if (lines > START_VIEW_LINES) {
      findings.push({ code: "view-size", message: `the start view is ${lines} lines, over the ${START_VIEW_LINES}-line limit` })
    }
  }
  return findings
}

/** Every finding a machine can state about the vault, in reading order:
 * the pockets' files first, then a dead record on the shared pocket, then
 * the pockets against each other, then the sizes. */
export function reviewFindings(input: ReviewInput): ReviewFinding[] {
  const findings: ReviewFinding[] = []
  for (const bundle of input.pockets) findings.push(...topicFindings(bundle, input.today))
  findings.push(...deadRecordFindings(input.pockets))
  findings.push(...duplicateFindings(input.pockets))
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
