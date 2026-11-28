# Quality checklist

## 1. Naming and clarity

- Variables, functions, and classes have clear, descriptive names
- Code is readable without relying on comments to explain intent
- Functions do one thing; no surprise side effects hidden behind an innocent name

## 2. Logging and observability

- Important operations logged with sufficient context to debug in production
- Log levels appropriate: errors at error, routine flow not spamming INFO
- No sensitive data (tokens, passwords, personal data) in log output

## 3. Tests

- New/changed behavior is covered by tests
- Edge cases and failure modes covered, not just the happy path
- Assertions are meaningful — they verify behavior, not just "no exception thrown"
- Tests would actually fail if the code were broken (no tautological asserts, no mocking
  away the thing under test)

## 4. Duplication and reuse

- New code does not reimplement an existing utility/helper from this project — search before
  accepting a new helper as justified
- Near-identical blocks introduced by the change that should be extracted

## 5. Obvious performance issues

- N+1 queries, IO or network calls inside loops
- Repeated expensive computation that could be hoisted or cached
- Loading entire datasets where a filter/limit exists
Only flag clear cases; do not micro-optimize.

## 6. Leftover noise

- Debug prints, dumps, temporary logging
- Commented-out code
- TODO/FIXME added without context or owner
- Unused variables, imports, parameters introduced by the change
