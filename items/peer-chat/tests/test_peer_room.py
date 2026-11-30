#!/usr/bin/env python3
"""Scenario tests for peer-room close/list against a fake tmux.

The fake answers from a sessions file (name, marker, attached, created —
tab-separated, one session per line) and logs every call, so the
destructive paths of close run for real without a tmux server.

Run: python3 -m unittest discover -s tests
"""

from __future__ import annotations

import os
import pathlib
import subprocess
import tempfile
import unittest

ROOM_SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "peer-room"

FAKE_TMUX = """\
#!/usr/bin/env bash
# Answers from $FAKE_TMUX_SESSIONS; every call lands in $FAKE_TMUX_LOG.
printf '%s\\n' "$*" >> "$FAKE_TMUX_LOG"
case $1 in
  has-session | kill-session)
    target=${3#*=}
    cut -f1 "$FAKE_TMUX_SESSIONS" | grep -qxF "$target"
    ;;
  list-sessions)
    cat "$FAKE_TMUX_SESSIONS"
    ;;
  *)
    echo "fake tmux: unexpected command: $*" >&2
    exit 1
    ;;
esac
"""

PROJ = "proj\tdir=/srv/proj names=alpha,beta control=left\t1\t1600000000"
OTHER = "other\tdir=/srv/other names=lead,worker control=right\t0\t1600000100"
PLAIN = "misc\t\t0\t1600000200"  # a tmux session that is not a room


class PeerRoomTest(unittest.TestCase):
    def run_peer_room(self, sessions: str, *args: str):
        with tempfile.TemporaryDirectory() as work:
            fake = pathlib.Path(work) / "tmux"
            fake.write_text(FAKE_TMUX)
            fake.chmod(0o755)
            sessions_file = pathlib.Path(work) / "sessions"
            sessions_file.write_text(sessions)
            log = pathlib.Path(work) / "calls.log"
            log.touch()  # -h never reaches tmux; the log must exist anyway
            env = {
                **os.environ,
                "PATH": f"{fake.parent}{os.pathsep}{os.environ['PATH']}",
                "FAKE_TMUX_SESSIONS": str(sessions_file),
                "FAKE_TMUX_LOG": str(log),
            }
            done = subprocess.run(
                [str(ROOM_SCRIPT), *args],
                capture_output=True,
                text=True,
                env=env,
                timeout=30,
            )
            calls = log.read_text().splitlines()
        return done, calls

    def test_close_kills_the_named_room(self):
        done, calls = self.run_peer_room(PROJ + "\n", "close", "-n", "proj")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("room 'proj' closed", done.stdout)
        self.assertIn("kill-session -t =proj", calls)

    def test_close_refuses_a_session_that_is_not_a_room(self):
        done, calls = self.run_peer_room(PLAIN + "\n", "close", "-n", "misc")
        self.assertEqual(done.returncode, 1)
        self.assertIn("is not a peer-room", done.stderr)
        self.assertNotIn("kill-session", " ".join(calls))

    def test_close_with_wrong_name_closes_the_only_room(self):
        done, calls = self.run_peer_room(PROJ + "\n", "close", "-n", "gone")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("closing the only room: proj", done.stdout)
        self.assertIn("kill-session -t =proj", calls)

    def test_close_with_wrong_name_refuses_when_several_rooms(self):
        done, calls = self.run_peer_room(
            PROJ + "\n" + OTHER + "\n", "close", "-n", "gone"
        )
        self.assertEqual(done.returncode, 1)
        self.assertIn("several exist", done.stderr)
        self.assertNotIn("kill-session", " ".join(calls))
        self.assertIn("proj", done.stdout)  # the listing was printed
        self.assertIn("other", done.stdout)

    def test_close_with_wrong_name_dies_when_no_rooms(self):
        done, calls = self.run_peer_room("", "close", "-n", "gone")
        self.assertEqual(done.returncode, 1)
        self.assertIn("no rooms", done.stderr)
        self.assertNotIn("kill-session", " ".join(calls))

    def test_list_shows_rooms_and_skips_plain_sessions(self):
        done, calls = self.run_peer_room(PROJ + "\n" + PLAIN + "\n", "list")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("NAME", done.stdout)
        rows = [line for line in done.stdout.splitlines() if line.startswith("proj")]
        self.assertEqual(len(rows), 1)
        self.assertIn("alpha/beta", rows[0])
        self.assertIn("left", rows[0])
        self.assertIn("/srv/proj", rows[0])
        self.assertNotIn("misc", done.stdout)

    def test_help_prints_only_the_usage_comment_block(self):
        # the usage range must track the comment block, not shift with header
        # edits: a stray `set -euo pipefail` once shipped with every -h
        done, _ = self.run_peer_room("", "-h")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Manage a two-opencode peer-chat room", done.stdout)
        self.assertIn("usage: peer-room", done.stdout)
        self.assertNotIn("set -euo pipefail", done.stdout)


if __name__ == "__main__":
    unittest.main()
