/**
 * The migration's command line: a wrapper over the core, nothing more.
 *
 *   node plugin/migrate.ts [--dry-run] [--root <dir>]   report, or migrate in place
 *   node plugin/migrate.ts --verify <old> <new>         old INDEX lines vs the new vault
 *
 * The root defaults to the plugin's own default — `$VAULT_DIR`, else under
 * the opencode config. Without `--dry-run` the vault is replaced in place:
 * the run builds beside it into `<root>.new`, verifies the build against
 * the plan, and swaps, leaving the old layout beside the vault as
 * `<root>.prev-<day>` — deleting a backup is a hand's job. The source is
 * only ever read: every run hashes it before and after to prove that. The
 * exit code follows the outcome: migrated and dry succeed; refused,
 * stopped and aborted fail.
 */

import { stat } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { Vault, defaultVaultRoot, hashTree, renderMigration, verifyMigration } from "./core/index.ts"

const USAGE = [
  "usage: node plugin/migrate.ts [--dry-run] [--root <dir>]",
  "       node plugin/migrate.ts --verify <old> <new>",
].join("\n")

async function runVerify(oldRoot: string, newRoot: string): Promise<number> {
  const before = await hashTree(oldRoot)
  const result = await verifyMigration(oldRoot, newRoot)
  const after = await hashTree(oldRoot)
  const unchanged = before.digest === after.digest
  const out = [
    "vault migration — verify",
    `old: ${resolve(oldRoot)}  new: ${resolve(newRoot)}`,
    `source hash: ${before.digest} → ${after.digest}${unchanged ? " (unchanged)" : " (CHANGED)"}`,
    `old INDEX lines: ${result.oldLines}; reproduced in the new views: ${result.reproduced}`,
    `new topics: ${result.newTopics}; accounted for by old lines: ${result.accounted}`,
    `bodies byte for byte: ${result.bodies}`,
  ]
  if (result.sourceProblems.length > 0) {
    out.push(`the old vault still has scan problems (${result.sourceProblems.length}):`)
    for (const problem of result.sourceProblems) out.push(`  - ${problem.where} — ${problem.what}`)
  }
  if (result.mismatches.length > 0) {
    out.push(`mismatches (${result.mismatches.length}):`)
    for (const mismatch of result.mismatches) out.push(`  - ${mismatch}`)
    out.push("result: failed")
  } else {
    out.push("mismatches: none", "result: verified")
  }
  console.log(out.join("\n"))
  return result.mismatches.length > 0 || !unchanged ? 1 : 0
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  if (argv[0] === "--verify") {
    const [, oldRoot, newRoot] = argv
    if (oldRoot === undefined || newRoot === undefined || argv.length !== 3) {
      console.error(USAGE)
      return 2
    }
    return runVerify(oldRoot, newRoot)
  }
  let dry = false
  let root: string | undefined
  for (let at = 0; at < argv.length; at++) {
    const argument = argv[at]
    if (argument === "--dry-run") dry = true
    else if (argument === "--root") {
      root = argv[++at]
      if (root === undefined || root === "") {
        console.error(USAGE)
        return 2
      }
    } else {
      console.error(`migrate: unknown argument ${argument}`)
      console.error(USAGE)
      return 2
    }
  }
  const at = root ?? defaultVaultRoot()
  const info = await stat(at).catch(() => null)
  if (info === null || !info.isDirectory()) {
    console.error(`migrate: ${resolve(at)} is not a directory`)
    return 2
  }
  const vault = new Vault({ root: at })
  const outcome = await vault.migrate({ dry })
  console.log(renderMigration(outcome).join("\n"))
  return outcome.kind === "migrated" || outcome.kind === "dry" ? 0 : 1
}

const invoked = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invoked) {
  process.exitCode = await main().catch((error: unknown) => {
    console.error(`migrate: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  })
}
