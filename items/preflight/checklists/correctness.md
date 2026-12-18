# Correctness checklist

## 1. Logic errors

- Inverted or wrong conditions, mixed-up branches
- Off-by-one errors: loop bounds, slicing, inclusive/exclusive ranges
- Wrong argument order in calls (especially same-typed arguments)
- Copy-paste mistakes: a duplicated block where one occurrence wasn't fully adapted
- Operator confusion: `=`/`==`, `&&`/`||`, integer vs float division

## 2. Edge cases and data handling

- Null/None/undefined handling on every new dereference
- Empty collections, empty strings, zero, negative numbers
- Boundary values: first/last element, min/max, overflow
- Unicode, encoding, locale assumptions
- Time: timezones, DST, clock skew, date arithmetic across month/year boundaries

## 3. Error handling

- All error paths covered: no swallowed exceptions, no bare `catch {}` / `except: pass`
- Errors logged or propagated with enough context to debug
- Partial-failure states: what happens if step 2 of 3 fails? Is cleanup/rollback needed?
- Return values and error codes actually checked

## 4. Concurrency

- Shared mutable state accessed without synchronization
- Race conditions: check-then-act, read-modify-write
- Deadlock potential from new lock ordering
- Async correctness: missing awaits, fire-and-forget promises/tasks that can fail silently

## 5. Resources

- Files, connections, locks, subprocesses released on every path (including error paths)
- Unbounded growth: caches, queues, accumulating listeners/handlers

## 6. Syntax plausibility (fallback)

Only relevant if the tooling phase found no project checks to run: read the changed code carefully for syntax-level mistakes — unbalanced brackets, unclosed
strings, undefined identifiers, wrong indentation in indentation-sensitive languages, malformed config syntax (JSON/YAML/TOML).
