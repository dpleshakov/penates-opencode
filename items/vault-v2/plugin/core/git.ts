/**
 * Where a directory belongs: the path in canonical form, the git root it
 * sits under, and the repository's remote. Git here is a label — for the
 * pocket hint and the root record — never an identity.
 */

import { execFile } from "node:child_process"
import { readFileSync } from "node:fs"
import { realpath } from "node:fs/promises"
import { resolve } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

function readProcVersion(): string | null {
  try {
    return readFileSync("/proc/version", "utf8")
  } catch {
    return null
  }
}

/** Whether this process runs under WSL; the reader is injectable for tests. */
export function detectWsl(read: () => string | null = readProcVersion): boolean {
  const version = read()
  return version !== null && version.toLowerCase().includes("microsoft")
}

/**
 * Canonical native form of a path: POSIX on unix, drive form on Windows.
 * Under WSL, Windows spellings of the same folder map onto the mounts.
 */
export function canon(raw: string, options: { home: string; wsl: boolean }): string {
  let s = raw.trim()
  if (s === "~" || s.startsWith("~/")) s = options.home + s.slice(1)
  s = s.replaceAll("\\", "/")
  if (options.wsl) {
    s = s.replace(/^\/\/wsl(?:\.localhost|\$)\/[^/]+/, "") || "/"
    s = s.replace(/^([A-Za-z]):\//, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`)
  }
  s = s.replaceAll(/\/{2,}/g, "/")
  if (s.length > 1) s = s.replace(/\/+$/, "") || "/"
  return s
}

async function git(args: string[], cwd: string): Promise<string | null> {
  try {
    const { stdout } = await run("git", args, { cwd, timeout: 10_000, maxBuffer: 1 << 20 })
    return stdout.trim() || null
  } catch {
    return null
  }
}

/**
 * The root of the git checkout the directory belongs to, or null outside
 * git. A linked worktree maps to its main checkout, so both spellings of
 * one repository weigh the same. The result is a real path.
 */
export async function gitRoot(directory: string, options: { home: string; wsl: boolean }): Promise<string | null> {
  const cwd = resolve(canon(directory, options))
  const top = await git(["rev-parse", "--show-toplevel"], cwd)
  if (top === null) return null
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd)
  const gitdir = await git(["rev-parse", "--path-format=absolute", "--git-dir"], cwd)
  let root = top
  if (common !== null && gitdir !== null) {
    const commonPath = canon(common, options)
    if (canon(gitdir, options) !== commonPath && commonPath.endsWith("/.git")) root = commonPath.slice(0, -"/.git".length)
  }
  const canonical = canon(root, options)
  try {
    return await realpath(canonical)
  } catch {
    return canonical
  }
}

/**
 * The folder itself in canonical real form — the root of a directory
 * outside git, so plain folders get their pocket hint too.
 */
export async function folderRoot(directory: string, options: { home: string; wsl: boolean }): Promise<string> {
  const canonical = resolve(canon(directory, options))
  try {
    return await realpath(canonical)
  } catch {
    return canonical
  }
}

/** The comparable form of a remote URL: no scheme, no userinfo, no `.git`
 * suffix, no query or fragment, lowercased — credentials never reach the
 * vault, and a token in a query (`…r.git?token=…`) must not either. */
export function normalizeRemote(url: string): string {
  let s = url.trim()
  s = s.replace(/[?#].*$/, "")
  s = s.replace(/\.git$/, "")
  s = s.replace(/^[a-zA-Z][\w+.-]*:\/\//, "")
  s = s.replace(/^[^/@]+@/, "")
  s = s.replace(/^[^/:@]+:/, (host) => `${host.slice(0, -1)}/`)
  return s.toLowerCase()
}

/**
 * The remote of the repository the directory belongs to, in comparable
 * form; null outside git or when no remote is configured. The first remote
 * stands in when there is no origin.
 */
export async function gitRemote(directory: string, options: { home: string; wsl: boolean }): Promise<string | null> {
  const cwd = resolve(canon(directory, options))
  const origin = await git(["remote", "get-url", "origin"], cwd)
  if (origin !== null) return normalizeRemote(origin)
  const names = await git(["remote"], cwd)
  const first = names?.split("\n").map((name) => name.trim()).find((name) => name !== "")
  if (first === undefined) return null
  const url = await git(["remote", "get-url", first], cwd)
  return url === null ? null : normalizeRemote(url)
}
