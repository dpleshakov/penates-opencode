/**
 * Names, dates and the text checks every write passes before it touches the
 * disk. Pure functions: no filesystem, no clock.
 */

/** What a topic file is: its fate, not the act of writing it. */
export const KINDS = ["memory", "docs", "todo"] as const
export type Kind = (typeof KINDS)[number]

/** Marks a topic carries on top of its kind. `draft` is text the user has
 * not agreed to yet; agreeing removes the mark. */
export const STATUSES = ["draft"] as const
export type Status = (typeof STATUSES)[number]

export function isKind(value: unknown): value is Kind {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value)
}

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value)
}

const NAME_MAX = 128
/**
 * The byte ceiling one name must clear with room to spare: the filesystem's
 * 255-byte component ceiling minus the longest tail a name grows — the
 * file lock's move-aside name in fs.ts (`<name>.md.lock.<pid>.<12
 * hex>.release`, 37 bytes over a topic). A name that passes here never
 * dies later on a bare ENAMETOOLONG, with the pocket directory already
 * created — nor leaves a lock file that can no longer be renamed aside,
 * which no waiter could ever break.
 */
const NAME_MAX_BYTES = 218
const NAME_RE = /^[\p{L}\p{N}_.-]+$/u

/**
 * A pocket or topic name is one filename-safe path component: letters,
 * digits, `.`, `-` and `_`. It never starts with `_` — the vault root keeps
 * that namespace for its own files — and is never made of dots alone. A
 * leading `.` is allowed: hidden pockets exist. Returns the reason when the
 * name is refused, null when it passes.
 */
export function nameProblem(name: string): string | null {
  if (name.length === 0) return "the name is empty"
  if (name.length > NAME_MAX) return `the name is longer than ${NAME_MAX} characters`
  if (Buffer.byteLength(name, "utf8") > NAME_MAX_BYTES) return `the name is longer than ${NAME_MAX_BYTES} bytes in UTF-8`
  if (!NAME_RE.test(name)) return "only letters, digits, `.`, `-` and `_` are allowed"
  if (name.startsWith("_")) return "a leading underscore is reserved"
  if (/^\.+$/.test(name)) return "the name is dots only"
  return null
}

export function formatDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0")
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Calendar check for `YYYY-MM-DD`: the shape and a real day. */
export function isDate(value: string): boolean {
  return dateProblem(value) === null
}

export function dateProblem(value: string): string | null {
  const match = DATE_RE.exec(value)
  if (!match) return "a date is written YYYY-MM-DD"
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return "that is not a real calendar date"
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (day > days[month - 1]) return "that is not a real calendar date"
  return null
}

export type TextField = "text" | "summary"
export type FindingKind = "secret" | "status-word"

export interface Finding {
  kind: FindingKind
  field: TextField
  /** What matched: the rule's name, or the status words themselves. Never
   * the matched text of a secret. */
  detail: string
}

interface SecretRule {
  name: string
  pattern: RegExp
}

const SECRET_RULES: readonly SecretRule[] = [
  { name: "private key block", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  {
    name: "known token prefix",
    pattern:
      /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|glrt-[A-Za-z0-9_-]{20,}|sk-(?:ant-|proj-|org-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|ya29\.[0-9A-Za-z_-]{20,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|sbp_[A-Za-z0-9]{20,}|tvly-[A-Za-z0-9_-]{20,}|dop_v1_[a-f0-9]{32}|r8_[A-Za-z0-9]{37}|shpat_[a-f0-9]{32})\b/,
  },
  {
    name: "JSON web token",
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  },
  {
    // The value must be eight characters or more and hold a digit: prose
    // such as "token: fine-grained" has none, a key almost always does.
    // The lookbehind is not a word boundary on purpose: a keyword at the
    // end of a name — MY_TOKEN=, MY_API_KEY= — is the same credential.
    // A name merely ending in `_key` is one too (ENCRYPTION_KEY=), but a
    // bare `key` is not: "sort key: 12345678901" is prose.
    name: "credential assignment",
    pattern:
      /(?<![A-Za-z0-9])(?:api[_-]?key|secret|access[_-]?key|secret[_-]?key|[a-z0-9]+[_-]key|token|password|passwd|pwd|authorization|bearer|cookies?|credentials?|client[_-]?secret|private[_-]?key|refresh[_-]?token)\s*[:=]\s*["']?(?=[^\s"'`,;){]*[0-9])[^\s"'`,;){]{8,}/i,
  },
  { name: "bearer value", pattern: /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i },
  {
    // A URI with userinfo carries the password in the address —
    // `postgres://app:pass@host/db`. The scheme names the service; the
    // part between `://` and the `@` is the credential. A port after the
    // host (`example.com:8080`) has no `@` and stays quiet.
    name: "url userinfo",
    pattern: /\b[a-zA-Z][\w+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/,
  },
  {
    // The value after `Basic ` is base64 of user:password. Real base64
    // mixes letter cases for almost any input, so a plain word after the
    // scheme — "Basic authentication" in prose — stays quiet. A blanket
    // /i flag would blind the value's case lookaheads below, so the
    // scheme's casings are spelled out instead: Title, lower, UPPER.
    name: "basic auth value",
    pattern:
      /(?<![A-Za-z0-9])(?:[Aa]uthorization|AUTHORIZATION)\s*:\s*(?:[Bb]asic|BASIC)\s+(?=[A-Za-z0-9+/_=-]{8})(?=[A-Za-z0-9+/_=-]*[A-Z])(?=[A-Za-z0-9+/_=-]*[a-z])[A-Za-z0-9+/_=-]{8,}/,
  },
  {
    // A long run of key characters mixing upper case, lower case and a
    // digit. Plain hex and long identifiers are excluded by those three
    // requirements: a commit hash or a snake_case name is not a secret.
    // The run may sit straight after `=`: the assignment itself leads a
    // value in, even when the name carries no keyword (MY_SERVICE_KEY=).
    name: "opaque key",
    pattern:
      /(?<![A-Za-z0-9+/_-])(?![0-9a-f]+={0,2}(?![A-Za-z0-9+/_=-]))(?=[A-Za-z0-9+_-]*[A-Z])(?=[A-Za-z0-9+_-]*[a-z])(?=[A-Za-z0-9+_-]*[0-9])[A-Za-z0-9+_-]{32,}={0,2}(?![A-Za-z0-9+/_=-])/,
  },
]

export const STATUS_WORDS: readonly string[] = [
  "unreleased",
  "local-only",
  "as of",
  "currently",
  "for now",
  "not yet",
  "in progress",
  "wip",
  "pending",
  "so far",
  "at the moment",
  "right now",
  "temporarily",
]

const STATUS_RE = new RegExp(`\\b(?:${STATUS_WORDS.join("|")})\\b`, "gi")

/**
 * Looks for secrets and status words in one field of a write. Secrets come
 * back as the rule that fired; status words as the words themselves.
 */
export function inspectText(field: TextField, value: string): Finding[] {
  const findings: Finding[] = []
  for (const rule of SECRET_RULES) {
    if (rule.pattern.test(value)) findings.push({ kind: "secret", field, detail: rule.name })
  }
  const words = new Set<string>()
  for (const match of value.matchAll(STATUS_RE)) words.add(match[0].toLowerCase())
  if (words.size > 0) findings.push({ kind: "status-word", field, detail: [...words].join(", ") })
  return findings
}

function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = current
  }
  return previous[b.length]
}

/**
 * Existing names a mistyped one most likely meant: within a small edit
 * distance, or containing (contained in) the given name. Nearest first; on
 * a tie, a name that extends the given one outranks one it extends.
 */
export function closestNames(given: string, names: readonly string[], limit = 3): string[] {
  const needle = given.toLowerCase()
  const scored: Array<{ name: string; distance: number; extends: boolean }> = []
  for (const name of names) {
    if (name === given) continue
    const hay = name.toLowerCase()
    const related = needle.length >= 4 && hay.length >= 4
    const extendsGiven = related && hay.includes(needle)
    const overlaps = related && (extendsGiven || needle.includes(hay))
    const distance = levenshtein(needle, hay)
    if (overlaps || distance <= Math.max(2, Math.floor(needle.length / 3))) scored.push({ name, distance, extends: extendsGiven })
  }
  scored.sort(
    (a, b) =>
      a.distance - b.distance || Number(b.extends) - Number(a.extends) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  )
  return scored.slice(0, limit).map((score) => score.name)
}
