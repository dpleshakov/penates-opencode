# Finding format

Every finding must be reported in exactly this structure:

```
- severity: blocking | warning | suggestion
  confidence: high | medium | low
  location: <relative/path/to/file>:<line> | commit <short-sha>
  quote: <the relevant line(s), verbatim>
  problem: <one or two sentences — what is wrong and why it matters>
  fix: <concrete suggested change>
```

For a commit-message finding, `commit <short-sha>` takes the place of the file:line pair.

## Severity definitions

- **blocking** — must be fixed before publishing: secrets or personal data in code, exploitable
  security flaws, code that does not compile/parse, bugs causing data loss or corruption,
  broken contracts that crash callers.
- **warning** — should be fixed, but the author may consciously accept the risk: unhandled
  error paths, missing tests for risky logic, stale documentation, incomplete refactors,
  likely-but-unconfirmed logic bugs.
- **suggestion** — improves the code but is not required: naming, structure, minor
  duplication, performance polish.

## Rules for reporting agents

- Treat the changes as headed for a public repository and judge every line against the
  strictest plausible audience — unless instructed otherwise.
- Verify every finding against the actual code before reporting it. If you cannot confirm
  a suspicion by reading the code, and your confidence is low — omit the finding entirely.
- Cite real line numbers from the current state of the file, not from the diff hunk header.
- One finding per distinct problem; do not bundle unrelated issues.
- Only report issues introduced or made worse by the change under review. Pre-existing
  problems in untouched code are out of scope unless they are blocking-severity.
- No formatting nitpicks unless they genuinely hurt readability.
