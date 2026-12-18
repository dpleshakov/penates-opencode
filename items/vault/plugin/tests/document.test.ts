import assert from "node:assert/strict"
import { test } from "node:test"

import { analyzeTopic, appendEntry, entryDate, firstProseLine, parseBody, toEntry, type Entry } from "../core/document.ts"

const BODY = [
  "# peer-chat",
  "",
  "Core prose above the events, on two lines",
  "that belong to one paragraph.",
  "",
  "## Events",
  "",
  "- 2026-10-27 First entry that",
  "  wraps onto a line of its own.",
  "",
  "- 2026-11-28 Second entry",
  "  - a nested bullet stays",
  "",
  "* 2026-12-08 Third entry, bullet spelled differently",
  "",
  "",
].join("\n")

test("dated lines split the body into a core and entries", () => {
  const { core, entries } = parseBody(BODY)
  assert.equal(core, "# peer-chat\n\nCore prose above the events, on two lines\nthat belong to one paragraph.\n\n## Events")
  assert.equal(entries.length, 3)
  assert.deepEqual(entries[0], { date: "2026-10-27", lines: ["First entry that", "wraps onto a line of its own."] })
  assert.deepEqual(entries[1], { date: "2026-11-28", lines: ["Second entry", "- a nested bullet stays"] })
  assert.deepEqual(entries[2].lines, ["Third entry, bullet spelled differently"])
})

test("a line that merely starts with digits is not an entry", () => {
  assert.equal(entryDate("2026-11-10. Implemented on backlog-fixes"), null)
  assert.equal(entryDate("2026-13-45 an impossible date"), null)
  assert.equal(entryDate("  - 2026-12-01 indented, so inside a list or code"), null)
  assert.equal(entryDate("20261214 no separators"), null)
  assert.equal(entryDate("2026-12-14"), "2026-12-14")
  assert.equal(entryDate("- 2026-12-14 text"), "2026-12-14")
  const { core, entries } = parseBody("2026-11-10. Implemented on backlog-fixes.\n\n2026-13-45 not a date either.\n")
  assert.equal(entries.length, 0)
  assert.match(core, /Implemented/)
})

test("a file with no entries is all core; one with no core is all entries", () => {
  assert.deepEqual(parseBody("# Title\n\nProse only.\n"), { core: "# Title\n\nProse only.", entries: [] })
  assert.deepEqual(parseBody("- 2026-12-14 alone\n"), { core: "", entries: [{ date: "2026-12-14", lines: ["alone"] }] })
})

test("the text of a write becomes an entry; a leading date is honored", () => {
  assert.deepEqual(toEntry("The loop was diagnosed and fixed.", "2026-12-14"), {
    date: "2026-12-14",
    lines: ["The loop was diagnosed and fixed."],
  })
  assert.deepEqual(toEntry("2026-12-10 Backfilled: the release shipped.", "2026-12-14"), {
    date: "2026-12-10",
    lines: ["Backfilled: the release shipped."],
  })
  assert.deepEqual(toEntry("- 2026-12-10\nText that starts on the next line.", "2026-12-14"), {
    date: "2026-12-10",
    lines: ["", "Text that starts on the next line."],
  })
  assert.deepEqual(toEntry("First line\r\nsecond line  \n\nthird   ", "2026-12-14"), {
    date: "2026-12-14",
    lines: ["First line", "second line", "", "third"],
  })
  assert.equal(toEntry("- 2026-12-14", "2026-12-14"), null)
  assert.equal(toEntry("2026-13-45 an impossible date is kept as text", "2026-12-14")?.lines[0], "2026-13-45 an impossible date is kept as text")
})

test("an entry joins a list tightly and stands apart from prose", () => {
  const entry: Entry = { date: "2026-12-14", lines: ["new entry", "continued"] }
  assert.equal(appendEntry("\n", entry), "\n- 2026-12-14 new entry\n  continued\n")
  assert.equal(appendEntry("", entry), "- 2026-12-14 new entry\n  continued\n")
  assert.equal(appendEntry("\n# Title\n\nProse.\n", entry), "\n# Title\n\nProse.\n\n- 2026-12-14 new entry\n  continued\n")
  assert.equal(appendEntry("\n## Events\n", entry), "\n## Events\n\n- 2026-12-14 new entry\n  continued\n")
  assert.equal(appendEntry("\n- 2026-12-13 old\n", entry), "\n- 2026-12-13 old\n- 2026-12-14 new entry\n  continued\n")
  assert.equal(
    appendEntry("\n- 2026-12-13 old\n  its continuation\n\n\n", entry),
    "\n- 2026-12-13 old\n  its continuation\n- 2026-12-14 new entry\n  continued\n",
  )
  assert.equal(appendEntry("\n  \n", entry), "\n  \n- 2026-12-14 new entry\n  continued\n")
})

test("an entry with a blank line keeps it, and the entry reads back whole", () => {
  const entry: Entry = { date: "2026-12-14", lines: ["first paragraph", "", "second paragraph"] }
  const body = appendEntry("\n", entry)
  assert.equal(body, "\n- 2026-12-14 first paragraph\n\n  second paragraph\n")
  assert.deepEqual(parseBody(body).entries, [entry])
})

test("the summary stand-in is the first line of prose, not a heading or a marker", () => {
  assert.equal(firstProseLine("# gh token rotation\n\nThe read-only token was issued\non two lines.\n"), "The read-only token was issued")
  assert.equal(firstProseLine("# Title\n\n- a bullet is prose too\n"), "a bullet is prose too")
  assert.equal(firstProseLine("# Title only\n"), undefined)
})

test("a topic file is read whole: header fields, stand-in, core and entries", () => {
  const text = [
    "---",
    "scope: global",
    "topic: vault-scheme",
    "kind: memory",
    "expires: 2027-03-13",
    "# a note the owner left",
    "mood: blue",
    "---",
    "",
    ...BODY.split("\n"),
  ].join("\n")
  const topic = analyzeTopic("global", "vault-scheme", "/vault/global/vault-scheme.md", text)
  assert.equal(topic.kind, "memory")
  assert.equal(topic.expires, "2027-03-13")
  assert.equal(topic.status, undefined)
  assert.equal(topic.summary, undefined)
  assert.equal(topic.summaryText, "Core prose above the events, on two lines")
  assert.equal(topic.entries.length, 3)
  assert.equal(topic.doc.headerProblem, null)
  assert.deepEqual(topic.doc.header?.lines, [
    "scope: global",
    "topic: vault-scheme",
    "kind: memory",
    "expires: 2027-03-13",
    "# a note the owner left",
    "mood: blue",
  ])
})

test("a summary in the header wins over the stand-in; a header-less file is adopted as is", () => {
  const withSummary = analyzeTopic("p", "t", "/p/t.md", '---\nsummary: "What the file knows"\n---\n\n# Title\n\nFirst prose.\n')
  assert.equal(withSummary.summaryText, "What the file knows")
  const bare = analyzeTopic("p", "t", "/p/t.md", "# Title\n\n- 2026-12-14 an entry\n")
  assert.equal(bare.kind, undefined)
  assert.equal(bare.doc.header, null)
  assert.equal(bare.summaryText, "an entry")
})
