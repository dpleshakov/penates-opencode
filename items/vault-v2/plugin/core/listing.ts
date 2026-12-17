/**
 * The vault's own listing: what pockets a root holds and what topics a
 * pocket holds, exactly as the views read them. `Vault` shows them and the
 * migration's verify checks them — one definition, so the two cannot drift.
 */

import type { Dirent } from "node:fs"
import { readdir } from "node:fs/promises"
import { join } from "node:path"

import { analyzeTopic, type TopicInfo } from "./document.ts"
import { isMissing, readText } from "./fs.ts"
import { nameProblem } from "./text.ts"

/** Every pocket at the root, by name: directories whose names the tool
 * accepts, sorted. A missing root holds no pockets. */
export async function listPocketsAt(root: string): Promise<string[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
  return entries
    .filter((entry) => entry.isDirectory() && nameProblem(entry.name) === null)
    .map((entry) => entry.name)
    .sort()
}

/** Every topic of one pocket: every markdown file is a topic, whatever a
 * hand named it; a file that vanishes between listing and reading is
 * dropped. */
export async function readTopicsAt(root: string, pocket: string): Promise<TopicInfo[]> {
  const dir = join(root, pocket)
  const entries = await readdir(dir, { withFileTypes: true })
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.length > 3 && entry.name.endsWith(".md"))
    .map((entry) => entry.name.slice(0, -3))
    .sort()
  const topics = await Promise.all(
    names.map(async (name) => {
      const path = join(dir, `${name}.md`)
      const text = await readText(path)
      return text === null ? null : analyzeTopic(pocket, name, path, text)
    }),
  )
  return topics.filter((topic): topic is TopicInfo => topic !== null)
}
