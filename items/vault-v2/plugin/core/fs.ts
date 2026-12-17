/**
 * File access for the vault: a per-file queue, the lock between processes,
 * and the atomic replace.
 */

import { randomBytes } from "node:crypto"
import { mkdir, open, readFile, rename, rm, stat, utimes } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

const tails = new Map<string, Promise<unknown>>()

/**
 * Runs `task` once every task queued earlier under the same key has settled.
 * The table is shared by the whole process, so two plugin instances writing
 * one file through it never interleave their read-modify-write cycles. It
 * knows nothing of other processes: `withLock` covers those.
 */
export function exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve()
  const run = previous.then(task, task)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key)
  })
  return run
}

export function isMissing(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "ENOENT"
}

function isExists(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "EEXIST"
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface LockOptions {
  /** How long to wait for the lock before giving up, milliseconds. */
  timeoutMs?: number
  /** How often to retry while the lock is held, milliseconds. */
  retryMs?: number
  /** A lock older than this is a dead holder's leftover and is broken, milliseconds. */
  staleMs?: number
}

const LOCK_DEFAULTS = { timeoutMs: 10_000, retryMs: 25, staleMs: 15_000 }

/** The write could not start: another process held the lock for too long. */
export class LockTimeout extends Error {
  constructor(path: string, timeoutMs: number) {
    super(`the lock ${path} stayed held by another writer for ${timeoutMs}ms`)
    this.name = "LockTimeout"
  }
}

/**
 * Runs `task` under a lock file beside the target: two peer-room panes are
 * two processes writing one pocket, and only an exclusive create on the
 * filesystem arbitrates between them. The lock file carries its holder's
 * token; a holder refreshes the file's mtime while its task runs — a long
 * task is alive, not stale — and a lock that still outgrows `staleMs`
 * belongs to a dead holder and is broken. Releasing removes the file only
 * while it still carries our token, so a holder that was broken does not
 * unlink the lock of whoever broke it.
 */
export async function withLock<T>(path: string, task: () => Promise<T>, options: LockOptions = {}): Promise<T> {
  const { timeoutMs, retryMs, staleMs } = { ...LOCK_DEFAULTS, ...options }
  const lock = `${path}.lock`
  const token = `${process.pid} ${randomBytes(6).toString("hex")}`
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const handle = await open(lock, "wx")
      try {
        await handle.writeFile(token, "utf8")
      } finally {
        await handle.close()
      }
      break
    } catch (error) {
      if (!isExists(error)) throw error
    }
    try {
      const info = await stat(lock)
      if (Date.now() - info.mtimeMs > staleMs) {
        await rm(lock, { force: true })
        continue
      }
    } catch {
      continue // the lock vanished — try to take it at once
    }
    if (Date.now() >= deadline) throw new LockTimeout(lock, timeoutMs)
    await sleep(retryMs)
  }
  // The heartbeat fires every third of the stale window and touches the
  // file only while it still carries this holder's token: a lock that was
  // broken belongs to whoever broke it, and their mtime is not ours to
  // keep fresh. A beat is fire-and-forget: whatever fails in it — a read
  // the mount refuses, a file that vanished — says nothing.
  const beat = setInterval(() => {
    void readText(lock)
      .then((held) => {
        if (held === token) return utimes(lock, new Date(), new Date()).catch(() => {})
      })
      .catch(() => {})
  }, staleMs / 3)
  try {
    return await task()
  } finally {
    clearInterval(beat)
    if ((await readText(lock)) === token) await rm(lock, { force: true }).catch(() => {})
  }
}

/**
 * Replaces the file's content in one step: the new content goes to a
 * temporary file beside it, is flushed to disk, and renames over the target.
 * A reader sees either the old or the new content, never a mixture.
 */
export async function writeFileAtomic(path: string, data: string): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`)
  try {
    const handle = await open(temporary, "wx")
    try {
      await handle.writeFile(data, "utf8")
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

/** The file's text, null when it does not exist. */
export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** The path's existence as a file, not a directory; false on any error. */
export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function ensureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
}
