/**
 * One contender for a lock, run as its own process by the two-process
 * mutual-exclusion test. It takes the lock, notes entering and leaving the
 * critical section with the shared clock, and reports through a record
 * file — the test merges the records and checks the sections never
 * overlap. On failure the record carries the error instead.
 *
 * Usage: node lock-child.ts <target> <record> <stale-ms> <timeout-ms>
 */
import { writeFile } from "node:fs/promises"

import { withLock } from "../core/fs.ts"

const [target, record, staleMs, timeoutMs] = process.argv.slice(2)

async function main(): Promise<void> {
  const lines: string[] = []
  await withLock(
    target,
    async () => {
      lines.push(`enter ${Date.now()}`)
      await new Promise((resolve) => setTimeout(resolve, 40))
      lines.push(`exit ${Date.now()}`)
    },
    { staleMs: Number(staleMs), timeoutMs: Number(timeoutMs), retryMs: 5 },
  )
  await writeFile(record, `${lines.join("\n")}\n`)
}

main().catch(async (error: unknown) => {
  await writeFile(record, `${String(error)}\n`)
  process.exit(1)
})
