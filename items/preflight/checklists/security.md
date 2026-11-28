# Security checklist

## 1. Personal and sensitive data (BLOCKING)

Scan every changed line for:
- Hardcoded credentials: passwords, API keys, tokens, connection strings with auth info
- Personal information: real names, email addresses, phone numbers, physical addresses,
  usernames, account IDs
- Internal hostnames, IP addresses, or URLs that expose infrastructure details
- Comments or string literals containing personal context, notes-to-self, or references
  to specific people
- AI assistant artifacts: conversation IDs, prompt fragments, or any text that looks
  like it leaked from an AI chat session
- File paths containing real usernames (e.g. `C:\Users\jsmith\...`, `/home/jsmith/...`)

The bullets above are categories, not an exhaustive list — finish the sweep by reading
the diff as text for anything else that names or exposes a person, machine, account, or
internal system.

Any finding here is blocking. Suggest a concrete fix for each (environment variable,
config file, placeholder, etc.).

## 2. Injection and unsafe input

- SQL injection, command injection, path traversal, unsafe deserialization
- Input validation on trust boundaries (user input, network data, file contents, env
  vars)
- Untrusted data interpolated into queries, shell commands, file paths, HTML, or
  eval-like constructs

## 3. Authentication and authorization

- New endpoints, handlers, or commands: is authentication required where it should be?
- Authorization checks present and not bypassable (e.g. object-level access checks, not
  just route-level)
- Session/token handling: expiry, invalidation, no tokens in URLs

## 4. Cryptography

- No custom crypto; standard library or well-known primitives only
- No weak algorithms (MD5/SHA1 for security purposes, ECB mode, hardcoded IVs/salts)
- Keys and salts not hardcoded

## 5. Information exposure

- No secrets or tokens written to logs
- User-facing error messages free of internal details (stack traces, paths, SQL,
  versions)
- Debug endpoints or verbose modes not left enabled

## 6. Publication judgment (usually WARNING)

Things that are not secrets and expose no one — yet are not said in public. The test:
read each changed line as if it would be read aloud to an audience containing your
colleagues, your client, and your future employer. Flag what would make the author
wince.

Typical shapes: frustrated or profanity-laced comments; apologetic or confessional ones
("sorry, this is ugly"); jokes and memes; remarks about colleagues, customers, or
management; references to internal discussions or conflicts; honest commitments the
author may not want on record ("temporary workaround until Q3"); unprofessional names
in fixtures or test data; code visibly copied from an external source, flagged for a
license/attribution decision.

Boundary with §1: facts and exposure — anything identifying a person, machine, account,
or internal system, or leaking AI-session content — belong to §1 and are blocking.
This section judges tone and audience fitness only; report each line once, not twice.

Findings here default to warning; escalate to blocking only when §1 applies. In the
`fix` field, name the author's decision — delete, reword, or keep — rather than ready
edit text: this category gets no mechanical fixes, and `--fix` skips it unless the user
rephrased a specific finding explicitly.
