import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TestContext } from "node:test"

import { FORMAT_FILE, serializeFormatStamp, Vault, VaultError, type LockOptions, type VaultErrorCode } from "../core/index.ts"

export interface Fixture {
  root: string
  vault: Vault
  /** Moves the clock to a date. */
  setDay: (iso: string) => void
}

export interface FixtureOptions {
  wsl?: boolean
  /** Lock patience small enough for a test to sit through. */
  lock?: LockOptions
}

/** A vault over a fresh temporary root, with a clock the test sets. */
export async function fixture(t: TestContext, options: FixtureOptions = {}): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "vault-core-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = day("2026-12-14")
  const vault = new Vault({ root, now: () => now, wsl: options.wsl ?? false, lock: options.lock })
  return { root, vault, setDay: (iso) => (now = day(iso)) }
}

/** Stamps a hand-assembled root as the current format — what the first
 * write would have done on its own. */
export async function stampRoot(root: string): Promise<void> {
  await writeFile(join(root, FORMAT_FILE), serializeFormatStamp())
}

/** Local noon on the date: no timezone edge at midnight. */
export function day(iso: string): Date {
  const [year, month, date] = iso.split("-").map(Number)
  return new Date(year, month - 1, date, 12)
}

/** Awaits the call's refusal and checks its code and message. */
export async function refusal(promise: Promise<unknown>, code: VaultErrorCode, pattern: RegExp): Promise<VaultError> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof VaultError, `expected a VaultError, got ${String(caught)}`)
  assert.equal(caught.code, code, caught.message)
  assert.match(caught.message, pattern)
  return caught
}
