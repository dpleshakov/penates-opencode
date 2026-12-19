import assert from "node:assert/strict"
import { test } from "node:test"

import { SHARED_POCKET, isSharedPocket } from "../core/index.ts"
import { recordRoot, type PocketMeta } from "../core/pocket.ts"

test("the shared role is held by the reserved name, and by it alone", () => {
  assert.equal(SHARED_POCKET, "global")
  assert.equal(isSharedPocket("global"), true)
  assert.equal(isSharedPocket("_global"), false)
  assert.equal(isSharedPocket("penates"), false)
})

test("recordRoot refuses the shared pocket: binding evidence is a project pocket's alone", () => {
  const meta: PocketMeta = { roots: {} }
  assert.throws(
    () => recordRoot(SHARED_POCKET, meta, "/anywhere", "2026-12-14", "github.com/u/r"),
    /^Error: the shared pocket "global" takes no root record: binding evidence is a project pocket's alone$/,
  )
})
