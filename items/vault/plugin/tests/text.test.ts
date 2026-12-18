import assert from "node:assert/strict"
import { test } from "node:test"

import { closestNames, dateProblem, inspectText, isKind, isStatus, nameProblem } from "../core/text.ts"

test("a name is one filename-safe path component", () => {
  // The Cyrillic name sits in escapes, so the sources carry no raw
  // non-English letters; the letter check runs on real Cyrillic all the same.
  const cyrillic = "\u041f\u0440\u043e\u0435\u043a\u0442-1"
  for (const name of ["global", "penates", "personal_penates-opencode", ".config_opencode", "a.b", "x_1", cyrillic]) {
    assert.equal(nameProblem(name), null, name)
  }
  const refused: Array<[string, RegExp]> = [
    ["", /empty/],
    ["x".repeat(129), /longer than 128/],
    ["/", /only letters/],
    ["a/b", /only letters/],
    ["a\\b", /only letters/],
    ["a b", /only letters/],
    ["a\u0000b", /only letters/],
    ["..", /dots only/],
    ["...", /dots only/],
    ["_", /underscore|dots only/],
    ["_global", /underscore/],
  ]
  for (const [name, why] of refused) assert.match(nameProblem(name) ?? "", why, JSON.stringify(name))
})

test("a name is bounded in bytes too, so no suffix can overflow the filesystem's", () => {
  assert.equal(nameProblem("x".repeat(128)), null)
  assert.match(nameProblem("x".repeat(129)) ?? "", /128 characters/)
  // 73 CJK letters sit within the 128-character limit but count 219 bytes
  // in UTF-8: the byte ceiling refuses them before any directory is created.
  assert.match(nameProblem("\u6f22".repeat(73)) ?? "", /218 bytes/)
  assert.equal(nameProblem("\u6f22".repeat(72)), null)
})

test("kinds and statuses are closed lists", () => {
  for (const kind of ["memory", "docs", "todo"]) assert.ok(isKind(kind))
  for (const kind of ["note", "Memory", undefined, 1]) assert.equal(isKind(kind), false)
  assert.ok(isStatus("draft"))
  assert.equal(isStatus("agreed"), false)
})

test("dates are shape-checked and calendar-checked", () => {
  assert.equal(dateProblem("2026-12-14"), null)
  assert.match(dateProblem("2027-02-29") ?? "", /real calendar date/)
  assert.equal(dateProblem("2028-02-29"), null)
  assert.match(dateProblem("2026-13-01") ?? "", /real calendar date/)
  assert.match(dateProblem("2026-12-32") ?? "", /real calendar date/)
  assert.match(dateProblem("2026-12-4") ?? "", /YYYY-MM-DD/)
  assert.match(dateProblem("20261214") ?? "", /YYYY-MM-DD/)
  assert.match(dateProblem("tomorrow") ?? "", /YYYY-MM-DD/)
})

test("secret shapes fire and the finding never carries the value", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhYmMifQ.c2lnbmF0dXJlLWhlcmU"
  const cases: Array<[string, string, string]> = [
    ["ghp_" + "A1b2C3d4E5f6".repeat(3), "known token prefix", "A1b2C3d4E5f6"],
    [`Authorization: Bearer ${jwt}`, "JSON web token", "c2lnbmF0dXJl"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCA\n-----END RSA PRIVATE KEY-----", "private key block", "MIIEowIBAAKCA"],
    ["the password=hunter2secret was rotated", "credential assignment", "hunter2secret"],
    ["curl -H 'Authorization: Bearer AbCdEfGhIjKlMnOpQrStUvWx'", "bearer value", "AbCdEfGhIjKlMnOpQrStUvWx"],
    ["key AbCd1234EfGh5678IjKl9012MnOp3456QrSt arrived", "opaque key", "AbCd1234EfGh5678"],
    ["see token=" + "Zx9Qw8Er7Vt6".repeat(3), "credential assignment", "Zx9Qw8Er7Vt6"],
  ]
  for (const [text, rule, value] of cases) {
    const findings = inspectText("text", text)
    const secret = findings.find((finding) => finding.kind === "secret")
    assert.equal(secret?.detail, rule, text)
    assert.ok(!JSON.stringify(findings).includes(value), `the finding echoes the value of ${rule}`)
  }
})

test("a secret in the summary is reported against the summary", () => {
  const findings = inspectText("summary", "see token=" + "Zx9Qw8Er7Vt6".repeat(3))
  assert.deepEqual(
    findings.map((finding) => [finding.kind, finding.field, finding.detail]),
    [
      ["secret", "summary", "credential assignment"],
      ["secret", "summary", "opaque key"],
    ],
  )
})

test("userinfo in a URL and a Basic auth value fire; their prose neighbours stay quiet", () => {
  const fires: Array<[string, string]> = [
    ["postgres://app:pass@db.internal/paydb", "url userinfo"],
    ["the backup pulled from mysql://root:hunter2@10.0.0.7/app", "url userinfo"],
    ["sent Authorization: Basic dXNlcjpwYXNzX2hlcmU=", "basic auth value"],
  ]
  for (const [text, rule] of fires) {
    const findings = inspectText("text", text)
    const secret = findings.find((finding) => finding.kind === "secret")
    assert.equal(secret?.detail, rule, text)
    assert.ok(!JSON.stringify(findings).includes("@"), `the finding echoes the value of ${rule}`)
  }
  const quiet = [
    "connect to postgres://app@db.internal/db read-only — no password in the address",
    "the dev server answers at https://example.com:8080/status",
    "the header sent Authorization: Basic authentication downstream",
  ]
  for (const text of quiet) assert.deepEqual(inspectText("text", text), [], text)
})

test("a value after an unknown KEY= fires, and keywords fire after an underscore", () => {
  const mixed = "AbCd1234EfGh5678IjKl9012MnOp3456"
  const hex = "0123456789abcdef0123456789abcdef"
  const fires: Array<[string, string]> = [
    ["LOCAL_PROFILE=" + mixed, "opaque key"],
    ["MY_SERVICE_KEY=" + mixed, "credential assignment"],
    ["export SENTRY_KEY=" + mixed, "credential assignment"],
    ["AWS_SECRET_ACCESS_KEY=hunter2secret1", "credential assignment"],
    ["MY_TOKEN=" + "Zx9Qw8Er7Vt6".repeat(3), "credential assignment"],
    ["MY_API_KEY=" + hex, "credential assignment"],
    ["API_KEY=" + hex, "credential assignment"],
    ["x_authorization: basic dXNlcjpwYXNzX2hlcmU=", "basic auth value"],
  ]
  for (const [text, rule] of fires) {
    const findings = inspectText("text", text)
    const secret = findings.find((finding) => finding.kind === "secret")
    assert.equal(secret?.detail, rule, text)
    assert.ok(!JSON.stringify(findings).includes(mixed), `the finding echoes the value of ${rule}`)
  }
  const quiet = [
    "the mytoken=1234567812 assignment is a plain identifier, not a keyword",
    "a commit " + hex + " landed",
    "KEY=" + hex + " is plain hex with no keyword around",
  ]
  for (const text of quiet) assert.deepEqual(inspectText("text", text), [], text)
})

test("a _key name and an upper-case scheme fire; bare key and prose stay quiet", () => {
  const hex = "0123456789abcdef0123456789abcdef"
  const fires: Array<[string, string]> = [
    ["ENCRYPTION_KEY=" + hex, "credential assignment"],
    ["SIGNING_KEY=" + hex, "credential assignment"],
    ["MY_KEY=" + hex, "credential assignment"],
    ["X_AUTHORIZATION: BASIC dXNlcjpwYXNzX2hlcmU=", "basic auth value"],
  ]
  for (const [text, rule] of fires) {
    const findings = inspectText("text", text)
    const secret = findings.find((finding) => finding.kind === "secret")
    assert.equal(secret?.detail, rule, text)
    assert.ok(!JSON.stringify(findings).includes(hex), `the finding echoes the value of ${rule}`)
  }
  const quiet = [
    "sort key: 12345678901",
    "the hotkey=1234567812 binding is not a credential",
    "the header sent Authorization: Basic authentication downstream",
  ]
  for (const text of quiet) assert.deepEqual(inspectText("text", text), [], text)
})

test("prose that merely talks about tokens, hashes and identifiers stays quiet", () => {
  const quiet = [
    "gh token: fine-grained read-only PAT rotating every 90 days; the token exposure ended in the read-only PAT",
    "commit 0c9f5ad67b1c9d3b2a5f4e6d8c7b9a1f3e5d7c9b landed; short 0c9f5ad",
    "the session_v2_instructions_entry_list_input type was renamed",
    "sk-learn models and the task-1234567890123456789012345 list",
    "path /home/user/dev/very/long/directory/name/that/is/over/40/chars long",
    "password: a passphrase has no digits",
    "cookie-based auth; the cookies: recipe lives elsewhere",
  ]
  for (const text of quiet) assert.deepEqual(inspectText("text", text), [], text)
})

test("status words come back as the words, in the order they appear", () => {
  const findings = inspectText("text", "The fix landed, unreleased. As of 2.5.1 it works; WIP on the rest.")
  assert.deepEqual(findings, [{ kind: "status-word", field: "text", detail: "unreleased, as of, wip" }])
  assert.deepEqual(inspectText("text", "The loop was diagnosed and fixed on 2026-11-22."), [])
})

test("the closest names are those within a few edits or sharing the given name", () => {
  const pockets = ["global", "penates", "personal_penates-opencode", "sandbox", "search-yandex-mcp", ".config_opencode"]
  assert.deepEqual(closestNames("Globl", pockets), ["global"])
  assert.deepEqual(closestNames("penats", pockets), ["penates"])
  assert.deepEqual(closestNames("penates-opencode", pockets), ["personal_penates-opencode", "penates"])
  assert.deepEqual(closestNames("personal_penates", pockets), ["personal_penates-opencode", "penates"])
  assert.deepEqual(closestNames("zzzzzzzz", pockets), [])
})
