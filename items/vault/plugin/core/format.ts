/**
 * The vault's format stamp: `_vault.json` at the root carries the layout
 * counter. The counter belongs to the layout, not to the item's version —
 * it moves only when the layout or the meaning of the data moves. A
 * readable stamp decides before anything else: an empty root carrying a
 * foreign stamp is not fresh. An unstamped root with the v1 layout signs
 * counts as format 0; an unreadable stamp counts as unknown, whatever lies
 * beside it. A root that holds nothing while a migration backup sits beside
 * it counts as torn — the last swap died between its two renames. Reading
 * decides; only `fresh` and `current` write.
 */

import type { Dirent } from "node:fs"
import { readdir } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"

import { isFile, isMissing, readText, writeFileAtomic } from "./fs.ts"
import { isDate } from "./text.ts"

/** The stamp file, at the vault root. */
export const FORMAT_FILE = "_vault.json"

/** The format this plugin reads and writes; the first one it ever wrote. */
export const VAULT_FORMAT = 1

/** The v1 registry at the root, and the v1 index in a pocket subdirectory —
 * the two signs that an unstamped root is a v1 vault, not debris. */
const V1_PATHS_FILE = "_paths.json"
const V1_INDEX_FILE = "INDEX.md"

export type FormatState =
  /** No root, or an empty one: writable, and it stamps itself on its first write. */
  | "fresh"
  /** No stamp, v1 signs: format 0, waiting for the migration. */
  | "legacy"
  /** The stamp names this plugin's format. */
  | "current"
  /** The stamp names a format older than this plugin's. */
  | "older"
  /** The stamp names a format newer than this plugin's. */
  | "newer"
  /** Populated, no stamp, no v1 signs — or a stamp that will not read. */
  | "unknown"
  /** The last migration swap died between its two renames: the vault path
   * is missing or empty, and a `<root>.prev-<day>` backup sits beside it. */
  | "torn"

/** What a root reads out as: the state, the number the vault carries, and —
 * torn only — where the backup of the half-done swap sits. */
export interface FormatRead {
  state: FormatState
  /** The stamp's number, 0 for a v1 layout, null when there is none to name. */
  format: number | null
  /** The backup a torn state names: the old layout, whole, one rename away. */
  backup?: string
}

/** The format number out of a stamp's text; null when the text will not
 * read as a stamp — a broken JSON, or a missing, non-integer format. */
export function parseFormatStamp(text: string): number | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const format = (parsed as { format?: unknown } | null)?.format
  return typeof format === "number" && Number.isInteger(format) ? format : null
}

/** The stamp as it lands on disk: one line of JSON, plain enough for a
 * hand to write back — the user's repair of an `unknown` root. Editing an
 * existing stamp is another matter: the `newer` advice forbids it. */
export function serializeFormatStamp(format: number = VAULT_FORMAT): string {
  return `{ "format": ${format} }\n`
}

/** Classifies a root, pure: the stamp's text (null — no stamp file), whether
 * the v1 signs show, whether the root holds anything at all, and — beside an
 * empty or missing root — the migration backup found there. A stamp that
 * reads decides first; torn beats fresh, everything else beats torn. */
export function classifyFormat(stampText: string | null, signs: boolean, populated: boolean, backup: string | null = null): FormatRead {
  if (stampText !== null) {
    const stamp = parseFormatStamp(stampText)
    if (stamp === null) return { state: "unknown", format: null }
    if (stamp < VAULT_FORMAT) return { state: "older", format: stamp }
    if (stamp > VAULT_FORMAT) return { state: "newer", format: stamp }
    return { state: "current", format: stamp }
  }
  if (!populated) {
    return backup === null ? { state: "fresh", format: null } : { state: "torn", format: null, backup }
  }
  return signs ? { state: "legacy", format: 0 } : { state: "unknown", format: null }
}

/** Reads the root and classifies it. A missing root is fresh — unless a
 * migration backup sits beside it, which reads as torn; a root or a stamp
 * that cannot be read at all is unknown — the notice tells the user what to
 * fix, a raw file error would only reach the agent as noise. */
export async function readFormatState(root: string): Promise<FormatRead> {
  let entries: Dirent[]
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (!isMissing(error)) return { state: "unknown", format: null }
    return tornOrFresh(root)
  }
  if (entries.length === 0) return tornOrFresh(root)
  let stampText: string | null
  try {
    stampText = await readText(join(root, FORMAT_FILE))
  } catch {
    return { state: "unknown", format: null }
  }
  // The signs matter only while the stamp is absent; a stamped root skips the walk.
  const signs = stampText === null ? await legacySigns(root, entries) : false
  return classifyFormat(stampText, signs, true)
}

/** Nothing at the vault path: fresh, unless a migration backup sits beside
 * it — then the last swap died between its two renames, and the backup is
 * where the old layout waits. Only a backup the swap itself names trips the
 * gate: `<root>.prev-<day>` with a real day — a hand's `vault.prev-notes`
 * beside the vault is not the mechanism's. */
async function tornOrFresh(root: string): Promise<FormatRead> {
  const at = resolve(root)
  let siblings: Dirent[]
  try {
    siblings = await readdir(dirname(at), { withFileTypes: true })
  } catch {
    return { state: "fresh", format: null }
  }
  const prefix = `${basename(at)}.prev-`
  const backup = siblings.find(
    (entry) => entry.isDirectory() && entry.name.startsWith(prefix) && isDate(entry.name.slice(prefix.length)),
  )
  return backup === undefined ? { state: "fresh", format: null } : { state: "torn", format: null, backup: join(dirname(at), backup.name) }
}

/** Whether the v1 layout shows beside the stamp's absence: the registry at
 * the root, or an INDEX.md inside a first-level pocket. */
async function legacySigns(root: string, entries: Dirent[]): Promise<boolean> {
  if (entries.some((entry) => entry.isFile() && entry.name === V1_PATHS_FILE)) return true
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (await isFile(join(root, entry.name, V1_INDEX_FILE))) return true
  }
  return false
}

/** Stamps the root with the current format. The root must exist: the stamp
 * marks data that is there, it never conjures a vault out of nothing. */
export async function writeFormatStamp(root: string): Promise<void> {
  await writeFileAtomic(join(root, FORMAT_FILE), serializeFormatStamp())
}

/** What is wrong with the format — the same facts the notice and the
 * refusal carry. Only a blocked state reaches here. */
function formatProblem(read: FormatRead): string {
  switch (read.state) {
    case "legacy":
      return `the vault shows a v1 layout — format 0, while this tool writes format ${VAULT_FORMAT}`
    case "older":
      return `the vault carries format ${read.format}, older than this tool's format ${VAULT_FORMAT}`
    case "newer":
      return `the vault carries format ${read.format}, newer than this tool's format ${VAULT_FORMAT}`
    case "torn":
      return `the vault path holds nothing while a migration backup sits at ${read.backup} — a swap died between its two renames`
    default:
      return "the vault root holds files, carries no readable format stamp, and shows no v1 layout either"
  }
}

/** What the agent does about it: tell the user, start nothing, expect
 * nothing to land. The price is the same in every blocked state. The
 * migration advice names the tool: every blocked session sees this notice,
 * and the session may not have loaded the skill. */
function formatAdvice(read: FormatRead): string {
  switch (read.state) {
    case "legacy":
    case "older":
      return `tell the user: migrating to format ${VAULT_FORMAT} runs through the vault.migrate tool, on the user's word only — do not start it yourself; until then nothing from this session reaches memory`
    case "torn":
      return `tell the user: rename the backup back to the vault path by hand — until then nothing from this session reaches memory`
    case "newer":
      return `tell the user: the plugin item needs updating to format ${read.format} — do not edit the stamp by hand; until then nothing from this session reaches memory`
    default:
      return `tell the user: either a ${FORMAT_FILE} stamp belongs at the root, or the root has to be emptied — the user decides; until then nothing from this session reaches memory`
  }
}

/** The notice that replaces the pockets in the start view. */
export function formatNotice(read: FormatRead): string {
  return [`## vault format: ${formatProblem(read)}`, formatAdvice(read)].join("\n")
}

/** The refusal message for a call the format blocks. */
export function formatMessage(read: FormatRead): string {
  return `the vault is locked until its format is current: ${formatProblem(read)}. ${formatAdvice(read)}.`
}
