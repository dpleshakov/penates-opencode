#!/usr/bin/env python3
"""Vault resolver for OpenCode persistent project memory.

Subcommands:
  resolve [path]                       print what to read and where to write
  init [path] [--key K] [--member M]   create or link the vault for a project
  review                               list stale entries across all vaults
  dream [--done TEXT]                  print the dream program, or stamp a dream

Vault root: --vault flag, $VAULT_DIR, or ~/.config/opencode/vault (default).
"""

import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

HOME = Path.home()
DEFAULT_VAULT = HOME / ".config/opencode/vault"
INDEX_LIMIT = 200


def detect_wsl():
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8").lower()
    except OSError:
        return False


WSL = detect_wsl()

INDEX_TEMPLATE = """# {key}

One line per event, newest last: `- YYYY-MM-DD what was done or decided — see <topic file>`.
Keep this file under {limit} lines; drop lines whose events turned canonical.

## Entries
"""

GLOBAL_INDEX_TEMPLATE = """# Global memory

Cross-project memory: user preferences, machine notes, tool learnings.
One line per event, newest last: `- YYYY-MM-DD what happened or was learned — see memory/<topic>.md`.

## Entries
"""

DREAM_LOG_TEMPLATE = """# Dreams

One line per dream, newest last: `- YYYY-MM-DD HH:MM — what the dream did`.

## Dreams
"""


def canon(raw):
    """Canonical native form of a path: POSIX on unix, drive form on Windows.
    Under WSL, Windows spellings of the same folder map onto the /mnt mounts."""
    s = raw.strip()
    if s.startswith("~"):
        s = str(HOME) + s[1:]
    s = s.replace("\\", "/")
    if WSL:
        s = re.sub(r"^//wsl(\.localhost|\$)/[^/]+", "", s) or "/"
        s = re.sub(r"^([A-Za-z]):/", lambda m: "/mnt/" + m.group(1).lower() + "/", s)
    s = re.sub(r"/{2,}", "/", s)
    if len(s) > 1:
        s = s.rstrip("/") or "/"
    return s


def git(args, cwd):
    try:
        r = subprocess.run(
            ["git", *args], cwd=cwd, capture_output=True, text=True, timeout=10
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def normalize_remote(url):
    """Comparable form of a remote URL: no scheme, no userinfo (credentials
    must not reach the vault), no .git suffix, lowercased."""
    s = url.strip()
    s = re.sub(r"\.git$", "", s)
    s = re.sub(r"^[a-zA-Z][\w+.-]*://", "", s)
    s = re.sub(r"^[^/@]+@", "", s)
    s = re.sub(r"^[^/]+:", lambda m: m.group(0)[:-1] + "/", s, count=1)
    return s.lower()


def git_root(cwdc):
    """Project root of a git checkout; linked worktrees map to the main checkout."""
    top = git(["rev-parse", "--show-toplevel"], cwdc)
    if top is None:
        return None
    top = canon(top)
    common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwdc)
    gitdir = git(["rev-parse", "--path-format=absolute", "--git-dir"], cwdc)
    if common and gitdir and gitdir != common and common.endswith("/.git"):
        # linked worktree: the vault belongs to the main checkout
        return common[: -len("/.git")]
    return top


def remote_of(root):
    url = git(["remote", "get-url", "origin"], root)
    if url:
        return url
    names = git(["remote"], root)
    if names:
        return git(["remote", "get-url", names.splitlines()[0].strip()], root)
    return None


def registry_file(vault):
    return vault / "_paths.json"


def load_registry(vault):
    f = registry_file(vault)
    if f.exists():
        try:
            reg = json.loads(f.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            sys.exit(f"error: {f} is not valid JSON: {e}")
        if not isinstance(reg, dict):
            sys.exit(f"error: {f} must contain a JSON object")
    else:
        reg = {}
    reg.setdefault("roots", [])
    reg.setdefault("paths", {})
    return reg


def save_registry(vault, reg):
    registry_file(vault).write_text(
        json.dumps(reg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def registered_root(reg, cwdc):
    """Deepest registered ancestor of cwd, or None."""
    p = cwdc
    while True:
        if p in reg["paths"]:
            return p
        if p == "/":
            return None
        p = p.rsplit("/", 1)[0] if "/" in p[1:] else "/"


def key_part(fragment):
    """Filename-safe, deterministic form of a path fragment; Unicode letters
    and digits are kept, separators and punctuation become underscores."""
    return re.sub(r"[^\w.-]", "_", fragment)


def arg_key(value, what):
    """Validated --key/--member argument: one filename-safe component that
    cannot escape the vault root and does not enter the reserved
    underscore-prefixed namespace (_global and company)."""
    k = key_part(value)
    if not k or set(k) <= {"."} or k.startswith("_"):
        raise ValueError(f"--{what} {value!r} is not a usable vault key")
    return k


def derive_key(reg, root):
    """Encode the root path: strip the longest configured root prefix."""
    for r in sorted((canon(x) for x in reg["roots"]), key=len, reverse=True):
        if root == r:
            return key_part(root.rsplit("/", 1)[-1])
        if root.startswith(r + "/"):
            return key_part(root[len(r) + 1 :])
    return key_part(root)


def chain_keys(reg, cwdc, key):
    """Read order, general to specific: _global, registered ancestors, own key."""
    keys = ["_global"]
    for p in sorted(reg["paths"], key=len):
        if cwdc == p or cwdc.startswith(p + "/"):
            k = reg["paths"][p]["key"]
            if k not in keys:
                keys.append(k)
    if key not in keys:
        keys.append(key)
    return keys


def member_for(reg, cwdc, root):
    for p in (cwdc, root):
        entry = reg["paths"].get(p)
        if entry and entry.get("member"):
            return entry["member"]
    return None


@dataclass
class Resolution:
    cwd: str
    root: str
    kind: str  # git | registry | folder
    key: str
    member: str | None
    vault_dir: Path
    found: bool
    chain: list


def resolve(vault, raw_path):
    cwdc = canon(raw_path)
    if not cwdc.startswith("/") and not re.match(r"^[A-Za-z]:/", cwdc):
        cwdc = canon(os.path.join(os.getcwd(), cwdc))
    cwdc = canon(os.path.normpath(cwdc))
    if not Path(cwdc).is_dir():
        sys.exit(f"error: not a directory: {cwdc}")
    reg = load_registry(vault)
    root = git_root(cwdc)
    kind = "git"
    if root is None:
        p = registered_root(reg, cwdc)
        if p is not None:
            root, kind = p, "registry"
        else:
            root, kind = cwdc, "folder"
    entry = reg["paths"].get(root)
    if entry:
        kind = "registry"
        key = entry["key"]
    else:
        key = derive_key(reg, root)
    return Resolution(
        cwd=cwdc,
        root=root,
        kind=kind,
        key=key,
        member=member_for(reg, cwdc, root),
        vault_dir=vault / key,
        found=(vault / key).is_dir(),
        chain=chain_keys(reg, cwdc, key),
    )


def print_resolution(vault, r, self_path):
    lines = [
        f"cwd:       {r.cwd}",
        f"root:      {r.root} ({r.kind})",
        f"key:       {r.key}",
        f"member:    {r.member or '-'}",
        f"vault:     {r.vault_dir}",
        f"found:     {'yes' if r.found else 'no'}",
        f"chain:     {' -> '.join(r.chain)}",
    ]
    reads = [vault / k / "INDEX.md" for k in r.chain]
    reads = [p for p in reads if p.is_file()]
    if reads:
        lines.append("read:")
        lines.extend(f"  {p}" for p in reads)
    else:
        lines.append("read:      -")
    lines.append("write:")
    lines.append(f"  memory      {r.vault_dir / 'memory'}")
    if r.member:
        lines.append(f"  todo-copy   {r.vault_dir / 'members' / r.member / 'todo'}")
        lines.append(f"  todo-shared {r.vault_dir / 'todo'}")
    else:
        lines.append(f"  todo        {r.vault_dir / 'todo'}")
    lines.append(f"  docs        {r.vault_dir / 'docs'} (areas/<name>/ for a subproject)")
    lines.append(f"  global      {vault / '_global' / 'memory'}")
    pressure = dream_pressure(vault)
    if pressure:
        lines.append(f"dream:     {pressure}")
    if not r.found:
        lines.append(
            f"hint:       no vault yet; for real work here run: "
            f"python3 {self_path} init [--key SLUG] [--member NAME]"
        )
    print("\n".join(lines))


def read_vault_json(vdir):
    """Vault metadata; None when absent. Raises ValueError when the file is
    corrupt, so each caller picks its policy: fail loudly (init reading its
    own metadata) or degrade (scans over other vaults)."""
    f = vdir / "vault.json"
    if not f.is_file():
        return None
    try:
        meta = json.loads(f.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise ValueError(f"{f} is not valid JSON: {e}") from e
    if not isinstance(meta, dict):
        raise ValueError(f"{f} must contain a JSON object")
    return meta


def read_vault_json_lenient(vdir):
    """Metadata for scans: a corrupt file reads as absent."""
    try:
        return read_vault_json(vdir)
    except ValueError:
        return None


def today():
    return date.today().isoformat()


def ensure_vault_root(vault):
    """Create the vault root and its global layer on first use."""
    vault.mkdir(parents=True, exist_ok=True)
    (vault / "_global").mkdir(exist_ok=True)
    gidx = vault / "_global" / "INDEX.md"
    if not gidx.is_file():
        gidx.write_text(GLOBAL_INDEX_TEMPLATE, encoding="utf-8")
    for sub in ("memory", "todo"):
        (vault / "_global" / sub).mkdir(exist_ok=True)
    if not registry_file(vault).is_file():
        save_registry(vault, {"roots": [], "paths": {}})


def init(vault, raw_path, key_arg, member_arg, self_path):
    ensure_vault_root(vault)
    reg = load_registry(vault)
    r = resolve(vault, raw_path)

    try:
        key = arg_key(key_arg, "key") if key_arg else r.key
        member = arg_key(member_arg, "member") if member_arg else r.member
    except ValueError as e:
        sys.exit(f"error: {e}")
    vdir = vault / key

    if key_arg or member_arg:
        reg["paths"][r.root] = {"key": key}
        if member:
            reg["paths"][r.root]["member"] = member
        save_registry(vault, reg)

    fresh = not vdir.is_dir()
    if fresh:
        for sub in ("memory", "todo", "docs"):
            (vdir / sub).mkdir(parents=True)
        (vdir / "INDEX.md").write_text(
            INDEX_TEMPLATE.format(key=key, limit=INDEX_LIMIT), encoding="utf-8"
        )

    remote = remote_of(r.root)
    try:
        meta = read_vault_json(vdir)
    except ValueError as e:
        sys.exit(f"error: {e}")
    if meta is None:
        meta = {
            "created": today(),
            "remote": normalize_remote(remote) if remote else None,
            "aliases": [],
            "members": [],
        }
    elif remote and not meta.get("remote"):
        meta["remote"] = normalize_remote(remote)
    if member and member not in meta.setdefault("members", []):
        meta["members"].append(member)
    (vdir / "vault.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    if member:
        (vdir / "members" / member / "todo").mkdir(parents=True, exist_ok=True)

    notes = ["created vault " + key if fresh else f"vault {key} exists; skeleton untouched"]
    if not reg["roots"]:
        notes.append(
            "note: no roots configured in "
            f"{registry_file(vault)}; keys derive from full paths — add "
            "project-parent dirs as roots, or pass --key for a readable slug"
        )
    if key_arg or member_arg:
        suffix = f" (member {member})" if member else ""
        notes.append(f"registered {r.root} -> {key}{suffix}")
    if fresh and remote and not key_arg:
        norm = normalize_remote(remote)
        for other in sorted(vault.iterdir()):
            if not other.is_dir() or other.name.startswith("_") or other.name == key:
                continue
            m = read_vault_json_lenient(other)
            if m and m.get("remote") == norm:
                notes.append(
                    f"note: same remote as vault '{other.name}' — to share it, "
                    f"rerun with --key {other.name}"
                )
    print("\n".join(notes))
    print()
    print_resolution(vault, resolve(vault, raw_path), self_path)


def parse_expires(text):
    m = re.match(r"^---\n(.*?\n)---", text, re.S)
    if not m:
        return None
    e = re.search(r"^expires:\s*(\S+)", m.group(1), re.M)
    return e.group(1) if e else None


def todo_dirs(vault):
    dirs = []
    for pattern in ("*/todo", "*/members/*/todo"):
        dirs += [d for d in vault.glob(pattern) if d.is_dir()]
    g = vault / "_global" / "todo"
    if g.is_dir() and g not in dirs:
        dirs.append(g)
    return dirs


def review(vault):
    findings = collect_review(vault)
    print("\n".join(findings) if findings else "review: clean")


def collect_review(vault):
    if not vault.is_dir():
        return ["review: no vault"]
    findings = []
    today_s = today()

    idxs = set(vault.glob("*/INDEX.md"))
    idxs.update(vault.glob("*/members/*/INDEX.md"))
    gidx = vault / "_global" / "INDEX.md"
    if gidx.is_file():
        idxs.add(gidx)
    for idx in sorted(idxs):
        n = len(idx.read_text(encoding="utf-8", errors="replace").splitlines())
        if n > INDEX_LIMIT:
            findings.append(f"index over {INDEX_LIMIT} lines ({n}): {idx}")

    for td in todo_dirs(vault):
        for f in sorted(td.glob("*.md")):
            exp = parse_expires(f.read_text(encoding="utf-8", errors="replace"))
            if exp is None:
                findings.append(f"todo without expires: {f}")
            elif exp < today_s:
                findings.append(f"expired todo ({exp}): {f}")

    reg = load_registry(vault)
    for p, entry in sorted(reg["paths"].items()):
        if not Path(p).is_dir():
            findings.append(f"dead registry path: {p} -> {entry['key']}")

    by_remote = {}
    for d in sorted(vault.iterdir()):
        if not d.is_dir() or d.name.startswith("_"):
            continue
        m = read_vault_json_lenient(d)
        if m and m.get("remote"):
            by_remote.setdefault(m["remote"], []).append(d.name)
    for remote, keys in sorted(by_remote.items()):
        if len(keys) > 1:
            findings.append(
                f"same remote in {', '.join(keys)} ({remote}) — consider joining into one vault"
            )

    return findings


def dreams_file(vault):
    return vault / "_dreams.md"


DREAM_LINE_RE = re.compile(r"^-\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\b")


def last_dream(vault):
    """Newest dream timestamp from _dreams.md, or None."""
    f = dreams_file(vault)
    if not f.is_file():
        return None
    newest = None
    for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
        m = DREAM_LINE_RE.match(line)
        if not m:
            continue
        try:
            newest = datetime.strptime(
                m.group(1) + " " + (m.group(2) or "00:00"), "%Y-%m-%d %H:%M"
            )
        except ValueError:
            continue
    return newest


def opencode_db():
    """Path to the opencode session database, or None."""
    env = os.environ.get("OPENCODE_DB")
    if env and env != ":memory:":
        p = Path(env)
        return p if p.is_file() else None
    data = Path(os.environ.get("XDG_DATA_HOME") or HOME / ".local/share")
    p = data / "opencode" / "opencode.db"
    if p.is_file():
        return p
    dbs = sorted(
        (data / "opencode").glob("opencode*.db"),
        key=lambda x: x.stat().st_mtime,
        reverse=True,
    )
    return dbs[0] if dbs else None


def list_sessions(since_ms):
    """Top-level sessions updated at/after since_ms, oldest first:
    (id, title, directory, time_updated, tokens_output).
    None when the database is unavailable."""
    db = opencode_db()
    if db is None:
        return None
    try:
        con = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=5)
        try:
            return con.execute(
                "SELECT id, title, directory, time_updated, tokens_output"
                " FROM session_v2 WHERE parent_id IS NULL AND time_updated >= ?"
                " ORDER BY time_updated",
                (since_ms,),
            ).fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return None


def index_entry_counts(vault, since_date):
    """Dated index lines per vault key, counting lines dated after
    since_date; None counts every dated line."""
    counts = {}
    for idx in vault.glob("*/INDEX.md"):
        n = 0
        for line in idx.read_text(encoding="utf-8", errors="replace").splitlines():
            m = re.match(r"^-\s*(\d{4}-\d{2}-\d{2})\b", line)
            if m and (since_date is None or m.group(1) > since_date):
                n += 1
        if n:
            counts[idx.parent.name] = n
    return counts


def dream_pressure(vault):
    """One line for resolve: unconsolidated sessions since the last dream."""
    if not vault.is_dir():
        return None
    last = last_dream(vault)
    rows = list_sessions(0 if last is None else int(last.timestamp() * 1000))
    if rows is None or not rows:
        return None
    if last is None:
        return f"never dreamed; {len(rows)} sessions on record"
    return f"{len(rows)} sessions unconsolidated since {last:%Y-%m-%d}"


def fmt_tokens(n):
    if not n:
        return "-"
    if n < 1000:
        return str(n)
    if n < 10000:
        return f"{n / 1000:.1f}k"
    return f"{n // 1000}k"


def stamp_dream(vault, text):
    f = dreams_file(vault)
    if not f.is_file():
        f.write_text(DREAM_LOG_TEMPLATE, encoding="utf-8")
    with f.open("a", encoding="utf-8") as fh:
        fh.write(f"- {datetime.now():%Y-%m-%d %H:%M} — {text}\n")
    print(f"stamped: {f}")


def dream(vault, done_text, self_path):
    if not vault.is_dir():
        print("dream: no vault")
        return
    if done_text:
        stamp_dream(vault, done_text)
        return
    last = last_dream(vault)
    if last is None:
        print("last dream: never — the first dream covers everything")
    else:
        print(f"last dream: {last:%Y-%m-%d %H:%M} ({dreams_file(vault)})")
    rows = list_sessions(0 if last is None else int(last.timestamp() * 1000))
    if rows is None:
        print("sessions: unavailable — opencode database not readable;")
        print("           fall back to `opencode session list` in the project directories")
    else:
        print(f"sessions since: {len(rows)} (top-level)")
        for sid, title, directory, updated, tokens in rows:
            when = datetime.fromtimestamp(updated / 1000)
            print(f"  {when:%Y-%m-%d %H:%M}  {fmt_tokens(tokens)}  {title or '-'}")
            print(f"      {directory or '-'}  {sid}")
    since_date = None if last is None else f"{last:%Y-%m-%d}"
    counts = index_entry_counts(vault, since_date)
    label = "entries on record" if since_date is None else "new entries"
    joined = ", ".join(f"{k} {v}" for k, v in sorted(counts.items())) or "none"
    print(f"{label}: {joined}")
    findings = collect_review(vault)
    print("review findings:")
    print("\n".join(f"  {f}" for f in findings) if findings else "  clean")
    print(f"stamp when done: python3 {self_path} dream --done \"...\"")


def main(argv):
    ap = argparse.ArgumentParser(
        prog="vault.py",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = ap.add_subparsers(dest="cmd", required=True)

    ap.add_argument(
        "--vault",
        help="vault root (default $VAULT_DIR or ~/.config/opencode/vault)",
    )

    p = sub.add_parser("resolve", help="print what to read and where to write")
    p.add_argument("path", nargs="?", default=os.getcwd())

    p = sub.add_parser("init", help="create or link the vault for a project")
    p.add_argument("path", nargs="?", default=os.getcwd())
    p.add_argument("--key", help="vault key; default is derived from the path")
    p.add_argument("--member", help="name of this working copy inside a shared vault")

    p = sub.add_parser("review", help="list stale entries across all vaults")

    p = sub.add_parser(
        "dream", help="print the dream program, or stamp a finished dream"
    )
    p.add_argument(
        "--done",
        help='append the summary as a dated line to _dreams.md, e.g. --done "replayed 5 sessions"',
    )

    args = ap.parse_args(argv)
    vault = Path(args.vault or os.environ.get("VAULT_DIR") or DEFAULT_VAULT).expanduser()
    self_path = Path(__file__).resolve()

    if args.cmd == "resolve":
        print_resolution(vault, resolve(vault, args.path), self_path)
    elif args.cmd == "init":
        init(vault, args.path, args.key, args.member, self_path)
    elif args.cmd == "dream":
        dream(vault, args.done, self_path)
    else:
        review(vault)


if __name__ == "__main__":
    main(sys.argv[1:])
