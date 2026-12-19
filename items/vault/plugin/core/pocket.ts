/**
 * Pocket-level bookkeeping: the roots the pocket was written from and how
 * often, and the remote its project reports. A hint reads it; nothing in
 * correctness depends on it — except the one rule this module enforces
 * itself: the shared pocket takes no record, and the writer below refuses
 * one loudly.
 */

/** One file per project pocket, beside its topics; the shared pocket takes none. */
export const POCKET_META_FILE = "_pocket.json"

/** The one pocket every project may write into, held by a reserved name —
 * a role, not data. It takes no record: binding evidence is a project
 * pocket's alone. */
export const SHARED_POCKET = "global"

/** Whether the pocket holds the shared role. */
export function isSharedPocket(pocket: string): boolean {
  return pocket === SHARED_POCKET
}

export interface RootWeight {
  /** Distinct days the pocket was written from this root. */
  count: number
  last: string
}

export interface PocketMeta {
  /** The repository remote the pocket's project reports, when it has one. */
  remote?: string
  roots: Record<string, RootWeight>
}

export interface PocketHint {
  pocket: string
  weight: number
}

/** Null when absent or unreadable: scans degrade, they never fail on it. */
export function parsePocketMeta(text: string | null): PocketMeta | null {
  if (text === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const roots = (parsed as { roots?: unknown })?.roots
  if (typeof roots !== "object" || roots === null || Array.isArray(roots)) return null
  const meta: PocketMeta = { roots: {} }
  const remote = (parsed as { remote?: unknown })?.remote
  if (typeof remote === "string") meta.remote = remote
  for (const [root, value] of Object.entries(roots as Record<string, unknown>)) {
    if (typeof value === "object" && value !== null && typeof (value as { count?: unknown }).count === "number") {
      const last = (value as { last?: unknown }).last
      meta.roots[root] = { count: (value as { count: number }).count, last: typeof last === "string" ? last : "" }
    }
  }
  return meta
}

export function serializePocketMeta(meta: PocketMeta): string {
  const roots = Object.keys(meta.roots).sort()
  const ordered: Record<string, RootWeight> = {}
  for (const root of roots) ordered[root] = meta.roots[root]
  const whole = meta.remote === undefined ? { roots: ordered } : { remote: meta.remote, roots: ordered }
  return `${JSON.stringify(whole, null, 2)}\n`
}

/** Records binding evidence for a project pocket: counts the day for the
 * root — a second write the same day changes nothing — and records the
 * remote it reports. Returns the same object when there was nothing to
 * record. The shared pocket is refused loudly: it takes no record, and a
 * stamp that reaches this far is a bug the tests must catch, not a file
 * the vault should carry. */
export function recordRoot(pocket: string, meta: PocketMeta, root: string, today: string, remote?: string | null): PocketMeta {
  if (isSharedPocket(pocket)) {
    throw new Error(`the shared pocket "${SHARED_POCKET}" takes no root record: binding evidence is a project pocket's alone`)
  }
  const weight = meta.roots[root]
  const sameDay = weight !== undefined && weight.last === today
  const remoteSet = remote !== undefined && remote !== null && remote !== meta.remote
  if (sameDay && !remoteSet) return meta
  const roots = { ...meta.roots }
  if (!sameDay) roots[root] = { count: (weight?.count ?? 0) + 1, last: today }
  const next: PocketMeta = { roots }
  if (remote !== undefined && remote !== null) next.remote = remote
  else if (meta.remote !== undefined) next.remote = meta.remote
  return next
}

/** The pocket that was written from this root on the most days; ties go to
 * the name first in alphabetical order. */
export function hintForRoot(pockets: readonly string[], metas: Map<string, PocketMeta | null>, root: string): PocketHint | null {
  let best: PocketHint | null = null
  for (const pocket of pockets) {
    const weight = metas.get(pocket)?.roots[root]?.count ?? 0
    if (weight > 0 && (best === null || weight > best.weight)) best = { pocket, weight }
  }
  return best
}
