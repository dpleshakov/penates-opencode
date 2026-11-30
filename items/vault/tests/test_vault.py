#!/usr/bin/env python3
"""Unit tests for vault.py. Run: python3 -m unittest discover -s tests

The resolver's path logic routes where memory is read and written; these
tests pin the transforms the CLI depends on, above all the argument
validation that keeps --key/--member inside the vault root.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "vault.py"
spec = importlib.util.spec_from_file_location("vault", SCRIPT)
vault = importlib.util.module_from_spec(spec)
sys.modules["vault"] = vault
spec.loader.exec_module(vault)


class CanonTest(unittest.TestCase):
    def test_expands_a_home_tilde(self):
        self.assertEqual(vault.canon("~/x"), str(pathlib.Path.home()) + "/x")

    def test_normalizes_separators_and_trailing_slashes(self):
        self.assertEqual(vault.canon("/a//b\\c/"), "/a/b/c")

    def test_drive_letter_maps_only_under_wsl(self):
        if vault.WSL:
            self.assertEqual(vault.canon("C:/Users/x"), "/mnt/c/Users/x")
        else:
            self.assertEqual(vault.canon("C:/Users/x"), "C:/Users/x")


class NormalizeRemoteTest(unittest.TestCase):
    def test_scheme_git_suffix_and_scp_colon_fold_away(self):
        cases = {
            "git@github.com:u/r.git": "github.com/u/r",
            "https://github.com/u/r.git": "github.com/u/r",
            "ssh://git@github.com/u/r.git": "github.com/u/r",
            "https://github.com/u/r": "github.com/u/r",
        }
        for url, want in cases.items():
            with self.subTest(url=url):
                self.assertEqual(vault.normalize_remote(url), want)

    def test_userinfo_never_reaches_the_vault(self):
        for url in (
            "https://x-access-token:ghp_secret@github.com/u/r.git",
            "https://user@github.com/u/r",
        ):
            with self.subTest(url=url):
                norm = vault.normalize_remote(url)
                self.assertEqual(norm, "github.com/u/r")
                self.assertNotIn("@", norm)


class KeyTest(unittest.TestCase):
    def test_key_part_keeps_word_chars_and_underscores_the_rest(self):
        self.assertEqual(vault.key_part("a b/c:d"), "a_b_c_d")
        self.assertEqual(vault.key_part("proj.name-1"), "proj.name-1")

    def test_key_part_keeps_dots_so_validation_must_catch_them(self):
        self.assertEqual(vault.key_part(".."), "..")

    def test_arg_key_accepts_a_readable_slug(self):
        self.assertEqual(vault.arg_key("my-project.2", "key"), "my-project.2")

    def test_arg_key_rejects_escapes_and_reserved_names(self):
        for bad in ("", ".", "..", "...", "_global", "_x", "/"):
            with self.subTest(value=bad):
                with self.assertRaises(ValueError):
                    vault.arg_key(bad, "key")

    def test_arg_key_error_names_the_argument(self):
        with self.assertRaises(ValueError) as cm:
            vault.arg_key("..", "member")
        self.assertIn("--member", str(cm.exception))


class DeriveKeyTest(unittest.TestCase):
    def test_exact_root_gives_its_basename(self):
        self.assertEqual(vault.derive_key({"roots": ["/srv"], "paths": {}}, "/srv"), "srv")

    def test_path_under_a_root_gives_the_relative_slug(self):
        self.assertEqual(
            vault.derive_key({"roots": ["/srv"], "paths": {}}, "/srv/my proj"), "my_proj"
        )

    def test_unrooted_path_becomes_the_whole_path(self):
        self.assertEqual(vault.derive_key({"roots": [], "paths": {}}, "/srv/x"), "_srv_x")


class TodoDirsTest(unittest.TestCase):
    def test_every_todo_dir_appears_once(self):
        with tempfile.TemporaryDirectory() as work:
            v = pathlib.Path(work)
            for d in ("a/todo", "_global/todo", "b/members/m1/todo"):
                (v / d).mkdir(parents=True)
            names = [str(d.relative_to(v)) for d in vault.todo_dirs(v)]
            self.assertEqual(len(names), len(set(names)))
            for expected in ("a/todo", "_global/todo", "b/members/m1/todo"):
                self.assertIn(expected, names)


class ReadVaultJsonTest(unittest.TestCase):
    def test_missing_file_reads_as_none(self):
        with tempfile.TemporaryDirectory() as work:
            self.assertIsNone(vault.read_vault_json(pathlib.Path(work)))

    def test_valid_metadata_reads_back(self):
        with tempfile.TemporaryDirectory() as work:
            vdir = pathlib.Path(work)
            (vdir / "vault.json").write_text(
                '{"remote": "github.com/u/r"}', encoding="utf-8"
            )
            self.assertEqual(
                vault.read_vault_json(vdir), {"remote": "github.com/u/r"}
            )

    def test_corrupt_json_raises(self):
        with tempfile.TemporaryDirectory() as work:
            vdir = pathlib.Path(work)
            (vdir / "vault.json").write_text("{oops", encoding="utf-8")
            with self.assertRaises(ValueError):
                vault.read_vault_json(vdir)

    def test_non_object_json_raises(self):
        with tempfile.TemporaryDirectory() as work:
            vdir = pathlib.Path(work)
            (vdir / "vault.json").write_text("[]", encoding="utf-8")
            with self.assertRaises(ValueError):
                vault.read_vault_json(vdir)

    def test_lenient_read_treats_corrupt_as_absent(self):
        with tempfile.TemporaryDirectory() as work:
            vdir = pathlib.Path(work)
            (vdir / "vault.json").write_text("{oops", encoding="utf-8")
            self.assertIsNone(vault.read_vault_json_lenient(vdir))


class InitValidationTest(unittest.TestCase):
    def test_init_rejects_an_escaping_key(self):
        with tempfile.TemporaryDirectory() as work:
            proj = pathlib.Path(work) / "proj"
            proj.mkdir()
            with self.assertRaises(SystemExit) as cm:
                vault.main(
                    ["--vault", str(pathlib.Path(work) / "v"), "init", str(proj),
                     "--key", ".."]
                )
            self.assertIn("--key", str(cm.exception))

    def test_init_rejects_the_reserved_global_key(self):
        with tempfile.TemporaryDirectory() as work:
            proj = pathlib.Path(work) / "proj"
            proj.mkdir()
            with self.assertRaises(SystemExit) as cm:
                vault.main(
                    ["--vault", str(pathlib.Path(work) / "v"), "init", str(proj),
                     "--key", "_global"]
                )
            self.assertIn("--key", str(cm.exception))

    def test_init_accepts_a_slug_and_stays_inside_the_vault(self):
        with tempfile.TemporaryDirectory() as work:
            proj = pathlib.Path(work) / "proj"
            proj.mkdir()
            vault_root = pathlib.Path(work) / "v"
            buf = io.StringIO()
            with mock.patch.dict(
                os.environ, {"OPENCODE_DB": str(pathlib.Path(work) / "absent.db")}
            ):
                with contextlib.redirect_stdout(buf):
                    vault.main(
                        ["--vault", str(vault_root), "init", str(proj),
                         "--key", "proj-slug"]
                    )
            self.assertTrue((vault_root / "proj-slug" / "INDEX.md").is_file())
            self.assertFalse((pathlib.Path(work) / "proj-slug").exists())


if __name__ == "__main__":
    unittest.main()
