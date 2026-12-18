/**
 * File access for the vault: a per-file queue, the lock between processes,
 * and the atomic replace.
 */

import { randomBytes } from "node:crypto"
import { mkdir, link, open, readFile, rename, rm, stat, utimes } from "node:fs/promises"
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
  /**
   * A lock older than this is a dead holder's leftover and is broken,
   * milliseconds. The default keeps it under the default timeout, so the
   * first waiter does the breaking within its own patience instead of
   * timing out.
   */
  staleMs?: number
}

const LOCK_DEFAULTS = { timeoutMs: 10_000, retryMs: 25, staleMs: 8_000 }

/** The write could not start: another process held the lock for too long. */
export class LockTimeout extends Error {
  constructor(path: string, timeoutMs: number) {
    super(`the lock ${path} stayed held by another writer for ${timeoutMs}ms`)
    this.name = "LockTimeout"
  }
}

/**
 * Runs `task` under a lock file beside the target: two peer-room panes are
 * two processes writing one pocket, and only the filesystem arbitrates
 * between them. The lock file carries its holder's token; a holder
 * refreshes the file's mtime while its task runs — a long task is alive,
 * not stale — and a lock that still outgrows `staleMs` belongs to a dead
 * holder and is broken.
 *
 * Both the break and the release move the file aside under a unique name
 * first, then judge it by its token: the rename lands for exactly one
 * contender, so two waiters that lost their holder together cannot both
 * end up inside, and the holder that was broken finds a foreign token and
 * returns the file instead of unlinking the lock of whoever broke it.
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
      } catch (error) {
        // An empty lock holds the name with no token for anyone to judge:
        // take it back before rethrowing, or it sits there until it goes
        // stale.
        await rm(lock, { force: true }).catch(() => {})
        throw error
      } finally {
        await handle.close()
      }
      break
    } catch (error) {
      if (!isExists(error)) throw error
    }
    const judged = await judgeLock(lock, staleMs)
    if (judged === "broken") continue // we freed the name — take it, whatever the clock says
    // Every waiting turn sleeps: a name that never opens — a dangling
    // symlink reads back as missing forever — would otherwise burn a core
    // for the whole patience. Only a break lets the next turn skip it: the
    // name is ours to take, and a racing release costs the next waiter one
    // retryMs of delay.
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
    await releaseLock(lock, token)
  }
}

/** What one judging turn of the wait loop decided about the lock. */
type Judged =
  /** Somebody holds it, alive or not yet stale: sleep and look again. */
  | "held"
  /** The name is free for the moment: the next turn retries the create. */
  | "vanished"
  /** We broke a provably dead holder's lock: the name is ours to take,
   * whatever the clock says. */
  | "broken"

/** The lock file's token: null when the file is gone, undefined when it
 * cannot be read — the two answers that mean "not judging this file". */
async function readToken(path: string): Promise<string | null | undefined> {
  return readText(path).catch(() => undefined)
}

/**
 * One turn of the wait loop on a lock this process does not hold: judges
 * the holder and breaks the lock when the holder is provably dead.
 */
async function judgeLock(lock: string, staleMs: number): Promise<Judged> {
  // The holder's identity is read before the file's age: judged the other
  // way round, a lock replaced between the two reads would pass its fresh
  // replacement off as the stale file, and the break would hit a living
  // holder. Whatever moved in after the read fails the token check below.
  const seen = await readToken(lock)
  if (seen === null) return "vanished" // gone — the create decides who holds it now
  if (seen === undefined) return "held" // unreadable — wait under the deadline
  let stale: boolean
  try {
    stale = Date.now() - (await stat(lock)).mtimeMs > staleMs
  } catch (error) {
    return isMissing(error) ? "vanished" : "held"
  }
  if (!stale) return "held"
  // The holder looks dead. Move the file aside — only one contender's
  // rename lands — and judge it by the token read at the name: the file we
  // saw goes away for good, anything else is somebody else's and goes back.
  const aside = `${lock}.${process.pid}.${randomBytes(6).toString("hex")}.stale`
  try {
    await rename(lock, aside)
  } catch (error) {
    return isMissing(error) ? "vanished" : "held" // another contender moved it first
  }
  const held = await readToken(aside)
  if (held === seen) {
    await rm(aside, { force: true }).catch(() => {})
    return "broken"
  }
  if (held === null) return "vanished" // nothing to return — the name is free
  await putBack(aside, lock)
  return "held"
}

/**
 * Releases the lock by the same move-aside-and-judge procedure the break
 * uses: the rename decides which contender acts on the name, and the
 * token decides whether the file is ours to remove. The token read before
 * the grab turns the routine release of a broken holder — its lock was
 * taken over while it ran — into a no-op: grabbing first would move the
 * successor's live lock aside and leave the name vacant for a waiter
 * while the file is being judged. What the grab still catches, a holder
 * that was broken between the read and the rename, is judged by token:
 * ours goes away, a foreign file goes back to its name.
 */
async function releaseLock(lock: string, token: string): Promise<void> {
  if ((await readToken(lock)) !== token) return // not ours at the name — nothing to release
  const aside = `${lock}.${process.pid}.${randomBytes(6).toString("hex")}.release`
  try {
    await rename(lock, aside)
  } catch {
    return // gone, or nothing we can take down — either way not ours now
  }
  const held = await readToken(aside)
  if (held === token) {
    await rm(aside, { force: true }).catch(() => {})
    return
  }
  await putBack(aside, lock)
}

/** Returns the file to the name it was moved from without replacing
 * whatever took the name meanwhile: the hard link lands only on a free
 * name, and a refused return bins the file — off its name it is invisible
 * to its holder and serves nobody. */
async function putBack(aside: string, lock: string): Promise<void> {
  try {
    await link(aside, lock)
  } catch (error) {
    if (!isExists(error)) {
      // A filesystem without hard links still gets the file back, at the
      // old cost of replacing whatever took the name meanwhile.
      await rename(aside, lock).catch(() => {})
    }
  }
  await rm(aside, { force: true }).catch(() => {})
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
