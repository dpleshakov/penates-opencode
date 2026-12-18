# Secret scan patterns

Run these rg commands over the changed files (pass the file list, or run from the repo root restricted to changed paths). Every match is a lead to investigate
in context — not an automatic finding. Expect false positives (test fixtures, docs examples, placeholders); confirm by reading the surrounding code before
reporting.

```bash
# Generic credential assignments (key/token/password/secret = "...")
rg -i '(api[_-]?key|secret|token|passw(or)?d|credential)\s*[:=]\s*["'\''][^"'\'']{8,}'

# Private key blocks
rg -- '-----BEGIN .*PRIVATE KEY'

# AWS access key IDs
rg 'AKIA[0-9A-Z]{16}'

# JWTs (three base64url segments, first two starting with eyJ)
rg 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.'

# Credentials embedded in URLs (scheme://user:pass@host)
rg '[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@'

# Connection strings with passwords
rg -i '(Password|Pwd)\s*=\s*[^;\s]{4,}'

# Email addresses
rg '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'

# Real user home paths (Windows and Unix)
rg -i '([A-Z]:\\+Users\\+|/home/|/Users/)[a-z0-9._-]{3,}'

# Internal/private network addresses
rg '\b(10\.[0-9]{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}\b'

# Slack/GitHub/OpenAI-style tokens
rg '\b(xox[baprs]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,})\b'
```

The patterns above are the floor, not the ceiling: they catch only what a regex can. After running them, reread the changed lines — and, when gating a commit
range, the commit messages — as text, looking for credential-shaped strings, names, machines, accounts, and endpoints the patterns miss. The semantic
counterpart of this sweep lives in the security checklist.

Also check for AI-session artifacts: conversation IDs, prompt fragments, phrases like "as an AI", "Here is the corrected code" inside comments or string
literals — there is no reliable regex for these; skim the diff for them while reviewing.
