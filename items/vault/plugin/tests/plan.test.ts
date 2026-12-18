import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import path from "node:path"

import { PLAN_FILE_BAN, PLAN_FILE_BAN_REPLACEMENT, PLAN_VAULT_APPENDIX, allowVaultMemory } from "../plan.ts"

// The built-in instruction as opencode.plan builds it: the ban sentence sits
// in the `selected` text, between the plan-directory rule and the mode note.
const BUILTIN_SHAPED = `You are in Plan mode. Discuss the plan with the user directly in the conversation. Do not create or update plan files unless the user explicitly asks you to; when they do, write them only in:
/home/u/.opencode/plan

Do not modify any other files or ask a subagent to do so.

You remain in Plan mode until the user switches agents. If the user asks you to implement changes, do not do so. Tell them they need to switch agents.`

test("the ban sentence is found and replaced in place: the wall stays, the vault is carved out", () => {
  const result = allowVaultMemory(BUILTIN_SHAPED)
  assert.equal(result.replaced, true)
  assert.ok(result.text.includes(PLAN_FILE_BAN_REPLACEMENT), "the replacement text is in place")
  // The ban constant ends with a period, the replacement keeps the ban with a
  // semicolon — so the bare sentence must be gone, not just preceded.
  assert.ok(!result.text.includes(PLAN_FILE_BAN), "the bare ban sentence is gone")
  // Everything around the sentence survives untouched.
  assert.ok(result.text.includes("write them only in:\n/home/u/.opencode/plan"))
  assert.ok(result.text.includes("You remain in Plan mode until the user switches agents."))
})

test("only the first occurrence is replaced — the patch is a point edit", () => {
  const result = allowVaultMemory(`${PLAN_FILE_BAN}\n\n${PLAN_FILE_BAN}`)
  assert.equal(result.replaced, true)
  assert.ok(result.text.startsWith(PLAN_FILE_BAN_REPLACEMENT))
  assert.ok(result.text.endsWith(`\n\n${PLAN_FILE_BAN}`), "the second occurrence is left alone")
})

test("without the ban sentence the appendix joins the text and the fallback is reported", () => {
  const result = allowVaultMemory("Plan mode, rewritten upstream: keep to the plan directory.")
  assert.equal(result.replaced, false)
  assert.equal(
    result.text,
    "Plan mode, rewritten upstream: keep to the plan directory.\n\n" + PLAN_VAULT_APPENDIX,
  )
})

test("an empty instruction comes out as the appendix alone", () => {
  assert.deepEqual(allowVaultMemory(""), { text: PLAN_VAULT_APPENDIX, replaced: false })
  assert.deepEqual(allowVaultMemory("   \n\t"), { text: PLAN_VAULT_APPENDIX, replaced: false })
})

test("trailing whitespace is trimmed before the appendix joins — no stray blank gap", () => {
  const result = allowVaultMemory("Upstream text.\n\n\n")
  assert.equal(result.text, "Upstream text.\n\n" + PLAN_VAULT_APPENDIX)
})

test("the texts say what the brief says: vault writes are not file modifications and stay allowed", () => {
  for (const text of [PLAN_FILE_BAN_REPLACEMENT, PLAN_VAULT_APPENDIX]) {
    assert.match(text, /vault tools/)
    assert.match(text, /not a file modification/)
    assert.match(text, /remains allowed/)
  }
})

test("the opencode checkout still carries the ban sentence and the struct assignment", (t) => {
  const checkout = process.env.OPENCODE_CHECKOUT
  if (!checkout) return t.skip("set OPENCODE_CHECKOUT to an opencode checkout to pin the built-in instruction")
  const source = readFileSync(path.join(checkout, "packages/core/src/plugin/plan.ts"), "utf8")
  assert.ok(
    source.includes(PLAN_FILE_BAN),
    "the built-in plan instruction changed upstream: revisit PLAN_FILE_BAN, PLAN_FILE_BAN_REPLACEMENT and the pinning tests",
  )
  // The transform edits the already-assigned text, which only works while
  // opencode.plan assigns the instructions struct wholesale.
  assert.match(
    source,
    /instructions = \{ selected: selected\(directory\), unselected \}/,
    "opencode.plan no longer assigns the instructions struct; re-check the transform in index.ts",
  )
})
