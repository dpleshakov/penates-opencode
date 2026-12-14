import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createHeader,
  decodeScalar,
  encodeScalar,
  getHeader,
  parseDocument,
  serializeDocument,
  setHeader,
  type Document,
  type Header,
} from "../core/frontmatter.ts"

const fields = {
  scope: "global",
  topic: "vault-scheme",
  kind: "memory",
  status: "draft",
  expires: "2027-03-13",
  summary: 'Core: the design decisions, kept "for future tuning"',
  created: "2026-12-14",
  updated: "2026-12-14",
  source: "ses_d8fbc2593ffem1q5",
}

function document(header: Header | null, body = "\n- 2026-12-14 an entry\n"): Document {
  return { header, headerProblem: null, body }
}

test("a header the tool writes reads back field for field", () => {
  const text = serializeDocument(document(createHeader(fields)))
  const doc = parseDocument(text)
  assert.ok(doc.header)
  assert.equal(doc.headerProblem, null)
  assert.equal(doc.body, "\n- 2026-12-14 an entry\n")
  for (const [key, value] of Object.entries(fields)) assert.equal(getHeader(doc.header, key), value, key)
  assert.equal(
    text,
    [
      "---",
      "scope: global",
      "topic: vault-scheme",
      "kind: memory",
      "status: draft",
      "expires: 2027-03-13",
      'summary: "Core: the design decisions, kept \\"for future tuning\\""',
      "created: 2026-12-14",
      "updated: 2026-12-14",
      "source: ses_d8fbc2593ffem1q5",
      "---",
      "",
      "- 2026-12-14 an entry",
      "",
    ].join("\n"),
  )
})

test("the scalars a hand writes decode like the tool's own", () => {
  assert.equal(decodeScalar("2027-03-12"), "2027-03-12")
  assert.equal(decodeScalar("ses_abc"), "ses_abc")
  assert.equal(decodeScalar('"Core: what the file knows, kept \\"as is\\""'), 'Core: what the file knows, kept "as is"')
  assert.equal(decodeScalar("'it''s one line'"), "it's one line")
  assert.equal(decodeScalar("plain value   # with a comment"), "plain value")
  assert.equal(decodeScalar("C# notes"), "C# notes")
  assert.equal(decodeScalar(""), undefined)
  assert.equal(decodeScalar("   "), undefined)
  assert.equal(encodeScalar("2027-03-13"), "2027-03-13")
  assert.equal(encodeScalar(".config_opencode"), '".config_opencode"')
  assert.equal(encodeScalar("a summary: with a colon"), JSON.stringify("a summary: with a colon"))
})

test("a hand-edited header keeps what the tool does not own", () => {
  const hand = "---\n# owner note\nkind: todo\nexpires: 2027-03-12\ncolor: blue\n\n---\nbody\n"
  const doc = parseDocument(hand)
  assert.ok(doc.header)
  const header = doc.header
  assert.equal(getHeader(header, "expires"), "2027-03-12")
  setHeader(header, "expires", "2027-04-01")
  setHeader(header, "kind", null)
  setHeader(header, "updated", "2026-12-14")
  setHeader(header, "summary", "Rotated")
  assert.equal(
    serializeDocument({ ...doc, header }),
    "---\n# owner note\nexpires: 2027-04-01\ncolor: blue\n\nsummary: Rotated\nupdated: 2026-12-14\n---\nbody\n",
  )
})

test("a broken or empty quoted scalar reads as no value", () => {
  assert.equal(decodeScalar('"'), undefined)
  assert.equal(decodeScalar("'"), undefined)
  assert.equal(decodeScalar('""'), undefined)
  assert.equal(decodeScalar("''"), undefined)
  assert.equal(decodeScalar('"" # a comment'), undefined)
  assert.equal(decodeScalar('"broken # note'), "broken")
  assert.equal(decodeScalar("'' # nothing"), undefined)
})

test("a key added later takes its place in the tool's order", () => {
  const header = createHeader({ created: "2026-12-14", source: "ses_1" })
  setHeader(header, "summary", "S")
  setHeader(header, "kind", "docs")
  setHeader(header, "updated", "2026-12-15")
  assert.deepEqual(header.lines, ["kind: docs", "summary: S", "created: 2026-12-14", "updated: 2026-12-15", "source: ses_1"])
  assert.deepEqual([...header.index], [
    ["kind", 0],
    ["summary", 1],
    ["created", 2],
    ["updated", 3],
    ["source", 4],
  ])
})

test("setting a key twice replaces in place; removing an absent key is a no-op", () => {
  const header = createHeader({ kind: "memory", topic: "a" })
  setHeader(header, "kind", "docs")
  setHeader(header, "kind", "todo")
  setHeader(header, "status", null)
  assert.deepEqual(header.lines, ["topic: a", "kind: todo"])
  assert.deepEqual([...header.index], [["topic", 0], ["kind", 1]])
  setHeader(header, "topic", null)
  assert.deepEqual([...header.index], [["kind", 0]])
})

test("a file without a header is all body", () => {
  const doc = parseDocument("# Title\n\nProse that starts with --- inside a line\n")
  assert.deepEqual(doc, { header: null, headerProblem: null, body: "# Title\n\nProse that starts with --- inside a line\n" })
})

test("a header the tool cannot edit safely is named as such", () => {
  const unterminated = parseDocument("---\nkind: memory\n\nbody without a closing delimiter\n")
  assert.equal(unterminated.header, null)
  assert.match(unterminated.headerProblem ?? "", /no closing/)
  const block = parseDocument("---\nsummary: |\n  first\n  second\n---\nbody\n")
  assert.equal(block.header, null)
  assert.match(block.headerProblem ?? "", /block scalar/)
})

test("CRLF files parse, and serialize back with LF", () => {
  const doc = parseDocument("---\r\nkind: todo\r\nexpires: 2027-01-01\r\n---\r\n\r\n- 2026-12-14 entry\r\n")
  assert.equal(getHeader(doc.header!, "kind"), "todo")
  assert.equal(doc.body, "\n- 2026-12-14 entry\n")
})

test("only the first occurrence of a key counts", () => {
  const doc = parseDocument("---\nkind: memory\nkind: todo\n---\n")
  assert.equal(getHeader(doc.header!, "kind"), "memory")
})
