#!/usr/bin/env python3
"""Vault resolver for OpenCode persistent project memory.

Subcommands:
  resolve [path]                       print what to read and where to write
  init [path] [--key K] [--member M]   create or link the vault for a project
  review                               list stale entries across all vaults

Vault root: --vault flag, $VAULT_DIR, or ~/.config/opencode/vault (default).
"""

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import date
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
    s = url.strip()
    s = re.sub(r"\.git$", "", s)
    s = re.sub(r"^[a-zA-Z][\w+.-]*://", "", s)
    s = re.sub(r"^git@", "", s)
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
    if not r.found:
        lines.append(
            f"hint:       no vault yet; for real work here run: "
            f"python3 {self_path} init [--key SLUG] [--member NAME]"
        )
    print("\n".join(lines))


def read_vault_json(vdir):
    f = vdir / "vault.json"
    if f.is_file():
        try:
            return json.loads(f.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return None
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

    key = key_arg or r.key
    member = member_arg or r.member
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
    meta = read_vault_json(vdir)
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
            m = read_vault_json(other)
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
    if g.is_dir():
        dirs.append(g)
    return dirs


def review(vault):
    if not vault.is_dir():
        print("review: no vault")
        return
    findings = []
    today_s = today()

    idxs = list(vault.glob("*/INDEX.md")) + list(vault.glob("*/members/*/INDEX.md"))
    gidx = vault / "_global" / "INDEX.md"
    if gidx.is_file():
        idxs.append(gidx)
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
        m = read_vault_json(d)
        if m and m.get("remote"):
            by_remote.setdefault(m["remote"], []).append(d.name)
    for remote, keys in sorted(by_remote.items()):
        if len(keys) > 1:
            findings.append(
                f"same remote in {', '.join(keys)} ({remote}) — consider joining into one vault"
            )

    print("\n".join(findings) if findings else "review: clean")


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

    args = ap.parse_args(argv)
    vault = Path(args.vault or os.environ.get("VAULT_DIR") or DEFAULT_VAULT).expanduser()
    self_path = Path(__file__).resolve()

    if args.cmd == "resolve":
        print_resolution(vault, resolve(vault, args.path), self_path)
    elif args.cmd == "init":
        init(vault, args.path, args.key, args.member, self_path)
    else:
        review(vault)


if __name__ == "__main__":
    main(sys.argv[1:])
