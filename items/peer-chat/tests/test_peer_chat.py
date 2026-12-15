#!/usr/bin/env python3
"""Unit tests for peer-chat. Run: python3 -m unittest discover -s tests

Screen fixtures mirror real `tmux capture-pane` output from opencode 2.2.5
(calibrated 2026-11-04); the transaction tests run against a fake tmux that
models the composer's response to paste, backspace, and Enter.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import itertools
import os
import pathlib
import re
import sys
import unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "peer-chat"
loader = SourceFileLoader("peer_chat", str(SCRIPT))
spec = importlib.util.spec_from_loader("peer_chat", loader)
pc = importlib.util.module_from_spec(spec)
sys.modules["peer_chat"] = pc
loader.exec_module(pc)


def screen(
    draft: str = "",
    mode: str = "Build · GLM-5.3 Z.AI Coding Plan · max",
    footer: str = "shift+tab agents  ctrl+p commands",
    placeholder: str = "",
    above: list[str] | None = None,
) -> list[str]:
    """Build a composer screen in the opencode 2.2.5 layout."""
    lines = list(above or [])
    lines.append("┃")
    if draft:
        lines.append(f"┃  {draft}")
    elif placeholder:
        lines.append(f"┃  {placeholder}")
    else:
        lines.append("┃")
    lines.append("┃")
    lines.append(f"┃  {mode}")
    lines.append("╹" + "▀" * 200)
    lines.append(f" {footer}")
    return lines


class FakeTmux:
    """Models one opencode pane: composer draft, mode, busy, commands."""

    def __init__(
        self,
        draft: str = "",
        mode: str = "build",
        busy: bool = False,
        menu_commands: dict[str, str] | None = None,
    ):
        self.draft = draft
        self.mode = mode  # "build" | "shell" | "plan"
        self.busy = busy
        self.submitted: list[str] = []
        self.calls: list[tuple] = []
        self.corrupt_pastes = 0  # each drops the last 5 chars of a paste
        self.exit_after_keys: int | None = None  # pane dies after N send-keys
        self.exited = False
        self.swallow_enter = False  # Enter does not submit
        self.enter_goes_busy = True  # a submit starts the peer agent
        self.enter_lag = 0  # Enter lands this many tmux calls later
        self.enter_sent = False
        self.pending_enter = False
        self.stuck_backspace = False  # BSpace has no effect
        # slash name -> menu description, offered when the draft filters it
        self.menu_commands = menu_commands if menu_commands is not None else {
            "new": "New session",
            "compact": "Compact session",
        }

    def __call__(self, *args: str) -> str:
        if not self.exited and self.exit_after_keys is not None:
            sent = sum(1 for call in self.calls if call[0] == "send-keys")
            if sent >= self.exit_after_keys:
                self.exited = True
        if self.exited and args[0] == "capture-pane":
            return "$ \n"  # opencode is gone; a bare shell remains
        self._drain()
        if (
            self.exited
            and args[0] == "display-message"
            and "#{pane_current_command}" in args
        ):
            return "bash\n"
        self.calls.append(args)
        if args[0] == "capture-pane":
            return "\n".join(self._render())
        if args[0] == "display-message":
            if "#{pane_current_command}" in args:
                return "opencode\n"
            if "#{pane_title}" in args:
                return "OC | Fake session\n"
            return "peerlab\n"
        if args[0] == "send-keys":
            keys = (
                list(args[args.index("--") + 1 :]) if "--" in args else list(args[3:])
            )
            self._apply(keys)
            return ""
        if args[0] == "list-panes":
            return "%9|opencode\n"
        raise AssertionError(f"unexpected tmux call: {args}")

    def _apply(self, keys: list[str]) -> None:
        for key in keys:
            if key.startswith("\x1b[200~") and key.endswith("\x1b[201~"):
                text = key[len("\x1b[200~") : -len("\x1b[201~")]
                if self.corrupt_pastes > 0:
                    self.corrupt_pastes -= 1
                    text = text[:-5]
                self.draft += text
            elif key == "BSpace":
                if not self.stuck_backspace:
                    self.draft = self.draft[:-1]
            elif key == "Enter":
                self.enter_sent = True
                if self.enter_lag:
                    self.pending_enter = True  # waits in the pty
                elif not self.swallow_enter:
                    self._submit()
            elif not key.startswith("\x1b"):
                self.draft += key  # literal -l text, as typing would
            else:
                raise AssertionError(f"unexpected key: {key!r}")

    def _drain(self) -> None:
        """A lagging Enter lands once its tmux calls have passed."""
        if self.pending_enter:
            self.enter_lag -= 1
            if self.enter_lag == 0:
                self.pending_enter = False
                if not self.swallow_enter:
                    self._submit()

    def _submit(self) -> None:
        self.submitted.append(self.draft)
        self.draft = ""
        self.busy = self.enter_goes_busy

    def _menu_rows(self) -> list[str]:
        if self.busy or not self.draft.startswith("/"):
            return []
        prefix = self.draft[1:]
        return [
            f"┃ /{name}   {description}"
            for name, description in self.menu_commands.items()
            if name.startswith(prefix)
        ]

    def _render(self) -> list[str]:
        if self.busy:
            return screen(
                draft="", mode=self._mode_line(), footer="esc interrupt"
            )
        return screen(
            draft=self.draft,
            mode=self._mode_line(),
            above=self._menu_rows(),
        )

    def _mode_line(self) -> str:
        return {
            "build": "Build · GLM-5.3 Z.AI Coding Plan · max",
            "shell": "Shell",
            "plan": "Plan · GLM-5.3 Z.AI Coding Plan · max",
        }[self.mode]


class ClassifyTest(unittest.TestCase):
    def test_fresh_placeholder_is_empty(self):
        lines = screen(placeholder='Ask anything… "Fix a TODO in the codebase"')
        self.assertEqual(pc.classify(lines)[0], "empty")

    def test_session_blank_is_empty(self):
        self.assertEqual(pc.classify(screen())[0], "empty")

    def test_busy_footer_wins(self):
        lines = screen(footer="⬝⬝⬝ esc interrupt")
        state, detail = pc.classify(lines)
        self.assertEqual(state, "busy")
        self.assertIn("working", detail)

    def test_busy_words_in_old_transcript_do_not_trigger(self):
        lines = screen(above=["  the peer quoted 'esc interrupt' in an old message"])
        self.assertEqual(pc.classify(lines)[0], "empty")

    def test_shell_empty(self):
        lines = screen(
            mode="Shell",
            placeholder='Run a command… "git status"',
            footer="esc exit shell mode",
        )
        state, detail = pc.classify(lines)
        self.assertEqual(state, "shell")
        self.assertIn("shell mode", detail)

    def test_shell_with_text(self):
        lines = screen(draft="echo probe", mode="Shell", footer="esc exit shell mode")
        state, detail = pc.classify(lines)
        self.assertEqual(state, "shell")
        self.assertIn("echo probe", detail)

    def test_plan_mode(self):
        state, _ = pc.classify(screen(mode="Plan · GLM-5.3 Z.AI Coding Plan · max"))
        self.assertEqual(state, "plan")

    def test_build_draft(self):
        state, detail = pc.classify(screen(draft="hello world"))
        self.assertEqual(state, "draft")
        self.assertIn("hello world", detail)

    def test_dialog_without_rule_is_unknown(self):
        lines = [
            "  /exit                  Exit the app",
            "  /quit                  Exit the app",
            "  ┃  /ex",
        ]
        state, detail = pc.classify(lines)
        self.assertEqual(state, "unknown")
        self.assertIn("rule line", detail)


class UnitsTest(unittest.TestCase):
    def test_chunks_fit_the_char_budget(self):
        text = ("word " * 200).strip()
        chunks = pc.text_chunks(text, 150)
        self.assertGreater(len(chunks), 1)
        self.assertEqual("".join(chunks), text)
        for chunk in chunks:
            self.assertLessEqual(len(chunk), 150)

    def test_chunks_split_huge_tokens_by_chars(self):
        chunks = pc.text_chunks("a" * 1000, 100)
        self.assertEqual("".join(chunks), "a" * 1000)
        self.assertTrue(all(len(c) <= 100 for c in chunks))

    def test_probe_marker_absent_from_text(self):
        text = "has [peer-check:0] inside"
        marker = pc.probe_marker(text)
        self.assertNotIn(marker, text)

    def test_normalize_strips_labels_and_rejects_control_chars(self):
        self.assertEqual(
            pc.normalize("Chat from alpha: hi there\nnext", "alpha"),
            "Chat from alpha: hi there next",
        )
        with self.assertRaises(pc.Refused):
            pc.normalize("bad\x1bescape", "alpha")

    def test_normalize_counts_bytes_not_chars(self):
        # 6 000 CJK chars are 18 000 UTF-8 bytes: the cap counts bytes, and a
        # char-counting implementation would let this body through.
        with self.assertRaises(pc.Refused) as ctx:
            pc.normalize("語" * 6000, "alpha")
        self.assertIn("bytes", str(ctx.exception))
        self.assertEqual(
            pc.normalize("了解", "alpha"), "Chat from alpha: 了解"
        )

    def test_paste_wraps_in_bracketed_markers(self):
        sent = {}
        pc.paste("%9", "hello ! world", sh=lambda *a: sent.update(args=a))
        keys = sent["args"]
        self.assertTrue(keys[-1].startswith("\x1b[200~"))
        self.assertTrue(keys[-1].endswith("\x1b[201~"))
        self.assertIn("hello ! world", keys[-1])

    def test_name_re_is_pinned_to_peer_rooms_copy(self):
        source = (SCRIPT.parent / "peer-room").read_text()
        match = re.search(r"NAME_RE='([^']+)'", source)
        self.assertIsNotNone(match, "peer-room no longer defines NAME_RE")
        self.assertEqual(pc.NAME_RE.pattern, match.group(1))

    def test_draft_matches_full_draft_and_scrolled_tail(self):
        self.assertTrue(pc.draft_matches("hello   wor ld", "hello world"))
        self.assertFalse(pc.draft_matches("hello world", "hello word"))
        self.assertTrue(pc.draft_matches("world", "hello world"))  # scrolled
        self.assertFalse(pc.draft_matches("foreign world", "hello world"))


class ComposerWidthTest(unittest.TestCase):
    def test_width_is_the_rule_line(self):
        self.assertEqual(pc.composer_width(screen()), 200)

    def test_rule_may_carry_leading_padding(self):
        lines = screen()
        lines[-2] = "  ╹" + "▀" * 60
        self.assertEqual(pc.composer_width(lines), 60)

    def test_no_rule_line_is_none(self):
        self.assertIsNone(pc.composer_width(["$ ", ""]))


class ResolveTargetTest(unittest.TestCase):
    """resolve_target picks the pane every keystroke goes to."""

    @staticmethod
    def make_sh(window="@0", panes=("%9|opencode",), commands=None):
        commands = commands or {}

        def sh(*args):
            if args[0] == "display-message" and "#{window_id}" in args:
                return window + "\n"
            if args[0] == "display-message" and "#{pane_current_command}" in args:
                return commands.get(args[3], "opencode") + "\n"
            if args[0] == "list-panes":
                return "\n".join(panes) + "\n"
            raise AssertionError(f"unexpected tmux call: {args}")

        return sh

    def test_explicit_pane_id_is_returned(self):
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            self.assertEqual(
                pc.resolve_target("%9", "opencode", sh=self.make_sh()),
                ("%9", "explicit --to %9"),
            )

    def test_explicit_pane_running_something_else_refuses(self):
        sh = self.make_sh(commands={"%9": "vim"})
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("%9", "opencode", sh=sh)
        self.assertIn("runs 'vim'", str(ctx.exception))

    def test_the_only_other_matching_pane_wins(self):
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            self.assertEqual(
                pc.resolve_target("peer", "opencode", sh=self.make_sh()),
                ("%9", "the only other 'opencode' pane in @0"),
            )

    def test_several_matching_panes_refuse(self):
        sh = self.make_sh(panes=("%9|opencode", "%10|opencode"))
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("peer", "opencode", sh=sh)
        self.assertIn("several panes", str(ctx.exception))

    def test_one_other_pane_of_the_wrong_command_refuses(self):
        sh = self.make_sh(panes=("%9|vim",))
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("peer", "opencode", sh=sh)
        self.assertIn("runs 'vim'", str(ctx.exception))

    def test_no_other_pane_refuses(self):
        sh = self.make_sh(panes=())
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("peer", "opencode", sh=sh)
        self.assertIn("no other pane", str(ctx.exception))

    def test_unknown_selector_value_refuses(self):
        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("per", "opencode", sh=self.make_sh())
        self.assertIn("unknown --to value", str(ctx.exception))

    def test_outside_tmux_refuses(self):
        with mock.patch.dict(os.environ, {"TMUX_PANE": ""}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.resolve_target("peer", "opencode", sh=self.make_sh())
        self.assertIn("not inside a tmux pane", str(ctx.exception))


def enter_in_flight(failure: BaseException):
    """A peer whose Enter waits in the pty and whose first screen read after
    it raises `failure`: the screen still shows the draft while the message
    may land a moment later."""
    class BlindedWithEnterInFlight(FakeTmux):
        armed = False
        fired = False

        def __call__(self, *args):
            if args[0] == "send-keys" and "Enter" in args:
                self.armed = True
            if self.armed and args[0] == "capture-pane" and not self.fired:
                self.fired = True
                raise failure
            return super().__call__(*args)

    fake = BlindedWithEnterInFlight()
    fake.enter_lag = 3
    # The peer stays idle after the message lands — the shape a cleanup
    # would have misread as confirmed.
    fake.enter_goes_busy = False
    return fake


def catches_up(fake: FakeTmux) -> None:
    """Let the pty deliver what was queued in it."""
    for _ in range(6):
        pc.peer_state("%9", sh=fake)


def cleaned_after_enter(fake: FakeTmux) -> bool:
    """Whether anything was backspaced once Enter had been sent (the chunks'
    own marker removal happens before it)."""
    enter = next(
        i for i, c in enumerate(fake.calls) if c[0] == "send-keys" and "Enter" in c
    )
    return any("BSpace" in c for c in fake.calls[enter:])


class TransactionTest(unittest.TestCase):
    def setUp(self):
        # Pin every timing global this class (or one of its tests) touches
        # and restore the originals afterwards, so a per-test override
        # cannot leak into whichever test runs next.
        timings = {
            "CHUNK_CONFIRM_TIMEOUT": 0.3,
            "POLL_INTERVAL": 0.01,
            "SETTLE_BEFORE_SUBMIT": 0.0,
            "ACCEPT_STABLE": 0.02,
            "CLEANUP_TIMEOUT": 2.0,
            "ACCEPT_TIMEOUT": 0.3,
        }
        for name, value in timings.items():
            self.addCleanup(setattr, pc, name, getattr(pc, name))
            setattr(pc, name, value)

    def test_failure_right_after_enter_is_ambiguous_and_cleans_nothing(self):
        # Enter sits in the pty, not yet read: the screen still shows the
        # draft, yet cleaning it would queue behind a message that lands
        for failure, reason in (
            (KeyboardInterrupt(), "interrupted"),
            (RuntimeError("capture-pane failed"), "capture-pane failed"),
        ):
            with self.subTest(reason=reason):
                fake = enter_in_flight(failure)
                body = "Chat from alpha: a short message"
                with self.assertRaises(pc.Ambiguous) as ctx:
                    pc.send_message("%9", body, "opencode", sh=fake)
                self.assertIn(
                    f"accept: submit sent, outcome unknown ({reason})",
                    str(ctx.exception),
                )
                self.assertIn("do not resend", str(ctx.exception))
                self.assertIsNone(ctx.exception.__cause__)  # the cause is in the text
                self.assertFalse(cleaned_after_enter(fake))
                catches_up(fake)
                self.assertEqual(fake.submitted, [body])  # the message did land

    def test_unreadable_screen_at_the_accept_timeout_is_ambiguous(self):
        # The window closes on a swallowed Enter, and the very read meant to
        # confirm the draft fails — a broken capture or a Ctrl+C — so the
        # outcome is unknown and nothing is cleaned.
        for failure in (
            RuntimeError("capture-pane failed"),
            KeyboardInterrupt(),
        ):
            with self.subTest(failure=type(failure).__name__):
                fake = FakeTmux()
                fake.swallow_enter = True
                real = pc.peer_state
                reads = []

                def state(*args, **kwargs):
                    if fake.enter_sent:
                        reads.append(1)
                        if len(reads) == 2:  # the handler's read, after the timeout
                            raise failure
                    return real(*args, **kwargs)

                clock = itertools.count(1.0, 1.0)  # every call a second later
                with (
                    mock.patch.object(pc, "peer_state", side_effect=state),
                    mock.patch.object(
                        pc.time, "monotonic", side_effect=lambda: next(clock)
                    ),
                ):
                    with self.assertRaises(pc.Ambiguous) as ctx:
                        pc.send_message(
                            "%9",
                            "Chat from alpha: a short message",
                            "opencode",
                            sh=fake,
                        )
                self.assertIn("do not resend", str(ctx.exception))
                self.assertIn("accept timeout", str(ctx.exception))
                self.assertIn(
                    "composer unknown — delivery possible", str(ctx.exception)
                )
                self.assertNotIn("likely", str(ctx.exception))
                self.assertFalse(cleaned_after_enter(fake))
                self.assertEqual(fake.submitted, [])  # Enter really was swallowed

    def test_happy_path_multichunk_submits_clean_text(self):
        fake = FakeTmux()
        body = ("Chat from alpha: " + ("delivery check ! (with brackets) " * 40)).strip()
        pc.send_message("%9", body, "opencode", sh=fake)
        self.assertEqual(fake.submitted, [body])
        pastes = [c for c in fake.calls if c[0] == "send-keys" and "-l" in c]
        self.assertGreater(len(pastes), 1)  # really went in chunks
        for call in pastes:
            self.assertTrue(call[-1].startswith("\x1b[200~"))
        self.assertNotIn(" [peer-check", fake.submitted[0])
        self.assertTrue(fake.busy)

    def test_corrupted_paste_is_cleaned_up_and_refused(self):
        fake = FakeTmux()
        fake.corrupt_pastes = 1  # the first paste loses its tail (marker cut)
        body = "Chat from alpha: " + ("a long message " * 120)
        with self.assertRaises(pc.Refused) as ctx:
            pc.send_message("%9", body, "opencode", sh=fake)
        self.assertIn("composer cleaned", str(ctx.exception))
        self.assertEqual(fake.submitted, [])  # Enter never sent
        self.assertEqual(fake.draft, "")  # composer left empty

    def test_foreign_text_survives_cleanup_attempt(self):
        fake = FakeTmux()
        marker_holder = {}

        original_paste = fake._apply

        def paste_then_foreign(keys):
            original_paste(keys)
            if any(k.startswith("\x1b[200~") for k in keys):
                marker_holder["pasted"] = True
            if marker_holder.get("pasted") and fake.draft and not fake.busy:
                fake.draft += "foreign text"  # peer started composing
                marker_holder["pasted"] = False

        fake._apply = paste_then_foreign
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message("%9", "Chat from alpha: a short message", "opencode", sh=fake)
        self.assertIn("do not resend", str(ctx.exception))
        self.assertIn("foreign text", fake.draft)  # untouched

    def test_foreign_text_ahead_of_chunk_is_detected(self):
        fake = FakeTmux()
        original_apply = fake._apply

        def foreign_ahead_then_paste(keys):
            if any(k.startswith("\x1b[200~") for k in keys) and not fake.draft:
                fake.draft += "user was typing here "  # ahead of our chunk
            original_apply(keys)

        fake._apply = foreign_ahead_then_paste
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message(
                "%9", "Chat from alpha: " + ("text " * 100), "opencode", sh=fake
            )
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [])  # the splice never went out

    def test_shell_mode_is_refused_before_typing(self):
        fake = FakeTmux(mode="shell")
        with self.assertRaises(pc.Refused) as ctx:
            pc.wait_for_empty("%9", 0.5, sh=fake)
        self.assertIn("shell", str(ctx.exception))
        self.assertFalse(any(c[0] == "send-keys" for c in fake.calls))

    def test_busy_peer_is_refused_without_typing(self):
        fake = FakeTmux(busy=True)
        with self.assertRaises(pc.Refused):
            pc.wait_for_empty("%9", 0.3, sh=fake)
        self.assertFalse(any(c[0] == "send-keys" for c in fake.calls))

    def test_chip_paste_is_cleaned_blind_and_refused(self):
        fake = FakeTmux()
        original_apply = fake._apply

        def wide_paste_chips(keys):
            for key in keys:
                if key.startswith("\x1b[200~") and len(key) > 100:
                    # a paste wider than the composer collapses to a chip
                    fake.draft += "[Pasted ~1 lines]"
                    keys = []
                    break
            original_apply(keys)

        fake._apply = wide_paste_chips
        with self.assertRaises(pc.Refused) as ctx:
            pc.send_message(
                "%9", "Chat from alpha: " + ("text " * 100), "opencode", sh=fake
            )
        self.assertIn("composer cleaned", str(ctx.exception))
        self.assertEqual(fake.submitted, [])
        self.assertEqual(fake.draft, "")

    def test_pane_command_change_aborts_mid_send(self):
        fake = FakeTmux()
        fake.exit_after_keys = 1  # opencode exits right after the first paste
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message(
                "%9", "Chat from alpha: " + ("text " * 300), "opencode", sh=fake
            )
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [])

    def test_accept_timeout_empty_composer_means_probable_delivery(self):
        fake = FakeTmux()
        fake.enter_goes_busy = False  # the composer empties; the peer idles
        pc.ACCEPT_STABLE = 5.0  # empty never settles within the timeout
        body = "Chat from alpha: a short message"
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message("%9", body, "opencode", sh=fake)
        self.assertIn("delivery likely", str(ctx.exception))
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [body])  # Enter did go through
        self.assertEqual(fake.draft, "")  # nothing backspaced after it

    def test_accept_timeout_busy_peer_means_probable_delivery(self):
        # The submit started the peer's turn and it is still running: the
        # window closes on busy, which supports "likely" as much as empty.
        fake = FakeTmux()  # enter_goes_busy is True by default
        pc.ACCEPT_STABLE = 5.0  # busy never settles within the timeout
        body = "Chat from alpha: a short message"
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message("%9", body, "opencode", sh=fake)
        self.assertIn("composer busy — delivery likely", str(ctx.exception))
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [body])  # Enter did go through

    def test_enter_landed_but_client_raised_is_do_not_resend(self):
        body = "Chat from alpha: short message"

        class EnterLandsThenClientDies(FakeTmux):
            def __call__(self, *args):
                if args[0] == "send-keys" and "Enter" in args:
                    super().__call__(*args)  # the server accepts Enter
                    raise RuntimeError(
                        "tmux client died after the server took the command"
                    )
                return super().__call__(*args)

        fake = EnterLandsThenClientDies()
        fake.enter_goes_busy = False  # the composer empties: the submit landed
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message("%9", body, "opencode", sh=fake)
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [body])  # Enter really landed

    def test_swallowed_enter_is_ambiguous_and_left_in_place(self):
        # The window closes on a draft. Enter may still sit in the pty, so
        # the draft proves nothing: nothing is cleaned, exit 2, and the
        # report names the way to clear the draft by hand.
        fake = FakeTmux()
        fake.swallow_enter = True
        body = "Chat from alpha: a short message"
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message("%9", body, "opencode", sh=fake)
        self.assertIn("composer draft — delivery possible", str(ctx.exception))
        self.assertIn(
            "do not resend; Ctrl+U in the peer pane clears the draft",
            str(ctx.exception),
        )
        self.assertNotIn("likely", str(ctx.exception))
        self.assertFalse(cleaned_after_enter(fake))
        self.assertEqual(fake.submitted, [])
        self.assertEqual(fake.draft, body)  # left exactly as typed

    def test_enter_outliving_the_accept_window_cleans_nothing(self):
        # Enter waits in the pty past the whole window: the screen shows the
        # draft, the message may still land, and an emptied composer would
        # read as a confirmed cleanup — so nothing is cleaned and the report
        # says "possible", never "safe to retry".
        fake = FakeTmux()
        fake.enter_lag = 5  # lands a few reads after the window has closed
        fake.enter_goes_busy = False
        # every call a second later: the window closes on its first poll
        clock = itertools.count(1.0, 1.0)
        with mock.patch.object(pc.time, "monotonic", side_effect=lambda: next(clock)):
            with self.assertRaises(pc.Ambiguous) as ctx:
                pc.send_message(
                    "%9", "Chat from alpha: a short message", "opencode", sh=fake
                )
        self.assertIn("accept timeout", str(ctx.exception))
        self.assertIn("composer draft — delivery possible", str(ctx.exception))
        self.assertFalse(cleaned_after_enter(fake))
        self.assertEqual(fake.submitted, [])  # Enter still in the pty
        catches_up(fake)
        self.assertEqual(len(fake.submitted), 1)  # it lands later, untouched

    def test_busy_mid_send_leaves_the_peer_composer_untouched(self):
        fake = FakeTmux()
        original_apply = fake._apply

        def paste_then_busy(keys):
            original_apply(keys)
            if any(k.startswith("\x1b[200~") for k in keys):
                fake.busy = True  # the peer agent starts working

        fake._apply = paste_then_busy
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message(
                "%9", "Chat from alpha: " + ("text " * 100), "opencode", sh=fake
            )
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [])
        self.assertIn("Chat from alpha", fake.draft)  # cleanup refused to act

    def test_marker_not_removed_is_ambiguous(self):
        fake = FakeTmux()
        fake.stuck_backspace = True
        pc.CLEANUP_TIMEOUT = 0.3
        with self.assertRaises(pc.Ambiguous) as ctx:
            pc.send_message(
                "%9", "Chat from alpha: a short message", "opencode", sh=fake
            )
        self.assertIn("do not resend", str(ctx.exception))
        self.assertEqual(fake.submitted, [])


class IdentityTest(unittest.TestCase):
    def test_names_come_from_pane_options(self):
        def sh(*args):
            return {"%1": "alpha", "%9": "beta"}[args[4]] + "\n"

        with mock.patch.dict(
            os.environ, {"TMUX_PANE": "%1", "PEER_CHAT_NAME": "alpha"}
        ):
            self.assertEqual(pc.identity("%9", sh=sh), ("alpha", "beta"))

    def test_self_falls_back_to_env_peer_stays_empty(self):
        def sh(*args):
            raise RuntimeError("tmux show-options failed")

        with mock.patch.dict(
            os.environ, {"TMUX_PANE": "%1", "PEER_CHAT_NAME": "alpha"}
        ):
            self.assertEqual(pc.identity("%9", sh=sh), ("alpha", ""))

    def test_no_env_and_no_options_leave_both_empty(self):
        def sh(*args):
            return "\n"

        with mock.patch.dict(
            os.environ, {"TMUX_PANE": "%1", "PEER_CHAT_NAME": ""}
        ):
            self.assertEqual(pc.identity("%9", sh=sh), ("", ""))


class SlashControlTest(unittest.TestCase):
    def capture_sh(self, lines):
        def sh(*args):
            if args[0] == "capture-pane":
                return "\n".join(lines) + "\n"
            raise AssertionError(f"unexpected tmux call: {args}")

        return sh

    def test_menu_row_is_the_offer(self):
        lines = screen(
            draft="/new",
            above=["┃ /new                   New session"],
        )
        sh = self.capture_sh(lines)
        self.assertTrue(pc.slash_menu_visible("%9", "new", sh=sh))

    def test_bare_composer_row_is_not_the_offer(self):
        sh = self.capture_sh(screen(draft="/new"))
        self.assertFalse(pc.slash_menu_visible("%9", "new", sh=sh))

    def test_command_without_a_menu_row_is_not_offered(self):
        lines = screen(
            draft="/compact",
            above=["┃ /review   review changes"],
        )
        sh = self.capture_sh(lines)
        self.assertFalse(pc.slash_menu_visible("%9", "compact", sh=sh))

    def test_type_slash_command_sends_literal_keys(self):
        fx = FakeTmux()
        pc.type_slash_command("%9", "new", sh=fx)
        self.assertIn(("send-keys", "-t", "%9", "-l", "--", "/new"), fx.calls)
        self.assertEqual(fx.draft, "/new")
        self.assertEqual(fx.submitted, [])

    def test_type_slash_command_refuses_when_not_offered(self):
        fx = FakeTmux(menu_commands={})
        with self.assertRaises(pc.Refused) as ctx:
            pc.type_slash_command("%9", "compact", sh=fx)
        self.assertIn("does not offer", str(ctx.exception))
        self.assertEqual(fx.draft, "")

    def test_require_control_names_the_peer_pane(self):
        def sh(*args):
            if args[0] == "show-options":
                return "1\n" if args[4] == "%9" else "\n"
            raise AssertionError(f"unexpected tmux call: {args}")

        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            with self.assertRaises(pc.Refused) as ctx:
                pc.require_control("%9", sh=sh)
        self.assertIn("belong to the peer pane", str(ctx.exception))

    def test_require_control_passes_with_the_option(self):
        def sh(*args):
            if args[0] == "show-options":
                return "1\n" if args[4] == "%1" else "\n"
            raise AssertionError(f"unexpected tmux call: {args}")

        with mock.patch.dict(os.environ, {"TMUX_PANE": "%1"}):
            pc.require_control("%9", sh=sh)

    def test_wait_peer_idle_waits_through_busy(self):
        states = iter([("busy", ""), ("busy", ""), ("empty", ""), ("empty", "")])
        with mock.patch.object(
            pc, "peer_state", side_effect=lambda *a, **k: next(states)
        ), mock.patch.object(pc, "COMMAND_SETTLE_GRACE", 0.0), mock.patch.object(
            pc, "IDLE_STABLE", 0.0
        ):
            self.assertEqual(pc.wait_peer_idle("%9", 5.0), "empty")

    def test_wait_peer_idle_returns_state_at_timeout(self):
        with mock.patch.object(
            pc, "peer_state", return_value=("busy", "")
        ), mock.patch.object(pc, "COMMAND_SETTLE_GRACE", 0.0):
            self.assertEqual(pc.wait_peer_idle("%9", 0.3), "busy")


class MainTest(unittest.TestCase):
    """main() maps outcomes to exit codes and keeps the failure cause."""

    def run_main(
        self,
        argv,
        stdin_text,
        state=("empty", ""),
        send=None,
        identity=("alpha", "beta"),
        control=True,
        idle="empty",
    ):
        refuser = pc.Refused("control commands need @peer-control on this pane")
        control_patch = (
            mock.patch.object(pc, "require_control")
            if control
            else mock.patch.object(pc, "require_control", side_effect=refuser)
        )
        with mock.patch.object(
            pc, "resolve_target", return_value=("%9", "the only other pane")
        ), mock.patch.object(
            pc, "peer_state", return_value=state
        ), mock.patch.object(
            pc, "send_message", side_effect=send
        ), mock.patch.object(
            pc, "tab_suffix", return_value=" (peer active tab: 'OC | fake')"
        ), mock.patch.object(
            pc, "identity", return_value=identity
        ), control_patch, mock.patch.object(
            pc, "type_slash_command"
        ), mock.patch.object(
            pc, "submit"
        ), mock.patch.object(
            pc, "wait_peer_idle", return_value=idle
        ), mock.patch.dict(
            os.environ, {"PEER_CHAT_NAME": "alpha", "TMUX_PANE": "%1"}
        ), mock.patch(
            "sys.stdin", io.StringIO(stdin_text)
        ), mock.patch(
            "sys.argv", ["peer-chat", *argv]
        ):
            return pc.main()

    def test_exit_code_mapping(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(self.run_main([], "hi"), 0)
            self.assertEqual(
                self.run_main([], "hi", send=pc.Refused("peer busy")), 1
            )
            self.assertEqual(
                self.run_main(
                    [], "hi", send=pc.Ambiguous("submit unconfirmed")
                ),
                2,
            )

    def test_check_reports_state_without_typing(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main(
                ["--check"],
                "",
                state=("shell", "peer composer is in shell mode (!)"),
            )
        self.assertEqual(code, 1)
        self.assertIn("shell", out.getvalue())

    def test_check_names_both_panes(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main(["--check"], "")
        self.assertEqual(code, 0)
        self.assertIn("self %1 alpha → %9 beta", out.getvalue())

    def test_send_report_names_panes(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main([], "hi")
        self.assertEqual(code, 0)
        self.assertIn("sent to %9 (beta) as alpha", out.getvalue())
        self.assertIn(" (peer active tab: 'OC | fake')", out.getvalue())

    def test_report_without_names_keeps_plain_form(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main([], "hi", identity=("", ""))
        self.assertEqual(code, 0)
        self.assertIn("sent to %9 (resolved as", out.getvalue())
        self.assertNotIn("as alpha", out.getvalue())

    def test_compact_reports_compaction(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main(["compact"], "")
        self.assertEqual(code, 0)
        self.assertIn("compacted %9 (beta) as alpha", out.getvalue())
        self.assertIn(" (peer active tab: 'OC | fake')", out.getvalue())

    def test_new_session_reports_fresh_session(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.run_main(["new-session"], "")
        self.assertEqual(code, 0)
        self.assertIn(
            "new session for %9 (beta) as alpha — it remembers nothing",
            out.getvalue(),
        )
        self.assertIn(" (peer active tab: 'OC | fake')", out.getvalue())

    def test_operation_without_control_refuses(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            code = self.run_main(["compact"], "", control=False)
        self.assertEqual(code, 1)
        self.assertIn("@peer-control", err.getvalue())

    def test_operation_that_never_settles_is_ambiguous(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            code = self.run_main(["compact"], "", idle="busy")
        self.assertEqual(code, 2)
        self.assertIn("inspect the peer pane", err.getvalue())

    def test_error_report_carries_the_cause(self):
        err = pc.Refused("chunk 1/2: composer cleaned; safe to retry")
        err.__cause__ = RuntimeError("peer pane now runs 'bash' mid-send")
        with contextlib.redirect_stderr(io.StringIO()) as stderr:
            code = self.run_main([], "hi", send=err)
        self.assertEqual(code, 1)
        self.assertIn("bash", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
