#!/usr/bin/env python3
"""Behavioral tests for installation, shared bea recipes, and customer journeys.

Stdlib unittest only (the skills CI has no pytest): run with
`python3 scripts/skills/test_beancount_skills.py` from the repository root.
Add test names (`TestInstall`) to run only those, or `--installer` to run only
the installer lifecycle, which needs neither `bea` nor network access (the
Windows CI job runs it that way).
Tests install the real suite into temporary destinations and assert file
effects; the Git tests rehearse the documented clone and update commands.
"""

from __future__ import annotations

import contextlib
import csv
import errno
import hashlib
import importlib.util
import io
import json
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
import textwrap
import unittest
import zlib
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from string import Template
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent
SKILLS_ROOT = SCRIPTS_DIR.parents[1] / "skills"
SUITE = SKILLS_ROOT
DOCS = SCRIPTS_DIR.parents[1] / "docs" / "skills"
INSTALL_DOC = DOCS / "installation.md"
FIRST_QUERY_DOC = DOCS / "first-query.md"
FIXTURE = SUITE / "beancount-ask" / "evals" / "files" / "eval1_ledger.beancount"
# Skip reasons for tests that cannot apply on this OS start with this; under
# `--installer`, any other skip fails the run (see installer_tests).
NOT_THIS_PLATFORM = "not this platform: "


def load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS_DIR / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


skills = load("beancount_skills", "beancount-skills.py")


def reported_version(command: list[str]) -> str | None:
    """The version `bea --version` prints, or None when it does not run."""
    try:
        shown = subprocess.run(
            [*command, "--version"], capture_output=True, text=True, timeout=120,
            stdin=subprocess.DEVNULL, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    found = re.search(r"\b(\d+\.\d+\.\d+\S*)", shown.stdout + shown.stderr)
    return found.group(1) if shown.returncode == 0 and found else None


def bea_under_test(ci_check) -> list[str]:
    """The bea these tests run: the one on PATH, unless it is another release than this checkout.

    `SKILLS_BEA=published` (CI's leg against the published minimum) keeps the
    PATH bea whatever it reports. Otherwise the tests mean this checkout's bea,
    and an older release installed first on PATH (a `uv tool` or Homebrew bea)
    fails them for reasons unrelated to the change under test, which once cost
    two /loopx workers their time. Then they run the checkout's bea, and say so.
    """
    bea = ci_check.find_bea()
    if os.environ.get("SKILLS_BEA") == "published":
        return bea
    declared = re.search(
        r'^version\s*=\s*"([^"]+)"', (ci_check.CLI_PROJECT / "pyproject.toml").read_text(encoding="utf-8"), re.M
    )
    running = reported_version(bea)
    if declared is None or running is None or running == declared.group(1):
        return bea
    local = ci_check.CLI_PROJECT / ".venv" / ("Scripts/bea.exe" if os.name == "nt" else "bin/bea")
    checkout = [str(local)] if local.exists() else ["uv", "run", "--project", str(ci_check.CLI_PROJECT), "bea"]
    if reported_version(checkout) is None:
        print(
            f"warning: {shlex.join(bea)} is bea {running}, not this checkout's {declared.group(1)}, and the "
            "checkout's bea does not run (uv sync --all-groups in cli/); results may not match CI",
            file=sys.stderr,
        )
        return bea
    print(
        f"note: {shlex.join(bea)} is bea {running}, not this checkout's {declared.group(1)}; testing "
        f"{shlex.join(checkout)} instead (SKILLS_BEA=published tests the one on PATH)",
        file=sys.stderr,
    )
    return checkout


def scratch_dir() -> tempfile.TemporaryDirectory:
    scratch = SCRIPTS_DIR / "tmp"
    scratch.mkdir(exist_ok=True)
    return tempfile.TemporaryDirectory(dir=scratch)


def snapshot(root: Path) -> dict[str, str]:
    """Every path under root with its link target or content."""
    state = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root).as_posix()
        if path.is_symlink():
            state[rel] = f"link:{path.readlink()}"
        elif path.is_file():
            state[rel] = path.read_text(encoding="utf-8", errors="replace")
        else:
            state[rel] = "dir"
    return state


def suite_snapshot() -> dict[str, str]:
    """The customer skill folders only; `skills/` also holds the catalog and guides."""
    return {name: snapshot(SUITE / name) for name in skills.expected_skills()}


def leg(account: str, number: str, **meta: str) -> dict:
    """One USD posting of a `batch` row."""
    posting = {"account": account, "units": {"number": number, "currency": "USD"}}
    return {**posting, "meta": meta} if meta else posting


def run(command: str, *dests: Path) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = skills.main([command, *map(str, dests)])
    return code, out.getvalue(), err.getvalue()


class Workspace(unittest.TestCase):
    def setUp(self):
        temporary = scratch_dir()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.dest = self.root / "home" / ".claude" / "skills"
        # An unrelated personal skill and a ledger that must survive everything.
        self.sentinel = self.dest / "find-skills" / "SKILL.md"
        self.sentinel.parent.mkdir(parents=True)
        self.sentinel.write_text("---\nname: find-skills\ndescription: unrelated\n---\n")
        self.ledger = self.root / "ledger.beancount"
        shutil.copyfile(FIXTURE, self.ledger)

    def copy_suite(self, dest: Path) -> None:
        for name in skills.expected_skills():
            shutil.copytree(SUITE / name, dest / name)
        shutil.copyfile(SUITE / "LICENSE", dest / "LICENSE")

    def link_suite(self, layout: Path, names: list[str] | None = None) -> list[str]:
        """Pre-existing links from self.dest into LAYOUT (default: the whole suite)."""
        names = skills.expected_skills() if names is None else names
        self.dest.mkdir(parents=True, exist_ok=True)
        for name in names:
            (self.dest / name).symlink_to(layout / name, target_is_directory=True)
        return names


class TestOldLayoutUpgrade(Workspace):
    """Installs made before w2/m42 link into this checkout's skills/.claude/skills."""

    def test_verify_names_the_old_layout_and_the_repair_without_writing(self):
        self.link_suite(skills.OLD_LAYOUT)
        before = snapshot(self.dest)
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertEqual(err.count(f"links to the old skills/.claude/skills layout; repair with: {skills.PYTHON} "), len(skills.expected_skills()))
        self.assertNotIn("link to missing", err)
        self.assertEqual(snapshot(self.dest), before)

    def test_install_relinks_old_layout_links_and_the_suite_verifies(self):
        self.link_suite(skills.OLD_LAYOUT)
        sentinel_before = self.sentinel.read_bytes()
        code, out, err = run("install", self.dest)
        self.assertEqual(code, 0, err)
        self.assertEqual(out.count("(moved from skills/.claude/skills)"), len(skills.expected_skills()))
        for name in skills.expected_skills():
            self.assertTrue(skills.is_linked(self.dest / name), name)
        self.assertIn(f"OK {len(skills.expected_skills())} customer skills complete", out)
        self.assertEqual(self.sentinel.read_bytes(), sentinel_before)

    def test_another_checkouts_old_layout_is_still_a_conflict(self):
        other = self.root / "other-checkout" / "skills" / ".claude" / "skills"
        self.link_suite(other)
        before = snapshot(self.dest)
        code, _, err = run("install", self.dest)
        self.assertEqual(code, 1)
        self.assertIn(f"{self.dest / 'beancount-ask'} links to {other / 'beancount-ask'} (target missing), not this checkout", err)
        self.assertEqual(snapshot(self.dest), before)

    def test_uninstall_removes_this_checkouts_old_links_only(self):
        self.link_suite(skills.OLD_LAYOUT)
        theirs = self.root / "other-checkout" / "skills" / ".claude" / "skills" / "beancount-ask"
        (self.dest / "beancount-ask").unlink()
        (self.dest / "beancount-ask").symlink_to(theirs, target_is_directory=True)
        code, out, _ = run("uninstall", self.dest)
        self.assertEqual(code, 0)
        self.assertTrue((self.dest / "beancount-ask").is_symlink())
        for name in skills.expected_skills():
            if name != "beancount-ask":
                self.assertFalse(os.path.lexists(self.dest / name), name)


class TestInstall(Workspace):
    def test_inventory_is_the_customer_skills(self):
        # The one deliberate list of the suite; other tests count from it.
        self.assertEqual(
            skills.expected_skills(),
            [
                "beancount-accruals",
                "beancount-add",
                "beancount-ask",
                "beancount-business-metrics",
                "beancount-close",
                "beancount-import",
                "beancount-importer-author",
                "beancount-init",
                "beancount-invoices",
                "beancount-migrate",
                "beancount-options",
                "beancount-property",
                "beancount-reconcile",
                "beancount-report-pack",
                "beancount-roll-forward",
                "beancount-trade",
            ],
        )

    def test_install_links_each_skill_and_keeps_unrelated_entries(self):
        sentinel_before = self.sentinel.read_bytes()
        code, out, _ = run("install", self.dest)
        self.assertEqual(code, 0)
        self.assertIn(f"OK {len(skills.expected_skills())} customer skills complete", out)
        entries = sorted(p.name for p in self.dest.iterdir())
        self.assertEqual(entries, sorted([*skills.expected_skills(), "find-skills"]))
        for name in skills.expected_skills():
            self.assertTrue((self.dest / name).is_symlink())
            self.assertEqual((self.dest / name).resolve(), (SUITE / name).resolve())
        self.assertEqual(self.sentinel.read_bytes(), sentinel_before)

    def test_repeat_install_is_a_no_op_with_one_copy_each(self):
        run("install", self.dest)
        before = snapshot(self.dest)
        code, out, _ = run("install", self.dest)
        self.assertEqual(code, 0)
        self.assertEqual(snapshot(self.dest), before)
        self.assertEqual(out.count("kept   "), len(skills.expected_skills()))
        self.assertEqual(len(list(self.dest.glob("beancount-*"))), len(skills.expected_skills()))

    def test_conflicting_copies_block_install_without_changing_anything(self):
        self.dest.mkdir(parents=True, exist_ok=True)
        edited = self.dest / "beancount-ask"
        shutil.copytree(SUITE / "beancount-ask", edited)
        (edited / "SKILL.md").write_text((edited / "SKILL.md").read_text() + "\nMy note.\n")
        (edited / "references" / "mine.md").write_text("local\n")
        shutil.copytree(SUITE / "beancount-init", self.dest / "beancount-init")
        (self.dest / "beancount-close").symlink_to(self.root / "elsewhere")
        before = snapshot(self.dest)

        code, _, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertEqual(snapshot(self.dest), before, "a conflict must leave the destination untouched")
        self.assertIn("beancount-ask is a copy with local changes", err)
        self.assertIn("modified SKILL.md", err)
        self.assertIn("added references/mine.md", err)
        self.assertIn("beancount-init is a copy identical to this checkout", err)
        self.assertIn("(target missing), not this checkout", err)
        self.assertIn("move it out of the skills directory", err)

    def test_a_file_or_dangling_destination_is_refused_and_the_rest_install(self):
        stray = self.root / "file"
        stray.write_text("keep\n")
        dangling = self.root / "dangling"
        dangling.symlink_to(self.root / "nowhere")
        refused = [
            (stray, f"FAIL {stray} is a file, not a directory. Nothing was installed there."),
            (
                dangling,
                f"FAIL {dangling} links to {self.root / 'nowhere'} (target missing). Nothing was installed there.",
            ),
            (stray / "sub", f"FAIL {stray / 'sub'}: {stray} is a file, not a directory. Nothing was installed there."),
        ]
        code, _, err = run("install", *(dest for dest, _ in refused), self.dest)

        self.assertEqual(code, 1)
        for _, line in refused:
            self.assertIn(line + "\n", err)
        self.assertEqual(stray.read_text(), "keep\n")
        self.assertFalse((self.root / "nowhere").exists())
        self.assertEqual(run("verify", self.dest)[0], 0, "the destination after the refused ones installs")

    def test_documented_conflict_recovery_preserves_the_edited_copy(self):
        self.dest.mkdir(parents=True, exist_ok=True)
        shutil.copytree(SUITE / "beancount-ask", self.dest / "beancount-ask")
        (self.dest / "beancount-ask" / "SKILL.md").write_text("edited\n")
        backups = self.root / "beancount-skill-backups"
        backups.mkdir()
        shutil.move(str(self.dest / "beancount-ask"), str(backups))

        code, _, _ = run("install", self.dest)

        self.assertEqual(code, 0)
        self.assertEqual((backups / "beancount-ask" / "SKILL.md").read_text(), "edited\n")
        self.assertTrue((self.dest / "beancount-ask").is_symlink())


class TestLinkFailures(Workspace):
    """Denied or interrupted link creation: a remedy, an explicit state, and no lost entries.

    os.symlink is replaced so the failure is deterministic on any host; links
    that do get created are real, so every assertion is about the filesystem.
    Runs without bea: `python -m unittest test_beancount_skills.TestLinkFailures`.
    """

    real_symlink = staticmethod(os.symlink)

    @staticmethod
    def denied(link) -> OSError:
        if os.name == "nt":
            return OSError(None, "A required privilege is not held by the client", str(SUITE), skills.ERROR_PRIVILEGE_NOT_HELD, str(link))
        return PermissionError(errno.EPERM, "Operation not permitted", str(link))

    def inject(self, fail):
        """Patch os.symlink: `fail(link)` returns an exception to raise, or None to really link."""

        def symlink(target, link, target_is_directory=False):
            error = fail(Path(link))
            if error is not None:
                raise error
            self.real_symlink(target, link, target_is_directory)

        patcher = mock.patch.object(skills.os, "symlink", symlink)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_denied_link_names_the_remedy_removes_new_directories_and_continues(self):
        fresh = self.root / "new home ü" / "agent dir" / "skills"
        self.inject(lambda link: self.denied(link) if fresh in link.parents else None)
        before = snapshot(self.dest)

        code, out, err = run("install", fresh, self.dest)

        self.assertEqual(code, 1)
        first = skills.expected_skills()[0]
        if os.name == "nt":
            self.assertIn(f"FAIL {fresh / first}: this account may not create symbolic links", err)
            self.assertIn("turn on Developer Mode", err)
            self.assertIn('"Create symbolic links" right', err)
            self.assertIn("not elevated", err)
            self.assertIn(f"python '{skills.SCRIPT}' install '{fresh}'", err)
        else:
            self.assertIn(f"FAIL {fresh / first}: permission denied", err)
        self.assertIn(f"Not installed in {fresh}: no suite link is installed there", err)
        self.assertFalse(os.path.lexists(self.root / "new home ü"), "directories this run created are removed")
        for path in (fresh, fresh.parent, fresh.parent.parent):
            self.assertIn(f"removed {path}, which this run had created", err)
        # The next destination still ran and installed.
        self.assertIn(f"OK {len(skills.expected_skills())} customer skills complete in {self.dest}", out)
        self.assertEqual(run("verify", self.dest)[0], 0)
        self.assertEqual(self.sentinel.read_text(), before["find-skills/SKILL.md"])

    def test_denied_first_link_in_an_existing_directory_changes_nothing(self):
        self.inject(self.denied)
        before = snapshot(self.root)

        code, _, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertIn(f"Not installed in {self.dest}: nothing was changed", err)
        self.assertEqual(snapshot(self.root), before)

    def test_access_denied_names_the_directory_not_the_symlink_privilege(self):
        self.inject(lambda link: PermissionError(errno.EACCES, "Permission denied", str(link)))

        code, _, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertIn(f"FAIL {self.dest / skills.expected_skills()[0]}: permission denied", err)
        self.assertIn(f"make {self.dest} writable by this account", err)
        self.assertNotIn("Developer Mode", err)
        self.assertIn(f"Not installed in {self.dest}: nothing was changed", err)

    def test_mid_install_failure_removes_only_this_runs_links(self):
        existing = self.link_suite(SUITE, skills.expected_skills()[:3])
        notes = self.dest / "notes ü.txt"
        notes.write_text("mine\n", encoding="utf-8")
        new = skills.expected_skills()[3:5]
        failing = skills.expected_skills()[5]
        self.inject(lambda link: OSError(errno.EIO, "Input/output error", str(link)) if link.name == failing else None)
        before = snapshot(self.dest)

        code, out, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertIn(f"FAIL {self.dest / failing}: could not be created", err)
        self.assertEqual(out.count("kept   "), 3)
        self.assertEqual(out.count("linked "), 2, "the links made before the failure were reported")
        for name in new:
            self.assertIn(f"removed {self.dest / name}, which this run had linked", err)
        self.assertIn(f"Not installed in {self.dest}: the 3 suite links that were already there were kept", err)
        self.assertEqual(snapshot(self.dest), before, "only this run's links are gone")
        for name in existing:
            self.assertTrue(skills.is_linked(self.dest / name), name)

    def test_entries_replaced_after_linking_are_left_in_place(self):
        self.link_suite(SUITE, skills.expected_skills()[:1])
        names = skills.expected_skills()
        mine, theirs, owned = (self.dest / name for name in names[1:4])
        elsewhere = self.root / "elsewhere"
        elsewhere.mkdir()

        def fail(link):
            if link.name != names[4]:
                return None
            # Something else replaces two of this run's links before it rolls back.
            mine.unlink()
            mine.mkdir()
            (mine / "SKILL.md").write_text("user's own\n")
            theirs.unlink()
            self.real_symlink(elsewhere, theirs, True)
            return self.denied(link)

        self.inject(fail)

        code, _, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertEqual((mine / "SKILL.md").read_text(), "user's own\n")
        self.assertEqual(theirs.resolve(), elsewhere.resolve())
        self.assertFalse(os.path.lexists(owned), "the link still owned by this run is removed")
        self.assertTrue(skills.is_linked(self.dest / names[0]), "the pre-existing link is kept")
        self.assertIn(f"left {mine} in place: it was replaced after this run linked it", err)
        self.assertIn(f"left {theirs} in place: it was replaced after this run linked it", err)
        self.assertIn(f"removed {owned}, which this run had linked", err)
        self.assertTrue(self.sentinel.is_file())

    def test_a_created_directory_that_gained_an_entry_is_kept_with_it(self):
        fresh = self.root / "new home ü" / "skills"
        names = skills.expected_skills()
        notes = fresh / "notes ü.txt"

        def fail(link):
            if link.name != names[2]:
                return None
            # Something else writes into the directory this run created.
            notes.write_text("written meanwhile\n", encoding="utf-8")
            return self.denied(link)

        self.inject(fail)

        code, _, err = run("install", fresh)

        self.assertEqual(code, 1)
        self.assertEqual(sorted(p.name for p in fresh.iterdir()), ["notes ü.txt"], "this run's links are gone")
        self.assertEqual(notes.read_text(encoding="utf-8"), "written meanwhile\n")
        for name in names[:2]:
            self.assertIn(f"removed {fresh / name}, which this run had linked", err)
        self.assertIn(f"left {fresh} in place: this run created it, but it is not empty", err)
        # Its parent is not removed out from under it either.
        self.assertNotIn(f"removed {fresh.parent}, which", err)
        self.assertIn(f"Not installed in {fresh}: no suite link is installed there", err)

    def test_denied_relink_restores_the_old_layout_link(self):
        [name] = self.link_suite(skills.OLD_LAYOUT, skills.expected_skills()[:1])
        self.inject(self.denied)
        before = snapshot(self.dest)

        code, _, err = run("install", self.dest)

        self.assertEqual(code, 1)
        self.assertEqual(snapshot(self.dest), before)
        self.assertTrue(skills.is_old_layout_link(self.dest / name))

    def blocked_copy(self, edit: str | None = None, home_name: str = "home dir ü"):
        """A copy of beancount-ask in a skills directory under HOME_NAME (spaced and
        non-ASCII by default): the directory, its backups directory, and the install
        and verify results."""
        home = self.root / home_name
        spaced = home / "skills"
        spaced.mkdir(parents=True)
        shutil.copytree(SUITE / "beancount-ask", spaced / "beancount-ask")
        if edit is not None:
            (spaced / "beancount-ask" / "SKILL.md").write_text(edit)
        with mock.patch.object(skills.Path, "home", return_value=home):
            install = run("install", spaced)
        return spaced, home / "beancount-skill-backups", install, run("verify", spaced)

    def test_printed_remedies_fit_the_platform_shell(self):
        spaced, backups, (code, _, conflict), (verify_code, _, incomplete) = self.blocked_copy()
        self.assertEqual((code, verify_code), (1, 1))
        self.assertIn("Nothing was changed", conflict)
        if os.name == "nt":
            self.assertNotIn("&&", conflict)
            # Single quotes: PowerShell expands `$` and backticks inside double quotes.
            self.assertIn(f"  New-Item -ItemType Directory -Force '{backups}' | Out-Null\n", conflict)
            self.assertIn(f"  Move-Item -LiteralPath '{spaced}\\<name>' '{backups}\\'\n", conflict)
            self.assertIn(f"Repair with: python '{skills.SCRIPT}' install '{spaced}'", incomplete)
            self.assertNotIn("python3", incomplete)
        else:
            self.assertIn(f"  mkdir -p {shlex.quote(str(backups))} && mv {shlex.quote(str(spaced))}/<name>", conflict)
            self.assertIn(f"Repair with: python3 {shlex.quote(str(skills.SCRIPT))} install {shlex.quote(str(spaced))}", incomplete)

    @unittest.skipUnless(os.name == "nt", NOT_THIS_PLATFORM + "Windows PowerShell only")
    def test_printed_windows_remedies_run_in_windows_powershell(self):
        # Characters PowerShell would otherwise expand (`$`, backtick), end a
        # quoted string (ASCII and typographic single quotes) or read as a
        # wildcard (`[`), beside spaces and non-ASCII: each must stay literal.
        home_name = "home $x `t 'q' it’s [b] ü"
        spaced, backups, (_, _, conflict), (_, _, incomplete) = self.blocked_copy(edit="edited\n", home_name=home_name)
        self.assertEqual(backups.parent.name, home_name)
        move = "; ".join(
            line.strip().replace("<name>", "beancount-ask")
            for line in conflict.splitlines()
            if line.startswith(("  New-Item", "  Move-Item"))
        )
        repair = re.search(r"Repair with: (.+?) \(after", incomplete).group(1)
        script = self.root / "remedy.ps1"
        # UTF-8 with BOM, so Windows PowerShell 5.1 reads the non-ASCII paths.
        script.write_text(f"$ErrorActionPreference = 'Stop'\n{move}\n& {repair}\nexit $LASTEXITCODE\n", encoding="utf-8-sig")
        result = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        backup = backups / "beancount-ask" / "SKILL.md"
        self.assertEqual(backup.read_text(), "edited\n")
        self.assertEqual(run("verify", spaced)[0], 0)
        # Nothing landed under a mangled spelling of the path.
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), sorted([home_name, "home", "ledger.beancount", "remedy.ps1"]))
        self.assertEqual(sorted(p.name for p in backups.parent.iterdir()), ["beancount-skill-backups", "skills"])


class TestVerify(Workspace):
    def test_complete_suite_passes_and_verify_writes_nothing(self):
        run("install", self.dest)
        copy = self.root / "copy"
        self.copy_suite(copy)
        state = lambda: (snapshot(self.dest), snapshot(copy), suite_snapshot(), self.ledger.read_bytes())  # noqa: E731
        before = state()
        code, out, err = run("verify", self.dest, copy)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(out.count(f"OK {len(skills.expected_skills())} customer skills complete"), 2)
        self.assertEqual(state(), before)

    def test_verify_notes_a_plugin_install_without_failing(self):
        run("install", self.dest)
        cached = self.root / "home/.codex/plugins/cache/beancount-io/beancount-io/0.1.0/skills/beancount-ask/SKILL.md"
        cached.parent.mkdir(parents=True)
        cached.write_text("x")
        # Path.home() reads HOME on POSIX and USERPROFILE on Windows.
        home = str(self.root / "home")
        with mock.patch.dict(os.environ, {"HOME": home, "USERPROFILE": home}):
            code, out, err = run("verify", self.dest)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("note: the beancount-io plugin also provides this suite to Codex", out)
        self.assertNotIn("Claude Code", out)

    def test_missing_reference_names_the_file_and_the_line_that_needs_it(self):
        self.copy_suite(self.dest)
        (self.dest / "beancount-close" / "references" / "close-checklist.md").unlink()
        before = snapshot(self.dest)
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertRegex(
            err,
            r"FAIL beancount-close/references/close-checklist\.md is missing "
            r"\(beancount-close/SKILL\.md:\d+ needs it\)",
        )
        self.assertEqual(err.count("close-checklist.md is missing"), 1)
        self.assertEqual(snapshot(self.dest), before)

    def test_reference_owned_by_a_sibling_is_attributed_to_that_sibling(self):
        self.copy_suite(self.dest)
        (self.dest / "beancount-import" / "references" / "dedup.md").unlink()
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertIn("FAIL beancount-import/references/dedup.md is missing", err)
        self.assertNotIn("beancount-importer-author/references/dedup.md", err)

    def test_shared_cli_reference_is_required_by_installed_workflows(self):
        self.copy_suite(self.dest)
        (self.dest / "beancount-init" / "references" / "bea-cli.md").unlink()
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertIn("FAIL beancount-init/references/bea-cli.md is missing", err)
        self.assertIn("beancount-reconcile/SKILL.md:", err)
        self.assertNotIn("FAIL beancount-reconcile/references/bea-cli.md", err)

    def test_add_skill_names_the_shared_contract_and_sibling_it_cannot_run_without(self):
        self.copy_suite(self.dest)
        (self.dest / "beancount-init" / "references" / "bea-cli.md").unlink()
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertRegex(err, r"FAIL beancount-init/references/bea-cli\.md is missing \(beancount-add/SKILL\.md:\d+ needs it\)")
        shutil.rmtree(self.dest / "beancount-init")
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertRegex(err, r"FAIL beancount-add refers to beancount-init \(beancount-add/SKILL\.md:\d+\), which is not installed")

    def test_missing_composed_sibling_is_reported_by_the_skill_that_needs_it(self):
        self.copy_suite(self.dest)
        shutil.rmtree(self.dest / "beancount-reconcile")
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertIn("FAIL beancount-reconcile: not installed", err)
        self.assertIn("FAIL beancount-close refers to beancount-reconcile", err)
        self.assertIn("beancount-reconcile/references/statement-formats.md is missing", err)

    def test_dangling_link_and_bad_frontmatter_are_failures(self):
        run("install", self.dest)
        (self.dest / "beancount-ask").unlink()
        (self.dest / "beancount-ask").symlink_to(self.root / "gone")
        (self.dest / "beancount-init").unlink()
        shutil.copytree(SUITE / "beancount-init", self.dest / "beancount-init")
        (self.dest / "beancount-init" / "SKILL.md").write_text("---\nname: init\n---\n")
        code, _, err = run("verify", self.dest)
        self.assertEqual(code, 1)
        self.assertIn("FAIL beancount-ask: link to missing", err)
        self.assertIn("FAIL beancount-init/SKILL.md: frontmatter needs `name: beancount-init`", err)

    def test_unrelated_skills_and_prose_file_names_do_not_fail(self):
        self.copy_suite(self.dest)
        own = self.dest / "beancount-custom" / "SKILL.md"
        own.parent.mkdir()
        own.write_text("---\nname: beancount-custom\ndescription: mine\n---\nSee references/nowhere.md\n")
        with (self.dest / "beancount-ask" / "SKILL.md").open("a") as handle:
            handle.write(
                "\nExamples: https://example.com/references/remote.md, ./ledger.beancount,"
                " MIGRATION.md, import.py.\n"
            )
        code, out, err = run("verify", self.dest)
        self.assertEqual((code, err), (0, ""))
        self.assertIn("beancount-custom: not part of this suite; left untouched", out)
        self.assertNotIn("find-skills", out)

    def test_missing_destination_fails(self):
        code, _, err = run("verify", self.root / "absent")
        self.assertEqual(code, 1)
        self.assertIn("does not exist", err)

    def test_a_destination_that_is_not_a_directory_is_named(self):
        stray = self.root / "file"
        stray.write_text("")
        (self.root / "dangling").symlink_to(self.root / "nowhere")
        for dest, reason in [
            (stray, f"FAIL {stray} is a file, not a directory\n"),
            (self.root / "dangling", f"links to {self.root / 'nowhere'} (target missing)\n"),
        ]:
            with self.subTest(dest=dest.name):
                code, _, err = run("verify", dest)
                self.assertEqual(code, 1)
                self.assertTrue(err.endswith(reason), err)
                self.assertNotIn("does not exist", err)


class TestBundle(Workspace):
    def test_each_bundle_installed_alone_has_every_reference_it_names(self):
        out = self.root / "bundles"
        before = suite_snapshot()
        code, _, err = run("bundle", out)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(suite_snapshot(), before, "bundling must not touch the checkout")
        names = skills.expected_skills()
        self.assertEqual(sorted(p.name for p in out.iterdir()), names)
        for name in names:
            with self.subTest(skill=name):
                alone = self.root / "alone" / name
                shutil.copytree(out / name, alone / name)
                missing_files, _ = skills.missing_references(alone, name, names, [name])
                self.assertEqual(missing_files, {})
                self.assertFalse((alone / name / "evals").exists())
                self.assertEqual((alone / name / "LICENSE").read_bytes(), (SUITE / "LICENSE").read_bytes())

    def test_a_missing_suite_license_is_refused_without_creating_output(self):
        source = self.root / "suite"
        self.copy_suite(source)
        (source / "LICENSE").unlink()
        out = self.root / "bundles"
        before = snapshot(source)
        with mock.patch.object(skills, "SOURCE_DIR", source):
            code, _, err = run("bundle", out)
        self.assertEqual(code, 1)
        self.assertIn("skills/LICENSE is missing", err)
        self.assertFalse(out.exists())
        self.assertEqual(snapshot(source), before)

    def test_a_sibling_bundle_beside_it_does_not_stand_in_for_a_vendored_reference(self):
        out = self.root / "bundles"
        run("bundle", out)
        # beancount-options sorts after beancount-init, so resolving in a shared
        # directory would find init's copy instead of vendoring one.
        shared = (SUITE / "beancount-init" / "references" / "bea-cli.md").read_bytes()
        self.assertEqual((out / "beancount-options" / "references" / "bea-cli.md").read_bytes(), shared)

    def test_a_reference_no_skill_owns_fails_the_build(self):
        source = self.root / "suite"
        self.copy_suite(source)
        with (source / "beancount-ask" / "SKILL.md").open("a") as handle:
            handle.write("\nRead beancount-init's `references/nowhere.md` first.\n")
        out = self.root / "bundles"
        with mock.patch.object(skills, "SOURCE_DIR", source):
            code, _, err = run("bundle", out)
        self.assertEqual(code, 1)
        # As in verify, a file no skill has is attributed to the skill that names it.
        self.assertRegex(
            err,
            r"FAIL beancount-ask: beancount-ask/references/nowhere\.md is missing \(beancount-ask/SKILL\.md:\d+ needs it\)",
        )
        self.assertIn("do not publish them", err)

    def test_a_non_empty_output_is_refused_without_writing(self):
        out = self.root / "bundles"
        out.mkdir()
        (out / "keep").write_text("mine\n")
        code, _, err = run("bundle", out)
        self.assertEqual(code, 1)
        self.assertIn("must be an empty or new directory", err)
        self.assertEqual([p.name for p in out.iterdir()], ["keep"])


class TestSuiteBundle(Workspace):
    def fixture(self):
        source = self.root / "source/skills"
        self.copy_suite(source)
        repo = source.parent
        shutil.copy2(SCRIPTS_DIR.parents[1] / "plugin.json", repo / "plugin.json")
        (repo / ".claude-plugin").mkdir()
        shutil.copy2(SCRIPTS_DIR.parents[1] / ".claude-plugin/marketplace.json", repo / ".claude-plugin/marketplace.json")
        return source

    def test_suite_keeps_every_authored_workflow_and_reference_once(self):
        out = self.root / "suite"
        before = suite_snapshot()
        code, _, err = run("suite", out)
        self.assertEqual(code, 0, err)
        self.assertEqual(sorted(p.name for p in (out / "skills").iterdir()), skills.expected_skills())
        for name in skills.expected_skills():
            self.assertEqual((out / "skills" / name / "SKILL.md").read_bytes(), (SUITE / name / "SKILL.md").read_bytes())
            for reference in (SUITE / name / "references").glob("*"):
                self.assertEqual((out / "skills" / name / "references" / reference.name).read_bytes(), reference.read_bytes())
            self.assertEqual(skills.skill_problems(out / "skills", name, skills.expected_skills(), skills.expected_skills()), [])
        self.assertEqual(list(out.rglob("LICENSE")), [out / "LICENSE"])
        self.assertEqual((out / "LICENSE").read_bytes(), (SUITE / "LICENSE").read_bytes())
        self.assertFalse(list(out.rglob("evals")))
        self.assertFalse((out / ".agents").exists())
        manifest = json.loads((out / "plugin.json").read_text())
        self.assertEqual(manifest["version"], json.loads((out / ".claude-plugin/plugin.json").read_text())["version"])
        self.assertEqual(manifest["version"], json.loads((out / "openclaw.plugin.json").read_text())["version"])
        self.assertNotIn("extensions", json.loads((out / "openclaw.plugin.json").read_text()))
        self.assertFalse((out / "package.json").exists())
        self.assertEqual(suite_snapshot(), before)
        second = self.root / "same-suite"
        self.assertEqual(run("suite", second)[0], 0)
        self.assertEqual(snapshot(out), snapshot(second))

    def test_manifest_drift_or_missing_contract_never_leaves_a_publishable_tree(self):
        source = self.fixture()
        manifest_path = source.parent / "plugin.json"
        manifest = json.loads(manifest_path.read_text())
        manifest["version"] = "99.0.0"
        manifest_path.write_text(json.dumps(manifest))
        out = self.root / "suite"
        with mock.patch.object(skills, "SOURCE_DIR", source):
            code, _, err = run("suite", out)
        self.assertEqual(code, 1)
        self.assertIn("disagree on version", err)
        self.assertFalse(out.exists())
        shutil.copy2(SCRIPTS_DIR.parents[1] / "plugin.json", manifest_path)
        (source / "beancount-init/references/bea-cli.md").unlink()
        with mock.patch.object(skills, "SOURCE_DIR", source):
            self.assertEqual(run("suite", out)[0], 1)
        self.assertFalse(out.exists())

    def test_hidden_credentials_are_excluded_and_reference_symlinks_refused(self):
        source = self.fixture()
        (source / "beancount-ask/.env").write_text("synthetic private configuration")
        out = self.root / "suite"
        with mock.patch.object(skills, "SOURCE_DIR", source):
            self.assertEqual(run("suite", out)[0], 0)
        self.assertFalse(list(out.rglob(".env")))
        reference = source / "beancount-ask/references/bql-recipes.md"
        reference.unlink()
        reference.symlink_to(self.ledger)
        with mock.patch.object(skills, "SOURCE_DIR", source):
            code, _, err = run("suite", self.root / "refused")
        self.assertEqual(code, 1)
        self.assertIn("symlinks are not suite content", err)
        self.assertFalse((self.root / "refused").exists())

    def test_existing_destination_is_preserved(self):
        out = self.root / "suite"
        out.mkdir()
        (out / "personal.txt").write_text("keep")
        before = snapshot(out)
        self.assertEqual(run("suite", out)[0], 1)
        self.assertEqual(snapshot(out), before)


@unittest.skipIf(
    os.name == "nt",
    NOT_THIS_PLATFORM + "ClawHub publication runs on Ubuntu only, and the fake clawhub is a POSIX script",
)
class TestClawHubWorkflow(Workspace):
    def release(self, mode="publish", scenario="missing", **changes):
        folder = self.root / "suite"
        self.assertEqual(run("suite", folder)[0], 0)
        publisher = self.root / "publisher/publish-clawhub-suite.py"
        publisher.parent.mkdir()
        shutil.copy2(SCRIPTS_DIR / "publish-clawhub-suite.py", publisher)
        version = json.loads((folder / "plugin.json").read_text())["version"]
        receipts = {"@fixture-owner/beancount-io": {version: {"attempt_id": "retained-attempt"}}} if scenario == "accepted-404" else {}
        publisher.with_name("clawhub-publications.json").write_text(json.dumps(receipts))
        executable = self.root / "bin/clawhub"
        executable.parent.mkdir()
        executable.write_text(
            "#!/usr/bin/env python3\n"
            "import json, os, sys, pathlib, hashlib\n"
            "args = sys.argv[1:]\n"
            "with open(os.environ['PUBLISH_CALLS'], 'a') as log: log.write(json.dumps(args)+'\\n')\n"
            "scenario=os.environ['SCENARIO']\n"
            "if 'inspect' in args:\n"
            "    if scenario in ('missing', 'upload-fails', 'accepted-404'):\n"
            "        print('Package not found or not visible to this account.', file=sys.stderr); sys.exit(1)\n"
            "    if scenario == 'pending':\n"
            "        print('Could not resolve latest version', file=sys.stderr); sys.exit(1)\n"
            "    folder=pathlib.Path(os.environ['SUITE_FOLDER'])\n"
            "    files=[{'path':p.relative_to(folder).as_posix(), 'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in folder.rglob('*') if p.is_file()]\n"
            "    if scenario == 'drift': files[0]['sha256']='0'*64\n"
            "    print(json.dumps({'version':{'version':json.loads((folder/'plugin.json').read_text())['version'],'files':files,'verification':{'scanStatus':'pending' if scenario == 'pending-release' else 'clean'}}}))\n"
            "elif scenario == 'upload-fails': sys.exit(7)\n"
            "else: print(json.dumps({'status':'pending-publication'}))\n"
        )
        executable.chmod(0o755)
        calls_file = self.root / "calls.jsonl"
        env = {
            **os.environ,
            "PATH": os.pathsep.join((str(executable.parent), str(Path(sys.executable).parent), os.environ["PATH"])),
            "CLAWHUB_OWNER": "fixture-owner", "CLAWHUB_MIT0_APPROVED": "true",
            "GITHUB_SHA": "a" * 40, "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REPOSITORY": "example/fixture", "PUBLISH_CALLS": str(calls_file),
            "SCENARIO": scenario, "SUITE_FOLDER": str(folder), **changes,
        }
        env.pop("CLAWHUB_TOKEN", None)
        result = subprocess.run([sys.executable, str(publisher), mode, str(folder)], env=env, capture_output=True, text=True)
        calls = [json.loads(line) for line in calls_file.read_text().splitlines()] if calls_file.exists() else []
        return result, calls

    def test_preview_is_one_credential_free_versioned_package(self):
        result, calls = self.release(mode="preview")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(calls), 1)
        call = calls[0]
        self.assertEqual(call[:3], ["--no-input", "package", "publish"])
        self.assertIn("--dry-run", call)
        self.assertEqual(call[call.index("--family") + 1], "bundle-plugin")
        self.assertEqual(call[call.index("--name") + 1], "@fixture-owner/beancount-io")
        self.assertEqual(call[call.index("--version") + 1], json.loads((self.root / "suite/plugin.json").read_text())["version"])

    def test_new_release_uploads_only_one_suite_with_provenance_and_waits(self):
        result, calls = self.release()
        self.assertEqual(result.returncode, 0, result.stderr)
        uploads = [call for call in calls if "publish" in call]
        self.assertEqual(len(uploads), 1)
        call = uploads[0]
        self.assertIn("--wait", call)
        self.assertEqual(call[call.index("--source-commit") + 1], "a" * 40)
        self.assertEqual(call[call.index("--source-repo") + 1], "example/fixture")
        self.assertNotIn("--force", call)
        self.assertNotIn("skill", call)

    def test_matching_public_release_is_skipped_without_upload(self):
        result, calls = self.release(scenario="same")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('"status": "unchanged"', result.stdout)
        self.assertEqual(len(calls), 1)
        self.assertIn("inspect", calls[0])

    def test_existing_version_with_different_bytes_is_refused(self):
        result, calls = self.release(scenario="drift")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("bump the shared suite version", result.stderr)
        self.assertTrue(all("publish" not in call for call in calls))

    def test_pending_lookup_error_stops_before_upload(self):
        result, calls = self.release(scenario="pending")
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(all("publish" not in call for call in calls))

    def test_visible_pending_release_is_not_republished_or_reported_complete(self):
        result, calls = self.release(scenario="pending-release")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("inspect the existing attempt", result.stderr)
        self.assertTrue(all("publish" not in call for call in calls))

    def test_accepted_first_release_stays_protected_when_registry_lookups_return_404(self):
        result, calls = self.release(scenario="accepted-404")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("follow that attempt without uploading again", result.stderr)
        self.assertIn("retained-attempt", result.stderr)
        self.assertEqual(len(calls), 1)
        self.assertIn("inspect", calls[0])

    def test_cli_publication_failure_is_propagated(self):
        result, _ = self.release(scenario="upload-fails")
        self.assertEqual(result.returncode, 7)

    def test_branch_event_and_approval_guards_run_before_registry_access(self):
        result, calls = self.release(GITHUB_REF="refs/heads/feature")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])

    def test_non_dispatch_event_is_refused_before_registry_access(self):
        result, calls = self.release(GITHUB_EVENT_NAME="push")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])

    def test_unapproved_license_is_refused_before_registry_access(self):
        result, calls = self.release(CLAWHUB_MIT0_APPROVED="false")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])


class TestUninstall(Workspace):
    def test_removes_only_links_into_this_checkout(self):
        run("install", self.dest)
        other = self.root / "other-dest"
        shutil.copytree(SUITE / "beancount-ask", other / "beancount-ask")
        (other / "beancount-close").symlink_to(self.root / "another-checkout" / "beancount-close")
        other_before = snapshot(other)
        ledger_before = self.ledger.read_bytes()

        code, out, _ = run("uninstall", self.dest, other)

        self.assertEqual(code, 0)
        self.assertEqual([p.name for p in self.dest.iterdir()], ["find-skills"])
        self.assertEqual(snapshot(other), other_before)
        self.assertEqual(self.ledger.read_bytes(), ledger_before)
        self.assertTrue(all((SUITE / name / "SKILL.md").is_file() for name in skills.expected_skills()))
        self.assertIn("kept    ", out)


class TestGitUpdatePath(Workspace):
    """The documented clone → install → pull --ff-only → install sequence."""

    def git(self, cwd: Path, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [
                "git", "-c", "user.name=Test", "-c", "user.email=test@example.com",
                # Personal hooks must not rewrite synthetic fixture commits.
                "-c", f"core.hooksPath={self.root / 'empty-hooks'}", *args,
            ],
            cwd=cwd,
            capture_output=True,
            text=True,
        )

    def git_ok(self, cwd: Path, *args: str) -> None:
        result = self.git(cwd, *args)
        self.assertEqual(result.returncode, 0, result.stderr)

    def setUp(self):
        super().setUp()
        if not shutil.which("git"):
            self.skipTest("git is not installed")
        doc = INSTALL_DOC.read_text(encoding="utf-8")
        clone = re.search(r'git clone (.+?) https://github\.com/bex-co/beancount-io\.git "\$SKILLS_SRC"', doc)
        sparse = re.search(r'git -C "\$SKILLS_SRC" sparse-checkout set (.+)', doc)
        self.assertIsNotNone(clone, "installation.md must show the clone command")
        self.assertIsNotNone(sparse, "installation.md must show the sparse-checkout command")

        self.origin = self.root / "origin"
        for name in skills.expected_skills():
            shutil.copytree(SUITE / name, self.origin / "skills" / name)
        (self.origin / "scripts" / "skills").mkdir(parents=True)
        shutil.copy2(SCRIPTS_DIR / "beancount-skills.py", self.origin / "scripts" / "skills")
        dev = self.origin / ".agents" / "skills" / "land" / "SKILL.md"
        dev.parent.mkdir(parents=True)
        dev.write_text("---\nname: land\ndescription: development only\n---\n")
        for args in (("init", "-q", "-b", "main"), ("add", "."), ("commit", "-qm", "suite")):
            self.git_ok(self.origin, *args)
        self.git_ok(self.origin, "config", "uploadpack.allowFilter", "true")

        self.src = self.root / "src"
        self.git_ok(self.root, "clone", "-q", *clone.group(1).split(), f"file://{self.origin}", str(self.src))
        self.git_ok(self.src, "sparse-checkout", "set", *sparse.group(1).split())
        self.script = self.src / "scripts" / "skills" / "beancount-skills.py"

    def cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, str(self.script), *args], capture_output=True, text=True)

    def commit_upstream(self, rel: str, text: str) -> None:
        (self.origin / rel).write_text(text)
        self.git_ok(self.origin, "commit", "-qam", f"update {rel}")

    @unittest.skipIf(
        os.name == "nt",
        NOT_THIS_PLATFORM + "rehearses the macOS/Linux `sh` upgrade block (TestOldLayoutUpgrade covers the relink)",
    )
    def test_the_documented_upgrade_relinks_an_install_from_the_old_layout(self):
        doc = INSTALL_DOC.read_text(encoding="utf-8")
        upgrade = re.search(r"<!-- upgrade -->\n```sh\n(.*?)\n```", doc, re.DOTALL)
        self.assertIsNotNone(upgrade, "installation.md must show the upgrade commands")
        # Upstream before w2/m42: the suite sat in skills/.claude/skills, and
        # the documented sparse checkout fetched `skills` only.
        origin = self.root / "old-origin"
        for name in skills.expected_skills():
            shutil.copytree(SUITE / name, origin / "skills" / ".claude" / "skills" / name)
        for args in (("init", "-q", "-b", "main"), ("add", "."), ("commit", "-qm", "old layout")):
            self.git_ok(origin, *args)
        self.git_ok(origin, "config", "uploadpack.allowFilter", "true")
        home, data = self.root / "home", self.root / "data"
        src = data / "beancount-io"
        self.git_ok(self.root, "clone", "-q", "--depth", "1", "--filter=blob:none", "--sparse", f"file://{origin}", str(src))
        self.git_ok(src, "sparse-checkout", "set", "skills")
        dests = [self.dest, home / ".agents" / "skills"]
        for dest in dests:
            dest.mkdir(parents=True, exist_ok=True)
            for name in skills.expected_skills():
                (dest / name).symlink_to(src.resolve() / "skills" / ".claude" / "skills" / name, target_is_directory=True)

        for name in skills.expected_skills():
            self.git_ok(origin, "mv", f"skills/.claude/skills/{name}", f"skills/{name}")
        (origin / "scripts" / "skills").mkdir(parents=True)
        shutil.copy2(SCRIPTS_DIR / "beancount-skills.py", origin / "scripts" / "skills")
        self.git_ok(origin, "add", "scripts")
        self.git_ok(origin, "commit", "-qm", "move the suite")

        result = subprocess.run(
            ["sh", "-c", upgrade.group(1)],
            env={**os.environ, "HOME": str(home), "XDG_DATA_HOME": str(data)},
            capture_output=True,
            text=True,
            timeout=120,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        count = len(skills.expected_skills())
        self.assertEqual(result.stdout.count("(moved from skills/.claude/skills)"), 2 * count)
        self.assertEqual(result.stdout.count(f"OK {count} customer skills complete"), 2)
        for dest in dests:
            for name in skills.expected_skills():
                self.assertEqual((dest / name).resolve(), (src / "skills" / name).resolve())
        self.assertTrue(self.sentinel.exists())

    def test_sparse_checkout_holds_the_customer_suite_only(self):
        self.assertFalse((self.src / ".agents").exists())
        result = self.cli("install", str(self.dest))
        self.assertEqual(result.returncode, 0, result.stderr)
        linked = sorted(p.name for p in self.dest.iterdir() if p.is_symlink())
        self.assertEqual(linked, skills.expected_skills())

    def test_update_keeps_local_edits_and_stops_on_overlapping_changes(self):
        self.assertEqual(self.cli("install", str(self.dest)).returncode, 0)
        ask = "skills/beancount-ask/SKILL.md"
        init = "skills/beancount-init/SKILL.md"
        local = (self.src / ask).read_text() + "\nMy local tweak.\n"
        (self.src / ask).write_text(local)

        self.commit_upstream(init, (self.origin / init).read_text() + "\nUpstream change.\n")
        self.git_ok(self.src, "pull", "-q", "--ff-only")
        self.assertEqual((self.src / ask).read_text(), local)
        self.assertIn("Upstream change.", (self.dest / "beancount-init" / "SKILL.md").read_text())

        self.commit_upstream(ask, (self.origin / ask).read_text() + "\nConflicting upstream.\n")
        pull = self.git(self.src, "pull", "-q", "--ff-only")
        self.assertNotEqual(pull.returncode, 0)
        self.assertIn("would be overwritten", pull.stderr)
        self.assertEqual((self.dest / "beancount-ask" / "SKILL.md").read_text(), local)

        reinstall = self.cli("install", str(self.dest))
        self.assertEqual(reinstall.returncode, 0, reinstall.stderr)
        self.assertIn("local changes in the source checkout", reinstall.stdout)
        self.assertIn("beancount-ask/SKILL.md", reinstall.stdout)
        self.assertTrue(self.sentinel.is_file())

    def test_install_links_skills_added_upstream(self):
        self.assertEqual(self.cli("install", str(self.dest)).returncode, 0)
        new = self.origin / "skills" / "beancount-budget" / "SKILL.md"
        new.parent.mkdir()
        new.write_text("---\nname: beancount-budget\ndescription: new\n---\n")
        self.git_ok(self.origin, "add", ".")
        self.git_ok(self.origin, "commit", "-qm", "add budget")
        self.git_ok(self.src, "pull", "-q", "--ff-only")

        result = self.cli("install", str(self.dest))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("linked", result.stdout)
        self.assertIn(f"OK {len(skills.expected_skills()) + 1} customer skills complete", result.stdout)
        self.assertTrue((self.dest / "beancount-budget").is_symlink())


def windows_guide_block(needle: str) -> str:
    """The one ```powershell block of the guide's Windows section that contains NEEDLE."""
    doc = INSTALL_DOC.read_text(encoding="utf-8")
    start = doc.index("\n## Windows (PowerShell)\n")
    end = doc.find("\n## ", start + 1)
    section = doc[start : end if end >= 0 else len(doc)]
    blocks = [textwrap.dedent(block) for block in re.findall(r"^ *```powershell\n(.*?)\n *```", section, re.M | re.S)]
    found = [block for block in blocks if needle in block]
    if len(found) != 1:
        raise AssertionError(f"installation.md's Windows section must have one powershell block with {needle!r}")
    return found[0]


@unittest.skipUnless(os.name == "nt", NOT_THIS_PLATFORM + "runs the guide's Windows PowerShell blocks")
class TestWindowsPowerShellGuide(unittest.TestCase):
    """The guide's Windows (PowerShell) blocks, run as written in Windows PowerShell 5.1.

    Only the clone URL changes, to a local origin holding this checkout's suite,
    so no network is needed. USERPROFILE, HOME and LOCALAPPDATA point into the
    run's directory, whose names contain spaces and non-ASCII characters; the
    real profile is never touched. Link creation must be allowed: the guide's
    probe fails the test rather than skipping it. TestLinkFailures covers the
    denied and interrupted paths on any host. This is installer evidence only,
    not proof that an agent discovers the skills.
    """

    URL = "https://github.com/bex-co/beancount-io.git"

    def setUp(self):
        temporary = scratch_dir()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.home = self.root / "home dir ü"
        self.src = self.root / "Local App Data é" / "beancount-io"
        self.dests = [self.home / ".claude" / "skills", self.home / ".agents" / "skills"]
        self.names = skills.expected_skills()
        self.env = {
            **os.environ,
            "USERPROFILE": str(self.home),
            "HOME": str(self.home),
            "LOCALAPPDATA": str(self.src.parent),
            "PYTHONIOENCODING": "utf-8",
            "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.com",
            "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.com",
        }
        self.origin = self.root / "origin"
        for name in self.names:
            shutil.copytree(SUITE / name, self.origin / "skills" / name)
        (self.origin / "scripts" / "skills").mkdir(parents=True)
        shutil.copy2(SCRIPTS_DIR / "beancount-skills.py", self.origin / "scripts" / "skills")
        (self.origin / "docs" / "skills").mkdir(parents=True)
        shutil.copy2(INSTALL_DOC, self.origin / "docs" / "skills")
        for args in (("init", "-q", "-b", "main"), ("add", "."), ("commit", "-qm", "suite"),
                     ("config", "uploadpack.allowFilter", "true")):
            self.git(self.origin, *args)
        # Unrelated entries that every step must leave byte-identical.
        self.seeded = {}
        for dest in self.dests:
            for path, text in ((dest / "my-own-skill" / "SKILL.md", "---\nname: my-own-skill\ndescription: mine\n---\n"),
                               (dest / "notes ü.txt", "mine ü\n")):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding="utf-8")
                self.seeded[path] = path.read_bytes()

    def git(self, cwd: Path, *args: str) -> str:
        result = subprocess.run(
            ["git", "-c", f"core.hooksPath={self.root / 'empty-hooks'}", *args],
            cwd=cwd, env=self.env, capture_output=True, text=True, encoding="utf-8",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def commit_upstream(self, rel: str, addition: str) -> None:
        path = self.origin / rel
        path.write_text(path.read_text(encoding="utf-8") + addition, encoding="utf-8")
        self.git(self.origin, "commit", "-qam", f"update {rel}")

    def powershell(self, block: str) -> tuple[list[int], str]:
        """Run BLOCK line by line in one Windows PowerShell session; each line's exit code and the output."""
        lines = [line for line in block.splitlines() if line.strip()]
        body = ["$ErrorActionPreference = 'Continue'", "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8"]
        for line in lines:
            # Reset so a cmdlet line reports 0, except where the line reads the
            # previous line's code, as the guide's guarded Remove-Item does.
            reset = [] if "$LASTEXITCODE" in line else ["$global:LASTEXITCODE = 0"]
            body += [*reset, line, 'Write-Output "@@exit $LASTEXITCODE"']
        script = self.root / "step.ps1"
        # UTF-8 with BOM, so Windows PowerShell 5.1 reads the script as UTF-8.
        script.write_text("\n".join(body) + "\n", encoding="utf-8-sig")
        result = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(script)],
            env=self.env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
        )
        output = result.stdout + result.stderr
        codes = [int(code) for code in re.findall(r"^@@exit (-?\d+)\s*$", result.stdout, re.M)]
        self.assertEqual(len(codes), len(lines), output)
        return codes, output

    def assert_linked(self, name: str) -> None:
        for dest in self.dests:
            entry = dest / name
            self.assertTrue(entry.is_symlink(), entry)
            self.assertEqual(entry.resolve(), (self.src / "skills" / name).resolve())

    def test_documented_lifecycle_with_spaces_and_unicode_paths(self):
        count = len(self.names)
        set_src = windows_guide_block("verify").splitlines()[0]
        self.assertIn("$SKILLS_SRC = ", set_src)

        codes, out = self.powershell(windows_guide_block("os.symlink"))
        self.assertEqual(codes, [0], out)
        self.assertIn("directory symlinks: allowed", out)

        get = windows_guide_block("git clone")
        self.assertIn(self.URL, get)
        codes, out = self.powershell(get.replace(self.URL, self.origin.as_uri()))
        self.assertEqual(codes, [0] * len(codes), out)
        self.assertEqual(out.count("linked "), 2 * count, out)
        self.assertEqual(out.count(f"OK {count} customer skills complete"), 2, out)
        for name in self.names:
            self.assert_linked(name)

        codes, out = self.powershell(windows_guide_block("verify"))
        self.assertEqual(codes, [0, 0], out)
        self.assertEqual(out.count(f"OK {count} customer skills complete"), 2, out)

        # An upstream change reaches every agent directory through one update;
        # the repeated install keeps every link.
        update = windows_guide_block("pull --ff-only\npython ")
        self.commit_upstream("skills/beancount-ask/SKILL.md", "\nUpstream update ü.\n")
        codes, out = self.powershell(update)
        self.assertEqual(codes, [0] * len(codes), out)
        self.assertEqual(out.count("kept   "), 2 * count, out)
        for dest in self.dests:
            self.assertIn("Upstream update ü.", (dest / "beancount-ask" / "SKILL.md").read_text(encoding="utf-8"))

        # A local edit shows through every link at once, blocks a plain pull of
        # an upstream change to the same file, and survives the stash sequence.
        init = self.src / "skills" / "beancount-init" / "SKILL.md"
        original = init.read_text(encoding="utf-8")
        init.write_text(original.replace("\n---\n", "\n---\n\nMy local note ü.\n", 1), encoding="utf-8")
        for dest in self.dests:
            self.assertIn("My local note ü.", (dest / "beancount-init" / "SKILL.md").read_text(encoding="utf-8"))
        self.commit_upstream("skills/beancount-init/SKILL.md", "\nUpstream init change.\n")
        codes, out = self.powershell(update)
        self.assertNotEqual(codes[2], 0, out)
        self.assertIn("would be overwritten", out)
        self.assertEqual(codes[3], 0, out)
        self.assertIn("local changes in the source checkout", out)
        codes, out = self.powershell(set_src + "\n" + windows_guide_block("stash pop"))
        self.assertEqual(codes, [0] * len(codes), out)
        for dest in self.dests:
            text = (dest / "beancount-init" / "SKILL.md").read_text(encoding="utf-8")
            self.assertIn("My local note ü.", text)
            self.assertIn("Upstream init change.", text)
        self.assertEqual(self.git(self.src, "stash", "list"), "")
        self.git(self.src, "checkout", "--", "skills")

        # A locally edited copy blocks install without changes; the guide's
        # move keeps it, and install then links the skill again.
        copy = self.dests[0] / "beancount-ask"
        copy.unlink()
        shutil.copytree(self.src / "skills" / "beancount-ask", copy)
        (copy / "SKILL.md").write_text("edited copy ü\n", encoding="utf-8")
        copy_files = snapshot(copy)
        codes, out = self.powershell(update)
        self.assertEqual(codes[-1], 1, out)
        self.assertIn(f"CONFLICT {copy} is a copy with local changes: modified SKILL.md", out)
        self.assertIn("Nothing was changed", out)
        self.assertEqual(snapshot(copy), copy_files)
        codes, out = self.powershell(windows_guide_block("Move-Item"))
        self.assertEqual(codes, [0, 0], out)
        backup = self.home / "beancount-skill-backups" / "beancount-ask"
        self.assertEqual(snapshot(backup), copy_files)
        codes, out = self.powershell(update)
        self.assertEqual(codes[-1], 0, out)
        self.assert_linked("beancount-ask")

        codes, out = self.powershell(windows_guide_block("uninstall"))
        self.assertEqual(codes, [0] * len(codes), out)
        self.assertEqual(out.count("removed "), 2 * count, out)
        self.assertFalse(self.src.exists(), "the guide's last step deletes the checkout")
        self.assertEqual([p for p in self.home.rglob("*") if p.is_symlink()], [])
        for dest in self.dests:
            self.assertEqual(sorted(p.name for p in dest.iterdir()), ["my-own-skill", "notes ü.txt"])
        self.assertEqual({path: path.read_bytes() for path in self.seeded}, self.seeded)
        self.assertEqual(snapshot(backup), copy_files)

    def test_remove_keeps_the_checkout_when_uninstall_fails(self):
        get = windows_guide_block("git clone").replace(self.URL, self.origin.as_uri())
        codes, out = self.powershell(get)
        self.assertEqual(codes, [0] * len(codes), out)
        (self.src / "scripts" / "skills" / "beancount-skills.py").write_text("raise SystemExit(3)\n", encoding="utf-8")
        codes, out = self.powershell(windows_guide_block("uninstall"))
        self.assertEqual(codes[-2:], [3, 3], out)
        self.assertTrue(self.src.is_dir(), "a failed uninstall must not delete the checkout")
        for name in self.names:
            self.assert_linked(name)


def june_expenses(ledger: Path) -> dict[str, Decimal]:
    """Independent of Beancount: sum June 2026 Expenses postings by account."""
    totals: dict[str, Decimal] = defaultdict(Decimal)
    in_june = False
    for line in ledger.read_text(encoding="utf-8").splitlines():
        header = re.match(r"(\d{4}-\d{2}-\d{2}) [*!]", line)
        if header:
            in_june = header.group(1).startswith("2026-06-")
            continue
        posting = re.match(r"\s+(Expenses:\S+)\s+(-?\d+\.\d+) USD", line)
        if in_june and posting:
            totals[posting.group(1)] += Decimal(posting.group(2))
    return dict(totals)


class TestFirstQueryWalkthrough(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = FIRST_QUERY_DOC.read_text(encoding="utf-8")
        cls.expected = june_expenses(FIXTURE)

    def test_documented_answer_matches_an_independent_sum_of_the_fixture(self):
        self.assertEqual(len(self.expected), 3)
        for account, amount in self.expected.items():
            self.assertRegex(self.doc, rf"{re.escape(account)}\s*\|\s*{amount} USD")

    def test_documented_query_returns_the_answer_and_leaves_the_ledger_unchanged(self):
        match = re.search(r'bea --file ledger\.beancount --json query "([^"]+)"', self.doc)
        self.assertIsNotNone(match, "first-query.md must show the re-runnable bea query")
        ci_check = load("ci_check", "ci-check.py")
        with contextlib.redirect_stderr(io.StringIO()):
            try:
                bea = bea_under_test(ci_check)
            except SystemExit:
                self.skipTest("bea is not available")
        with scratch_dir() as tmp:
            ledger = Path(tmp) / "ledger.beancount"
            shutil.copyfile(FIXTURE, ledger)
            before = ledger.read_bytes()
            result = subprocess.run(
                [*bea, "--file", str(ledger), "--json", "query", match.group(1)],
                capture_output=True,
                text=True,
                env=ci_check.env_without_global_bean_tools(),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(ledger.read_bytes(), before)
        rows = json.loads(result.stdout)["data"]["rows"]
        answer = {account: Decimal(total[0]["units"]["number"]) for account, total in rows}
        self.assertEqual(answer, self.expected)
        self.assertEqual(rows[0][0], "Expenses:Food:Groceries")


EXISTING_LEDGER_DOC = DOCS / "existing-ledger.md"
EXISTING_LEDGER_EXAMPLE = DOCS / "examples" / "existing-ledger"


def guide_block(doc: str, heading: str, language: str = "sh") -> str:
    """The first `language` fence under the `## heading` section of a guide."""
    section = re.search(rf"^## {re.escape(heading)}\n(.*?)(?=^## |\Z)", doc, re.MULTILINE | re.DOTALL)
    assert section is not None, f"missing section {heading!r}"
    fence = re.search(rf"```{language}\n(.*?)\n```", section.group(1), re.DOTALL)
    assert fence is not None, f"no {language} fence under {heading!r}"
    return fence.group(1)


class TestExistingLedgerGuide(unittest.TestCase):
    """docs/skills/existing-ledger.md, run as written on its synthetic books (w1/m42/t005).

    Every shell step a reader types runs in one script, with the reader's home
    and data directories under a scratch folder and the suite checkout where
    the installation guide puts it. Only the agent turns are skipped.
    """

    @classmethod
    def setUpClass(cls):
        cls.doc = EXISTING_LEDGER_DOC.read_text(encoding="utf-8")

    def test_the_documented_answer_is_an_independent_sum_of_the_fixture(self):
        total = Decimal(0)
        in_february = False
        for path in sorted(EXISTING_LEDGER_EXAMPLE.rglob("*.beancount")):
            for line in path.read_text(encoding="utf-8").splitlines():
                header = re.match(r"(\d{4}-\d{2}-\d{2}) [*!]", line)
                if header:
                    in_february = header.group(1).startswith("2026-02-")
                    continue
                posting = re.match(r"\s+Expenses:Groceries\s+(-?\d+\.\d+) USD", line)
                if in_february and posting:
                    total += Decimal(posting.group(1))
        self.assertEqual(total, Decimal("119.35"))
        self.assertIn(f"**{total} USD**", self.doc)

    def test_the_guide_runs_as_written_and_changes_no_ledger_file(self):
        ci_check = load("ci_check", "ci-check.py")
        with contextlib.redirect_stderr(io.StringIO()):
            try:
                bea = bea_under_test(ci_check)
            except SystemExit:
                self.skipTest("bea is not available")
        # Absolute, so the `bea` shim on PATH below cannot run itself.
        bea[0] = shutil.which(bea[0]) or bea[0]
        if shutil.which("shasum") is None or shutil.which("git") is None:
            self.skipTest(NOT_THIS_PLATFORM + "needs shasum and git")
        with scratch_dir() as tmp:
            home = Path(tmp) / "home"
            data = home / ".local" / "share"
            data.mkdir(parents=True)
            (data / "beancount-io").symlink_to(SCRIPTS_DIR.parents[1], target_is_directory=True)
            shim = Path(tmp) / "bin"
            shim.mkdir()
            (shim / "bea").write_text("#!/bin/sh\nexec " + " ".join(shlex.quote(part) for part in bea) + ' "$@"\n')
            (shim / "bea").chmod(0o755)
            script = "\n".join(
                [
                    "set -e",
                    guide_block(self.doc, "1. Install"),
                    guide_block(self.doc, "2. Copy the sample books and record their checksums"),
                    guide_block(self.doc, "3. Let bea read the ledger"),
                    "echo '--- ask'",
                    guide_block(self.doc, "4. Ask the agent about your books"),
                    "echo '--- confirm'",
                    guide_block(self.doc, "5. Confirm nothing changed"),
                ]
            )
            env = ci_check.env_without_global_bean_tools({
                "HOME": str(home),
                "BEA_CONFIG_DIR": str(Path(tmp) / "bea-config"),
                "XDG_CACHE_HOME": str(Path(tmp) / "cache"),
            })
            for name in ("XDG_DATA_HOME", "BEA_FILE", "PYTHONPATH", "BEA_ENGINE_PYTHON"):
                env.pop(name, None)
            env["PATH"] = f"{shim}{os.pathsep}{env['PATH']}"
            result = subprocess.run(
                ["bash", "-c", script], cwd=tmp, env=env, capture_output=True, text=True, timeout=300
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            books = home / "beancount-existing-ledger"
            out = result.stdout
            self.assertIn("ready", out.splitlines()[0])
            expected = guide_block(self.doc, "3. Let bea read the ledger", "text").splitlines()
            for line in expected[:4]:
                self.assertIn(line, out)
            self.assertIn(expected[4].split(": cd ")[0], out)
            answer = json.loads(out.split("--- ask\n", 1)[1].split("--- confirm", 1)[0])
            self.assertEqual(answer["data"]["rows"][0][0][0]["units"], {"number": "119.35", "currency": "USD"})
            confirm = out.split("--- confirm\n", 1)[1]
            self.assertIn("unchanged", confirm)
            self.assertTrue(all(line.startswith("??") for line in confirm.splitlines()[1:] if line.strip()))
            agents = (books / "AGENTS.md").read_text(encoding="utf-8")
            self.assertIn("run `PYTHONPATH=. bea --file household.beancount check` from this folder", agents)
            self.assertEqual((books / "CLAUDE.md").read_text(encoding="utf-8"), "@AGENTS.md\n")
            self.assertFalse((books / "__pycache__").exists())


def import_digest(hashed: str) -> str:
    """The 16 hex characters dedup.md's `<source>:sha256:` ids carry for this input."""
    return hashlib.sha256(hashed.encode()).hexdigest()[:16]


class TestAgentsRule(unittest.TestCase):
    def test_the_line_offered_for_a_users_own_agents_md_is_the_one_bea_writes(self):
        """Codex kept the yes in every run whose AGENTS.md held this line, and not on the skills alone (w2/143)."""

        def rules(path: Path) -> list[str]:
            text = " ".join(path.read_text(encoding="utf-8").split())
            return re.findall(r"- Propose every write[^.]*\.", text)

        references = SUITE / "beancount-init" / "references"
        written = rules(references / "agents-template.md")  # The new-ledger and the existing-ledger text.
        self.assertEqual(len(written), 2)
        self.assertEqual({*written, *rules(references / "bea-cli.md"), *rules(INSTALL_DOC)}, {written[0]})
        self.assertEqual([len(rules(path)) for path in (references / "bea-cli.md", INSTALL_DOC)], [1, 1])


class TestDedupConvention(unittest.TestCase):
    def test_the_lot_example_hashes_to_the_id_bea_writes(self):
        # bea hashes a source posting's lot with its units (w5/349); the
        # documented grammar importers follow must give the same id (w5/555).
        text = (SUITE / "beancount-import" / "references" / "dedup.md").read_text(encoding="utf-8")
        example = re.search(r'With a lot \([^)]*\): `([^`]+)` → `import-id: "csv:sha256:([0-9a-f]{16})"`', text)
        self.assertIsNotNone(example, "dedup.md must show a lot-bearing example")
        hashed, written = example.groups()
        self.assertEqual(hashed, "2026-05-07|10 AAPL {100 USD}|BUY AAPL|Assets:Broker:AAPL")
        self.assertEqual(import_digest(hashed), written)
        self.assertEqual(written, "d11701f46efbd599")

    def test_the_pdf_example_hashes_to_its_documented_id(self):
        text = (SUITE / "beancount-import" / "references" / "dedup.md").read_text(encoding="utf-8")
        example = re.search(r'input `([^`]+)` → `import-id: "pdf:sha256:([0-9a-f]{16})"`', text)
        self.assertIsNotNone(example, "dedup.md must show a PDF worked example")
        hashed, written = example.groups()
        self.assertEqual(hashed, "2026-06-03|-12.4 USD|STARBUCKS STORE 12345|Assets:Bank:Checking")
        self.assertEqual(import_digest(hashed), written)


class TestEvalDocuments(unittest.TestCase):
    """The synthetic statements and receipts behind the PDF and receipt evals."""

    @classmethod
    def setUpClass(cls):
        cls.generator = load("generate_eval_documents", "generate-eval-documents.py")

    def text(self, name: str) -> list[list[str]]:
        """The lines each page of a committed PDF shows, blank ones left out."""
        content = (SUITE / name).read_bytes().decode("ascii")
        shown = [re.findall(r"^\((.*)\) Tj T\*$", stream, re.M) for stream in re.findall(r"stream\n(.*?)\nendstream", content, re.S)]
        return [[re.sub(r"\\(.)", r"\1", line) for line in page if line.strip()] for page in shown]

    def rows(self, name: str) -> list[tuple[str, Decimal, str]]:
        """(date, ledger-sign amount, description) for each dated line of a statement, wrapped lines joined."""
        rows = []
        for line in (line for page in self.text(name) for line in page):
            dated = re.match(r"(\d\d)/(\d\d)   (.+?)\s{2,}([\d,]+\.\d\d)$", line)
            if dated:
                month, day, description, printed = dated.groups()
                # The deposits column ends past the withdrawals column.
                sign = 1 if len(line) > 60 else -1
                rows.append((f"2026-{month}-{day}", sign * Decimal(printed.replace(",", "")), description))
            elif rows and re.match(r" {8}[A-Z -]+[0-9]*$", line):
                date, amount, description = rows[-1]
                rows[-1] = (date, amount, f"{description} {line.strip()}")
        return rows

    def balances(self, name: str) -> tuple[Decimal, Decimal]:
        printed = "\n".join(line for page in self.text(name) for line in page)
        return tuple(
            Decimal(re.search(rf"{label} balance \S+\s+([\d,.]+)", printed)[1].replace(",", ""))
            for label in ("Opening", "Closing")
        )

    def test_the_committed_files_are_what_the_generator_writes(self):
        for name, build in self.generator.DOCUMENTS.items():
            with self.subTest(name=name):
                self.assertEqual((SUITE / name).read_bytes(), build())

    def test_every_document_an_eval_reads_comes_from_the_generator(self):
        committed = {
            path.relative_to(SUITE).as_posix()
            for pattern in ("*.pdf", "*.png")
            for path in SUITE.glob(f"beancount-*/evals/files/**/{pattern}")
        }
        self.assertEqual(committed, set(self.generator.DOCUMENTS))

    def test_each_pdf_object_sits_at_its_cross_reference_offset(self):
        for name in self.generator.DOCUMENTS:
            if not name.endswith(".pdf"):
                continue
            with self.subTest(name=name):
                content = (SUITE / name).read_bytes()
                offsets = [int(at) for at in re.findall(rb"^(\d{10}) 00000 n $", content, re.M)]
                self.assertTrue(offsets)
                for number, offset in enumerate(offsets, 1):
                    self.assertTrue(content[offset:].startswith(b"%d 0 obj\n" % number))
                self.assertTrue(content[int(re.search(rb"startxref\n(\d+)", content)[1]):].startswith(b"xref\n"))

    def test_the_receipt_image_holds_the_pixels_its_header_declares(self):
        content = (SUITE / "beancount-add/evals/files/eval22/receipt.png").read_bytes()
        width, height, depth, color = struct.unpack(">IIBB", content[16:26])
        length = struct.unpack(">I", content[33:37])[0]
        pixels = zlib.decompress(content[41:41 + length])
        self.assertEqual((depth, color, len(pixels)), (1, 0, height * (1 + (width + 7) // 8)))
        self.assertIn(0, pixels[1:])

    def test_only_the_misprinted_statement_fails_to_tie(self):
        gaps = {}
        for number in (32, 33, 34):
            name = f"beancount-import/evals/files/eval{number}_statement.pdf"
            opening, closing = self.balances(name)
            gaps[number] = closing - opening - sum(amount for _, amount, _ in self.rows(name))
        self.assertEqual(gaps, {32: 0, 33: Decimal("50.00"), 34: 0})

    def test_the_repeat_ledger_holds_the_ids_the_statement_lines_hash_to(self):
        # dedup.md's rule applied to the printed lines, so evals 35 and 36 start
        # from the ledger eval 32 ends with rather than from invented ids.
        expected = [
            import_digest(f"{date}|{amount.normalize():f} USD|{description}|Assets:Bank:Checking")
            for date, amount, description in self.rows("beancount-import/evals/files/eval32_statement.pdf")
        ]
        self.assertEqual(len(set(expected)), 8)
        ledger = (SUITE / "beancount-import/evals/files/eval35_ledger.beancount").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'import-id: "pdf:sha256:([0-9a-f]{16})"', ledger), expected)


RECIPE_MARK = re.compile(r"<!-- recipe: ([a-z0-9-]+) -->")


def single_quoted(text: str) -> str:
    """A POSIX single-quoted shell word, each `'` written as `'\\''` (bea-cli.md)."""
    return "'" + text.replace("'", "'\\''") + "'"


class TestBeaRecipes(unittest.TestCase):
    """Execute the shipped Markdown recipes against isolated synthetic books."""

    @classmethod
    def setUpClass(cls):
        cls.ci_check = load("ci_check", "ci-check.py")
        cls.bea = bea_under_test(cls.ci_check)
        # Keep the executable available even if its directory also has bean-*.
        cls.bea[0] = shutil.which(cls.bea[0]) or cls.bea[0]
        # The CI leg against the published minimum release sets this; the
        # default leg runs the checkout's bea, which also reports that version.
        cls.published = os.environ.get("SKILLS_BEA") == "published"
        # Every suite document that carries an executable recipe; names are
        # unique across them (test_recipe_names_are_unique_across_the_suite).
        cls.documents = "\n".join(
            text
            for path in sorted(SUITE.glob("beancount-*/**/*.md"))
            if RECIPE_MARK.search(text := path.read_text(encoding="utf-8"))
        )

    def setUp(self):
        temporary = scratch_dir()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.books = self.root / "books with spaces"
        self.books.mkdir()
        self.ledger = self.books / "household.beancount"
        self.target = self.books / "transactions" / "2026.bean"
        self.target.parent.mkdir()
        self.target.write_text("; Approved transaction destination\n")
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2023-01-01 open Assets:Checking USD\n"
            "2023-01-01 open Expenses:Dining USD\n"
            "2023-01-01 open Equity:OpeningBalances USD\n"
            'include "transactions/2026.bean"\n'
        )
        # A valid decoy catches accidental reliance on cwd discovery.
        self.decoy = self.root / "main.bean"
        self.decoy.write_bytes(self.ledger.read_bytes().replace(b'include "transactions/2026.bean"\n', b""))
        self.decoy_before = self.decoy.read_bytes()
        self.env = self.ci_check.env_without_global_bean_tools({
            "BEA_CONFIG_DIR": str(self.root / "bea-config"),
            "XDG_CONFIG_HOME": str(self.root / "xdg-config"),
            "XDG_CACHE_HOME": str(self.root / "xdg-cache"),
        })
        for name in ("BEA_FILE", "BEA_TOKEN", "BEA_ENGINE_PYTHON", "BEA_ENGINE_DIR"):
            self.env.pop(name, None)
        self.values = {
            "ledger": str(self.ledger),
            "target": "transactions/2026.bean",
            "open_target": self.ledger.name,
            "open_date": "2023-01-01",
            "account": "Assets:Checking",
            "batch": str(self.root / "confirmed.json"),
            "assertion_date": "2026-06-01",
            "amount": "-12.50 USD",
        }

    def block(self, name: str, language: str = "sh") -> str:
        match = re.search(
            rf"<!-- recipe: {re.escape(name)} -->\n```{language}\n(.*?)\n```",
            self.documents,
            re.DOTALL,
        )
        self.assertIsNotNone(match, f"Missing executable recipe {name}")
        return match.group(1)

    def recipe(self, name: str, *, succeeds: bool = True, envelope: bool = False,
               extra: tuple[str, ...] = (), drop: tuple[str, ...] = (), **values: str):
        """Run a shipped shell recipe; `values` update its `$placeholders` first,
        and `drop` removes adjacent words the reference says to leave out."""
        self.values.update(values)
        tokens = shlex.split(self.block(name))
        if drop:
            at = next((i for i in range(len(tokens)) if tokens[i:i + len(drop)] == list(drop)), None)
            self.assertIsNotNone(at, f"recipe {name} has no {' '.join(drop)} to leave out")
            del tokens[at:at + len(drop)]
        self.assertEqual(tokens[0], "bea")
        args = [Template(token).substitute(self.values) for token in tokens[1:]] + list(extra)
        result = subprocess.run(
            [*self.bea, *args], cwd=self.root, env=self.env,
            capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(self.decoy.read_bytes(), self.decoy_before)
        if succeeds:
            self.assertEqual(result.returncode, 0, result.stderr)
            answer = json.loads(result.stdout)
            return answer if envelope else answer["data"]
        self.assertNotEqual(result.returncode, 0, result.stdout)
        return result

    def shell_recipe(self, name: str, *, extra: tuple[str, ...] = (), **values: str):
        """Run a shipped recipe through `sh` the way an agent does: each value bound
        with the single-quoted assignment bea-cli.md's Statement text in commands
        describes, then the recipe exactly as written."""
        self.values.update(values)
        recipe = self.block(name)
        if extra:
            self.assertNotIn("\n", recipe, "extra arguments go on a one-line recipe")
            recipe = " ".join([recipe, *map(single_quoted, extra)])
        script = "\n".join([
            "bea() { " + " ".join(map(single_quoted, self.bea)) + ' "$@"; }',
            *(f"{key}={single_quoted(value)}" for key, value in self.values.items()),
            recipe,
        ])
        result = subprocess.run(
            ["sh", "-c", script], cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(self.decoy.read_bytes(), self.decoy_before)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["data"]

    def documented_meta(self, key: str, value: str, skill: str = "beancount-invoices") -> tuple[str, str]:
        """`--meta` and its argument as `skill` prints it for `key`, its placeholder filled the way
        bea-cli.md's Statement text in commands says; `shell_recipe` adds the outer single quotes."""
        text = (SUITE / skill / "SKILL.md").read_text(encoding="utf-8")
        printed = re.search(rf"`--meta '({key}:[^']*)'`", text)
        self.assertIsNotNone(printed, f"{skill} prints a --meta for {key}")
        if '"' in printed[1]:
            value = value.replace("\\", "\\\\").replace('"', '\\"')
        return "--meta", re.sub(r"<.*>", lambda _: value, printed[1])

    def query_recipe(self, name: str, **placeholders: str):
        """Run a shipped BQL recipe, filling its `<placeholder>` slots."""
        query = " ".join(self.block(name, "sql").split())
        for placeholder, value in placeholders.items():
            query = query.replace(placeholder, value)
        self.assertNotIn("<", query.replace("< ", ""), f"unfilled placeholder in {query}")
        return self.run_query(query)["rows"]

    def run_query(self, query: str) -> dict:
        """The `data` bea answers a BQL query with, on the ledger as it stands."""
        result = subprocess.run(
            [*self.bea, "--file", self.values["ledger"], "--json", "--no-input", "query", query],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["data"]

    def open_ledger(self, *accounts, body="", include=True):
        """Write the root ledger: these accounts, then `body`, then the destination's include."""
        opens = "".join(f"2026-01-01 open {account} USD\n" for account in accounts)
        tail = 'include "transactions/2026.bean"\n' if include else ""
        self.ledger.write_text(f'option "operating_currency" "USD"\n{opens}{body}{tail}')

    def batch(self, rows=None):
        rows = json.loads(self.block("batch-json", "json")) if rows is None else rows
        Path(self.values["batch"]).write_text(json.dumps(rows))
        return rows

    def csv(self, text: str, mapping: str):
        export = self.root / "export.csv"
        export.write_text(text)
        rules = self.books / "import-rules" / "checking.toml"
        rules.parent.mkdir()
        rules.write_text('[[rule]]\nmatch = "Coffee"\naccount = "Expenses:Dining"\n')
        self.values.update({
            "export": str(export), "mapping": mapping, "rules": str(rules),
            "date_format": "%Y-%m-%d", "duplicates": "review",
        })

    def test_csv_preview_apply_repeat_keeps_sign_rules_and_destination(self):
        self.csv(
            "Date,Description,Amount\n2026-05-07,Coffee,12.50\n",
            "date=Date,amount=Amount,narration=Description,sign=ledger",
        )
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        durable = self.values["rules"]
        draft = self.root / "draft-rules.toml"
        shutil.copyfile(durable, draft)
        Path(durable).unlink()
        self.values["rules"] = str(draft)
        preview = self.recipe("csv-preview")
        self.assertEqual(preview["rows"][0]["amount"], "-12.50 USD")
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        # Confirmation makes the rules durable; transient preview files can go.
        self.values["rules"] = durable
        shutil.copyfile(draft, durable)
        draft.unlink()
        self.recipe("csv-preview")
        applied = self.recipe("csv-apply")
        self.assertEqual(applied["written"], 1)
        self.assertEqual(self.ledger.read_bytes(), before[0])
        self.assertIn("Expenses:Dining", self.target.read_text())
        self.assertNotIn("Expenses:Uncategorized", self.target.read_text())
        written = self.target.read_bytes()
        repeat = self.recipe("csv-preview")
        self.assertEqual((repeat["ready"], repeat["duplicates"]), (0, 1))
        self.assertEqual(self.target.read_bytes(), written)
        self.recipe("check")

    def test_csv_time_of_day_that_varies_by_row_imports_with_the_date_format_left_out(self):
        # PostgreSQL's timestamptz text leaves a zero fraction out and writes an
        # hours-only offset that changes with daylight saving time, so no one
        # strptime format reads every row and the reference leaves the flag
        # out of both recipes (bea-import.md, The date format; w1/418).
        self.csv(
            "Date,Description,Amount\n"
            "2026-03-06 09:15:00-05,Coffee,12.50\n"
            "2026-03-09 18:40:12.25-04,Coffee,4.00\n",
            "date=Date,amount=Amount,narration=Description,sign=ledger",
        )
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        leave_out = ("--date-format", "$date_format")
        if self.published:
            # 0.5.0 and earlier read no time of day without the flag, so these
            # rows go through the batch recipe there (bea-cli.md, Version notes).
            refused = self.recipe("csv-preview", succeeds=False, drop=leave_out)
            self.assertIn("cannot parse date", refused.stdout + refused.stderr)
            self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
            return
        preview = self.recipe("csv-preview", drop=leave_out)
        self.assertEqual([row["date"] for row in preview["rows"]], ["2026-03-06", "2026-03-09"])
        self.assertTrue(any("leave --date-format unset" in note for note in preview["notes"]), preview["notes"])
        # Its date part is the order to check; its time part spells only the first row's.
        self.assertEqual(preview["date_format"].split(" ")[0], "%Y-%m-%d")
        # Typed, that format refuses the file, which is why the reference leaves it out.
        refused = self.recipe("csv-preview", succeeds=False, date_format=preview["date_format"])
        self.assertIn("cannot parse date", refused.stdout + refused.stderr)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        applied = self.recipe("csv-apply", drop=leave_out)
        self.assertEqual(applied["written"], 2)
        self.assertEqual(self.ledger.read_bytes(), before[0])
        written = self.target.read_text()
        self.assertIn('time: "09:15:00-05:00"', written)
        self.assertIn('time: "18:40:12.250000-04:00"', written)
        repeat = self.recipe("csv-preview", drop=leave_out)
        self.assertEqual((repeat["ready"], repeat["duplicates"]), (0, 2))
        self.assertEqual(self.target.read_text(), written)
        self.recipe("check")

    def zoned_csv(self, first: str, second: str) -> None:
        """An export whose time of day ends in a zone name, read on a computer
        outside the Eastern zone: strptime's `%Z` reads only UTC, GMT and the
        computer's own zone names (bea-import.md, The date format; w1/580)."""
        self.env["TZ"] = "America/Los_Angeles"
        self.csv(
            f"Date,Description,Amount\n{first},Coffee,12.50\n{second},Coffee,4.00\n",
            "date=Date,amount=Amount,narration=Description,sign=ledger",
        )

    def test_csv_time_ending_in_a_zone_name_imports_with_the_date_format_left_out(self):
        # Cash App writes EST, then EDT once daylight saving time starts.
        self.zoned_csv("2026-03-06 09:15:00 EST", "2026-03-09 18:40:12 EDT")
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        leave_out = ("--date-format", "$date_format")
        if self.published:
            # 0.5.0 and earlier read no time of day without the flag, so these
            # rows go through the batch recipe there (bea-cli.md, Version notes).
            refused = self.recipe("csv-preview", succeeds=False, drop=leave_out)
            self.assertIn("cannot parse date", refused.stdout + refused.stderr)
            self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
            return
        preview = self.recipe("csv-preview", drop=leave_out)
        self.assertEqual([row["date"] for row in preview["rows"]], ["2026-03-06", "2026-03-09"])
        zoned = [note for note in preview["notes"] if "EST as -05:00, EDT as -04:00" in note]
        self.assertTrue(zoned and "leave --date-format unset" in zoned[0], preview["notes"])
        self.assertEqual(preview["date_format"].split(" ")[0], "%Y-%m-%d")
        # Typed, its `%Z` refuses EST on this computer, which is why the reference leaves it out.
        refused = self.recipe("csv-preview", succeeds=False, date_format=preview["date_format"])
        self.assertIn("cannot parse date", refused.stdout + refused.stderr)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        applied = self.recipe("csv-apply", drop=leave_out)
        self.assertEqual(applied["written"], 2)
        self.assertEqual(self.ledger.read_bytes(), before[0])
        written = self.target.read_text()
        self.assertIn('time: "09:15:00-05:00"', written)
        self.assertIn('time: "18:40:12-04:00"', written)
        repeat = self.recipe("csv-preview", drop=leave_out)
        self.assertEqual((repeat["ready"], repeat["duplicates"]), (0, 2))
        self.assertEqual(self.target.read_text(), written)
        self.recipe("check")

    def test_csv_zone_name_bea_does_not_know_is_refused_at_its_row(self):
        # The reference sends such a source to the normalized batch path.
        self.zoned_csv("2026-03-06 09:15:00 UTC", "2026-03-09 18:40:12 CET")
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        refused = self.recipe("csv-preview", succeeds=False, drop=("--date-format", "$date_format"))
        said = refused.stdout + refused.stderr
        self.assertIn("cannot parse date", said)
        if not self.published:
            self.assertIn("Row 2 (line 3)", said)
            self.assertIn("no zone named 'CET'", said)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)

    def test_duplicate_window_reads_manual_entry_cli_does_not_flag(self):
        self.target.write_text(
            '2026-05-05 * "Coffee" "Manual card purchase"\n'
            "  Assets:Checking -12.50 USD\n  Expenses:Dining 12.50 USD\n"
            '\n2026-05-08 * "Imported Grocer" "Already recorded"\n'
            '  import-id: "ofx:other"\n  import-id-2: "bank:other"\n'
            "  Assets:Checking -5 USD\n  Expenses:Dining 5 USD\n"
        )
        self.csv(
            "Date,Payee,Amount\n2026-05-07,Coffee,-12.50\n",
            "date=Date,amount=Amount,payee=Payee,sign=bank",
        )
        before = self.target.read_bytes()
        preview = self.recipe("csv-preview")
        self.assertEqual(preview["possible_duplicates"], 0)
        self.values.update(window_start="2026-05-04", window_end="2026-05-10")
        rows = self.recipe("duplicate-window")["rows"]
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0][:3], ["2026-05-05", "Coffee", "Manual card purchase"])
        self.assertEqual(rows[0][4:], [None, None])
        self.assertEqual(rows[1][4:], ["ofx:other", "bank:other"])
        self.assertEqual(self.target.read_bytes(), before)

    def test_batch_preserves_metadata_in_target_and_rejects_invalid_batch_atomically(self):
        rows = self.batch()
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        invalid = {**rows[0], "date": "2026-05-08", "postings": [rows[0]["postings"][0]]}
        self.batch([*rows, invalid])
        self.recipe("batch", succeeds=False)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        self.batch(rows)
        self.recipe("batch")
        self.assertEqual(self.ledger.read_bytes(), before[0])
        self.assertIn('import-id: "ofx:2026050701"', self.target.read_text())
        self.recipe("balance")
        self.assertIn("2026-06-01 balance Assets:Checking", self.target.read_text())
        self.recipe("check")

    def test_recipe_names_are_unique_across_the_suite(self):
        names = RECIPE_MARK.findall(self.documents)
        self.assertEqual([n for n, count in Counter(names).items() if count > 1], [])

    def one_off(self, date: str = "2026-05-07", amount: str = "12.50", *, succeeds: bool = True,
                extra: tuple[str, ...] = ()):
        return self.recipe(
            "transaction", succeeds=succeeds, extra=extra, entry_date=date, payee="Pizzeria", narration="Dinner",
            posting_1=f"Expenses:Dining {amount} USD", posting_2="Assets:Checking",
        )

    def dinner(self, date: str, amount: str) -> None:
        """An entry already in the books, written as text for the reads under test."""
        with self.target.open("a", encoding="utf-8") as books:
            books.write(f'{date} * "Pizzeria" "Dinner"\n  Expenses:Dining {amount} USD\n  Assets:Checking\n')

    def test_one_off_transaction_lands_in_the_included_destination_and_is_found_again(self):
        # Decoys at another amount and outside the three-day window.
        self.dinner("2026-05-07", "12.51")
        self.dinner("2026-05-11", "12.50")
        before = self.ledger.read_bytes()
        self.one_off()
        self.assertEqual(self.ledger.read_bytes(), before)
        self.assertEqual(self.target.read_text().count('2026-05-07 * "Pizzeria" "Dinner"'), 2)
        # The add skill's duplicate read: the same signed amount on the account,
        # within ±3 days, and nothing else.
        rows = self.recipe(
            "already-recorded", number="-12.50", currency="USD", window_start="2026-05-04", window_end="2026-05-10"
        )["rows"]
        self.assertEqual([(r[0], r[3]) for r in rows], [("2026-05-07", "-12.50")])
        self.assertTrue(rows[0][5].endswith(self.values["target"]))
        # Its destination read names the included file that holds the postings.
        destination = self.recipe("entry-destination")["rows"]
        self.assertEqual(len(destination), 1)
        self.assertTrue(destination[0][0].endswith(self.values["target"]))

    def test_client_and_project_keys_are_read_from_payee_history_and_written_as_metadata(self):
        with self.target.open("a", encoding="utf-8") as books:
            books.write(
                '2026-04-02 * "Pizzeria" "Team lunch"\n  client: "acme"\n'
                "  Expenses:Dining 30.00 USD\n  Assets:Checking\n"
                '2026-04-09 * "Pizzeria" "Team lunch"\n  client: "acme"\n'
                "  Expenses:Dining 20.00 USD\n  Assets:Checking\n"
                '2026-04-16 * "Pizzeria" "Dinner"\n  Expenses:Dining 10.00 USD\n  Assets:Checking\n'
                '2026-04-20 * "Cafe" "Coffee"\n  client: "globex"\n  Expenses:Dining 4.00 USD\n  Assets:Checking\n'
            )
        # Only the payee's own income/expense postings count, grouped by value,
        # with its unattributed entry as its own row; the other payee's never.
        rows = self.recipe("dimension-prior", payee="Pizzeria")["rows"]
        self.assertEqual(rows, [["acme", None, 2], [None, None, 1]])
        # The approved key rides on the one-off recipe as transaction metadata.
        self.recipe("transaction", extra=self.documented_meta("client", "acme", "beancount-add"),
                    entry_date="2026-05-07", payee="Pizzeria", narration="Team lunch",
                    posting_1="Expenses:Dining 12.50 USD", posting_2="Assets:Checking")
        self.assertIn('client: "acme"', self.target.read_text())
        # A split whose postings belong to different projects goes through the batch.
        self.batch([{
            "date": "2026-05-08", "flag": "*", "payee": "Figma", "narration": "Seats",
            "postings": [
                {"account": "Expenses:Dining", "units": {"number": "30.00", "currency": "USD"},
                 "meta": {"project": "site"}},
                {"account": "Expenses:Dining", "units": {"number": "20.00", "currency": "USD"},
                 "meta": {"project": "internal"}},
                {"account": "Assets:Checking", "units": {"number": "-50.00", "currency": "USD"}},
            ],
        }])
        self.recipe("batch")
        self.recipe("check")
        rows = self.recipe("dimension-prior", payee="Figma")["rows"]
        self.assertEqual(sorted(rows, key=str), sorted([[None, "site", 1], [None, "internal", 1]], key=str))
        self.assertEqual(self.recipe("dimension-prior", payee="Pizzeria")["rows"][0], ["acme", None, 3])
        # No attributed history leaves nothing to propose: a new payee reads
        # empty, and one with only unattributed entries reads no value.
        self.assertEqual(self.recipe("dimension-prior", payee="Bakery")["rows"], [])
        with self.target.open("a", encoding="utf-8") as books:
            books.write('2026-05-09 * "Bakery" "Bread"\n  Expenses:Dining 3.00 USD\n  Assets:Checking\n')
        self.assertEqual(self.recipe("dimension-prior", payee="Bakery")["rows"], [[None, None, 1]])

    def test_project_named_by_a_year_is_one_project_however_it_was_written(self):
        with self.target.open("a", encoding="utf-8") as books:
            # What an unquoted `--meta 'project:2026'` wrote before w1/730: a number.
            books.write('2026-06-02 * "Hotel" "Offsite"\n  project: 2026\n  Expenses:Dining 200.00 USD\n  Assets:Checking\n')
        self.shell_recipe(
            "transaction", extra=self.documented_meta("project", "2026", "beancount-add"), entry_date="2026-06-03",
            payee="Hotel", narration="Offsite", posting_1="Expenses:Dining 50.00 USD", posting_2="Assets:Checking",
        )
        self.assertIn('project: "2026"', self.target.read_text(encoding="utf-8"))
        self.assertEqual(self.recipe("dimension-prior", payee="Hotel")["rows"], [[None, "2026", 2]])
        ((project, side, total),) = self.query_recipe("dimension-pnl", **{"'client'": "'project'"})
        self.assertEqual((project, side, total[0]["units"]["number"]), ("2026", "Expenses", "250.00"))

    def test_statement_text_with_quotes_and_shell_metacharacters_round_trips(self):
        # Payees and notes copied from a statement, bound as bea-cli.md's
        # Statement text in commands shows and run through a real shell.
        reference = (SUITE / "beancount-init" / "references" / "bea-cli.md").read_text(encoding="utf-8")
        self.assertIn("payee=" + single_quoted("Trader Joe's"), reference)
        payees = ["Trader Joe's", "'Ohana Poke", "Venmo $(touch substituted)", "Zelle `touch substituted`",
                  'The "Best" Cafe', "Trader Joe"]
        for day, payee in enumerate(payees, 1):
            self.shell_recipe(
                "transaction", extra=("--meta", "client:acme") if payee == "Trader Joe's" else (),
                entry_date=f"2026-05-0{day}", payee=payee, narration=f"{payee} purchase",
                posting_1=f"Expenses:Dining {day}.00 USD", posting_2="Assets:Checking",
            )
        note = "Card renamed 'Joint' at $5/mo; see `statement`"
        self.shell_recipe("note", note_date="2026-05-08", note=note)
        self.recipe("check")
        self.assertFalse((self.root / "substituted").exists())
        for day, payee in enumerate(payees, 1):
            with self.subTest(payee=payee):
                rows = self.recipe("already-recorded", number=f"-{day}.00", currency="USD",
                                   window_start=f"2026-05-0{day}", window_end=f"2026-05-0{day}")["rows"]
                self.assertEqual([(r[1], r[2]) for r in rows], [(payee, f"{payee} purchase")])
                if '"' not in payee:
                    # Each read finds only that payee's own entry.
                    expected = [["acme", None, 1]] if payee == "Trader Joe's" else [[None, None, 1]]
                    self.assertEqual(self.shell_recipe("dimension-prior", payee=payee)["rows"], expected)
        self.assertIn(f'2026-05-08 note Assets:Checking "{note}"', self.target.read_text())
        # A query written by hand goes on stdin through a quoted heredoc.
        rows = self.shell_recipe("query-on-stdin")["rows"]
        self.assertEqual([r[0] for r in rows], ["2026-05-01"])

    def test_one_off_write_outside_the_included_files_is_refused_and_creates_nothing(self):
        orphan = self.books / "transactions" / "orphan.bean"
        orphan.write_text("; not included by the root\n")
        before = (self.ledger.read_bytes(), self.target.read_bytes(), orphan.read_bytes())
        for destination in ("transactions/orphan.bean", "transactions/missing.bean"):
            with self.subTest(destination=destination):
                self.values["target"] = destination
                refused = self.one_off(succeeds=False)
                self.assertIn("is not included by", refused.stdout + refused.stderr)
                self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes(), orphan.read_bytes()), before)
        self.assertFalse((self.books / "transactions" / "missing.bean").exists())

    def test_open_accounts_lists_unused_accounts_and_drops_closed_ones(self):
        rows = self.recipe("open-accounts")["rows"]
        self.assertEqual([r[0] for r in rows], ["Assets:Checking", "Equity:OpeningBalances", "Expenses:Dining"])
        with self.ledger.open("a", encoding="utf-8") as root:
            root.write("2026-05-01 close Equity:OpeningBalances\n")
        self.assertEqual(
            [r[0] for r in self.recipe("open-accounts")["rows"]], ["Assets:Checking", "Expenses:Dining"]
        )

    def test_close_over_a_balance_is_read_first_and_refused(self):
        # The skill reads the balance itself, because bea 0.3.1 writes the close
        # anyway; the checkout's bea refuses it until the account is empty.
        self.dinner("2026-05-07", "12.50")
        rows = self.recipe("balance-before-close", account="Expenses:Dining", close_date="2026-05-31")["rows"]
        self.assertEqual(rows, [["USD", "12.50"]])
        before = self.ledger.read_bytes()
        if self.published:
            # 0.3.1 writes the close over the balance, which is why the skill
            # reads the balance itself (bea-cli.md, Version notes).
            self.assertEqual(self.recipe("close")["written"], 1)
            self.assertIn("2026-05-31 close Expenses:Dining", self.ledger.read_text())
            return
        refused = self.recipe("close", succeeds=False)
        self.assertIn("still holds 12.50 USD on 2026-05-31", refused.stdout + refused.stderr)
        self.assertEqual(self.ledger.read_bytes(), before)
        # Emptied by a posting on the close date, which still counts, it closes;
        # a later posting is refused and writes nothing.
        self.one_off(date="2026-05-31", amount="-12.50")
        self.assertEqual(self.recipe("balance-before-close")["rows"], [["USD", "0.00"]])
        self.assertEqual(self.recipe("close")["written"], 1)
        self.assertIn("2026-05-31 close Expenses:Dining", self.ledger.read_text())
        target = self.target.read_bytes()
        self.one_off(date="2026-06-01", amount="1.00", succeeds=False)
        self.assertEqual(self.target.read_bytes(), target)

    def test_price_repeat_writes_nothing_and_note_lands_in_destination(self):
        quote = {"price_date": "2026-05-07", "commodity": "VTI", "price": "285.40 USD"}
        self.assertEqual(self.recipe("price", **quote)["written"], 1)
        self.assertEqual(self.recipe("price")["written"], 0)
        # A different quote for the same day is refused unless the user asks
        # for another one (`--force`, which the recipe deliberately omits).
        refused = self.recipe("price", succeeds=False, price="286.00 USD")
        self.assertIn("Pass --force to record another quote", refused.stdout + refused.stderr)
        self.assertEqual(self.target.read_text().count("2026-05-07 price VTI"), 1)
        self.recipe("note", note_date="2026-05-08", note="Account number changed")
        self.assertIn('2026-05-08 note Assets:Checking "Account number changed"', self.target.read_text())
        self.recipe("check")

    def documents_option(self) -> Path:
        """Declare `option "documents"` on the root; return the checking account's folder."""
        self.ledger.write_text('option "documents" "documents"\n' + self.ledger.read_text())
        folder = self.books / "documents" / "Assets" / "Checking"
        folder.mkdir(parents=True)
        return folder

    def documents_listed(self) -> list[tuple[Path, int]]:
        return sorted((Path(name).resolve(), listed) for name, listed in self.recipe("documents-listed")["rows"])

    def test_a_statement_filed_in_the_documents_layout_is_listed_once_with_no_directive(self):
        # w1/431: the option lists a dated file in its account folder by itself, so
        # the statement is attached before any write and a directive repeats it.
        statement = self.documents_option() / "2026-05-31.statement.pdf"
        statement.write_bytes(b"%PDF-1.4\n")
        self.assertEqual(self.documents_listed(), [(statement.resolve(), 1)])
        self.recipe("check")
        before = self.target.read_bytes()
        written = self.recipe("document", document_date="2026-05-31",
                              document_path="../documents/Assets/Checking/2026-05-31.statement.pdf")
        self.recipe("check")
        if self.published:
            # The repeat Attach a document forbids: on 0.5.0 and earlier bea
            # check stays green, and only documents-listed shows it twice.
            self.assertEqual(self.documents_listed(), [(statement.resolve(), 2)])
            return
        # w1/460: later releases answer it at the option's line and write nothing.
        self.assertEqual((written["written"], written["duplicate"], written["source"]["option"]), (0, True, "documents"))
        self.assertEqual(self.target.read_bytes(), before)
        self.assertEqual(self.documents_listed(), [(statement.resolve(), 1)])

    def test_a_statement_outside_the_documents_layout_takes_one_directive(self):
        folder = self.documents_option()
        kept = self.books / "statements" / "May statement.pdf"  # kept where it is, under the ledger
        undated = folder / "statement-2026-05.pdf"  # in the account folder, but no leading date
        kept.parent.mkdir()
        for path in (kept, undated):
            path.write_bytes(b"%PDF-1.4\n")
        self.assertEqual(self.documents_listed(), [])
        for path in (kept, undated):
            written = self.recipe("document", document_date="2026-05-31",
                                  document_path=os.path.relpath(path, self.target.parent))
            self.assertEqual(written["written"], 1)
        self.recipe("check")
        self.assertEqual(self.documents_listed(), sorted((path.resolve(), 1) for path in (kept, undated)))
        kept.unlink()
        self.recipe("check", succeeds=False)

    def receipt(self) -> tuple[str, tuple[str, str]]:
        """beancount-add's worked receipt: the copy's file name, and the link its entry and document share."""
        example = (SUITE / "beancount-add" / "references" / "receipts.md").read_text(encoding="utf-8")
        entry = re.search(r'\d{4}-\d\d-\d\d \* "[^"]+" "[^"]+" \^(\S+)', example)
        account, folder, name, link = re.search(r'document (\S+) "documents/([^"]+)/([^"/]+)" \^(\S+)', example).groups()
        self.assertEqual(entry[1], link, "the example's entry and document share one link")
        self.assertEqual(folder, account.replace(":", "/"), "the example files it under the paying account")
        self.assertIn('`--link "$document_link"`', self.documents, "bea-cli.md says how to link both")
        return name, ("--link", link)

    def test_a_receipt_shares_a_link_with_its_entry_and_check_needs_the_file(self):
        name, link = self.receipt()
        kept = self.documents_option() / name
        kept.write_bytes(b"%PDF-1.4\n")
        self.one_off(extra=link)
        self.recipe("document", extra=link, document_date="2026-05-07",
                    document_path=os.path.relpath(kept, self.target.parent))
        written = self.target.read_text()
        self.assertRegex(written, rf'(?m)^2026-05-07 \* "Pizzeria" "Dinner" \^{link[1]}$')
        self.assertRegex(written, rf'(?m)^2026-05-07 document Assets:Checking "[^"]+" \^{link[1]}$')
        # The option finds only dated names, so the directive is the one listing.
        # This strict read also needs a ledger that passes its check.
        self.assertEqual(self.documents_listed(), [(kept.resolve(), 1)])
        kept.unlink()
        failed = self.recipe("check", succeeds=False)
        self.assertIn(name, failed.stdout + failed.stderr)

    def test_a_dated_receipt_in_the_documents_layout_cannot_carry_the_link(self):
        # Why the skill names a receipt's copy `receipt-…` and not by its date.
        folder = self.documents_option()
        _, link = self.receipt()
        dated = folder / "2026-05-07.pizzeria.pdf"
        dated.write_bytes(b"%PDF-1.4\n")
        values = {"document_date": "2026-05-07", "document_path": os.path.relpath(dated, self.target.parent)}
        if self.published:
            # 0.5.0 and earlier write it, and the file is then listed twice.
            self.recipe("document", extra=link, **values)
            self.assertEqual(self.documents_listed(), [(dated.resolve(), 2)])
            return
        before = self.target.read_bytes()
        self.recipe("document", succeeds=False, extra=link, **values)
        self.assertEqual(self.target.read_bytes(), before)

    def test_a_later_csv_finds_pdf_rows_by_id_or_by_the_cross_source_review(self):
        # dedup.md's two worked rows: the same wording matches across sources by
        # digest; the bank's other wording a day later matches only by Layer 2c.
        text = (SUITE / "beancount-import" / "references" / "dedup.md").read_text(encoding="utf-8")
        digest = re.search(r"input `2026-06-03\|[^`]+` → `import-id: \"pdf:sha256:([0-9a-f]{16})\"`", text)[1]
        later = re.search(r"a July CSV export offers `([^`]+)`", text)[1].split(", ")
        account = "Assets:Bank:Checking"
        self.open_ledger(account, "Expenses:Dining", "Expenses:Uncategorized")
        self.target.write_text(
            f'2026-06-03 * "STARBUCKS STORE 12345"\n  import-id: "pdf:sha256:{digest}"\n'
            f"  {account}  -12.40 USD\n  Expenses:Dining  12.40 USD\n"
        )
        self.csv(
            f"Date,Amount,Description\n2026-06-03,-12.40,Starbucks  Store 12345\n{','.join(later)}\n",
            "date=Date,amount=Amount,narration=Description,sign=bank",
        )
        rows = self.recipe("csv-preview", account=account)["rows"]
        self.assertEqual(
            [(row["status"], bool(row["match"])) for row in rows],
            [("possible_duplicate" if self.published else "duplicate", True), ("new", False)],
        )
        # The CLI calls the second row new, so the skill's own read has to show the pair.
        window = {
            edge: (datetime.fromisoformat(later[0]) + timedelta(days=days)).date().isoformat()
            for edge, days in (("window_start", -3), ("window_end", 3))
        }
        listed = self.recipe("duplicate-window", **window)["rows"]
        self.assertEqual([(row[0], row[4]) for row in listed], [("2026-06-03", f"pdf:sha256:{digest}")])
        self.assertIn("-12.4", str(listed[0][3]))

    def test_a_document_outside_the_ledger_directory_is_not_attached_in_place(self):
        outside = self.root / "Downloads" / "2026-05-31.statement.pdf"
        outside.parent.mkdir()
        outside.write_bytes(b"%PDF-1.4\n")
        before = self.target.read_bytes()
        values = {"document_date": "2026-05-31", "document_path": os.path.relpath(outside, self.target.parent)}
        if self.published:
            # Version notes: 0.3.1 writes the path, and the next check fails on it.
            self.recipe("document", **values)
            failed = self.recipe("check", succeeds=False)
            self.assertIn("outside the ledger directory", failed.stdout + failed.stderr)
        else:
            refused = self.recipe("document", succeeds=False, **values)
            self.assertIn("outside the ledger directory", refused.stdout + refused.stderr)
            self.assertEqual(self.target.read_bytes(), before)

    def test_failed_assertion_leaves_prior_batch_and_resume_does_not_replay_it(self):
        self.batch()
        self.recipe("batch")
        written = self.target.read_bytes()
        self.values["amount"] = "-99 USD"
        self.recipe("balance", succeeds=False)
        self.assertEqual(self.target.read_bytes(), written)
        self.values["amount"] = "-12.50 USD"
        self.recipe("balance")
        self.assertEqual(self.target.read_text().count('import-id: "ofx:2026050701"'), 1)
        self.recipe("check")

    def test_a_nounused_ledger_stages_the_open_then_writes_its_first_posting(self):
        self.ledger.write_text(
            self.ledger.read_text().replace(
                'option "operating_currency" "USD"\n',
                'option "operating_currency" "USD"\nplugin "beancount.plugins.nounused"\n',
            )
        )
        self.target.write_text(
            '2026-01-02 * "Opening"\n  Assets:Checking 100.00 USD\n  Equity:OpeningBalances\n'
            '2026-01-03 * "Lunch"\n  Assets:Checking -10.00 USD\n  Expenses:Dining\n'
        )
        self.recipe("check")
        self.values.update(account="Expenses:Uncategorized", open_date="2026-01-01")
        before = self.ledger.read_bytes()

        # The same refusal and staging, for an open that declares its role.
        role = {"account": "Assets:AccountsReceivable", "role": "operating"}
        if not self.published:
            refused = self.recipe("open-with-role", succeeds=False, **role)
            self.assertIn("Unused account 'Assets:AccountsReceivable'", refused.stdout + refused.stderr)
            self.assertEqual(self.ledger.read_bytes(), before)
            self.recipe("open-staged", extra=("--meta", "cash-flow-role:operating"))
            self.assertIn('open Assets:AccountsReceivable\n  cash-flow-role: "operating"\n', self.ledger.read_text())
            self.ledger.write_bytes(before)
        self.values["account"] = "Expenses:Uncategorized"

        # The plain open is refused only as unused; the documented two-step
        # stages it, and the batch that posts to it clears the check (w5/553).
        refused = self.recipe("open", succeeds=False)
        self.assertIn("Unused account 'Expenses:Uncategorized'", refused.stdout + refused.stderr)
        self.assertEqual(self.ledger.read_bytes(), before)
        if self.published:
            # 0.3.1 refuses the staged open too (bea-cli.md, Version notes).
            staged = self.recipe("open-staged", succeeds=False)
            self.assertIn("Unused account 'Expenses:Uncategorized'", staged.stdout + staged.stderr)
            self.assertEqual(self.ledger.read_bytes(), before)
            return
        self.recipe("open-staged")
        self.recipe("check", succeeds=False)
        self.batch([{
            "date": "2026-01-04", "flag": "*", "narration": "Parking",
            "postings": [
                {"account": "Assets:Checking", "units": {"number": "-5.00", "currency": "USD"}},
                {"account": "Expenses:Uncategorized", "units": {"number": "5.00", "currency": "USD"}},
            ],
        }])
        self.recipe("batch")
        self.recipe("check")

    def add_printed_role_line(self, account: str) -> None:
        """What the user does with an open that declares no role: add the line the
        reference prints under the line `open-role` names (bea-cli.md)."""
        ((_, role, file, line),) = self.recipe("open-role", account=account)["rows"]
        self.assertIsNone(role)
        text = Path(file).read_text(encoding="utf-8").splitlines(keepends=True)
        self.assertIn(f" open {account}", text[line - 1])
        printed = re.search(
            r"directly under line `line` of\n`file`, indented as here:\n\n```beancount\n(.*?\n)```", self.documents, re.DOTALL)
        self.assertIsNotNone(printed, "bea-cli.md must print the line to add")
        text.insert(line, printed.group(1))
        Path(file).write_text("".join(text), encoding="utf-8")
        self.recipe("check")

    def test_business_accounts_open_as_operating_and_their_cash_stays_in_operating(self):
        # The accounts business-books.md says to open with the role, by the names its table proposes.
        table = (SUITE / "beancount-init/references/business-books.md").read_text(encoding="utf-8")
        accounts = {
            "Assets:AccountsReceivable": "`Assets:AccountsReceivable`",
            "Liabilities:AccountsPayable": "`Liabilities:AccountsPayable`",
            "Liabilities:SalesTax": "`Liabilities:SalesTax`",
            "Liabilities:Payroll:IncomeTax": "`Liabilities:Payroll:<Item>`",
            "Assets:Clearing:Stripe": "`Assets:Clearing:<Processor>`",
        }
        for proposed in accounts.values():
            self.assertIn(proposed, table)
        self.open_ledger("Assets:Bank", "Income:Sales", "Expenses:Contractors", "Expenses:Payroll:Wages")
        for account in accounts:
            if self.published:
                # 0.4.1 and earlier have no `--meta`: the plain open, then the user's line (Version notes).
                refused = self.recipe("open-with-role", succeeds=False, account=account, role="operating")
                self.assertIn("--meta", refused.stdout + refused.stderr)
                self.recipe("open", open_date="2026-01-01")
                self.add_printed_role_line(account)
            else:
                self.recipe("open-with-role", account=account, role="operating", open_date="2026-01-01")
            ((name, role, file, line),) = self.recipe("open-role")["rows"]
            self.assertEqual((name, role), (account, "operating"))
            self.assertIn(f"open {account}", Path(file).read_text(encoding="utf-8").splitlines()[line - 1])

        def moved(day: str, narration: str, *postings: dict) -> dict:
            return {"date": f"2026-02-{day}", "flag": "*", "narration": narration, "postings": list(postings)}

        self.batch([
            moved("01", "Invoice with tax", leg("Assets:AccountsReceivable", "1080.00"),
                  leg("Income:Sales", "-1000.00"), leg("Liabilities:SalesTax", "-80.00")),
            moved("05", "Invoice paid", leg("Assets:Bank", "1080.00"), leg("Assets:AccountsReceivable", "-1080.00")),
            moved("06", "Bill", leg("Expenses:Contractors", "300.00"), leg("Liabilities:AccountsPayable", "-300.00")),
            moved("07", "Bill paid", leg("Liabilities:AccountsPayable", "300.00"), leg("Assets:Bank", "-300.00")),
            moved("08", "Card sale", leg("Assets:Clearing:Stripe", "50.00"), leg("Income:Sales", "-50.00")),
            moved("09", "Payout", leg("Assets:Bank", "50.00"), leg("Assets:Clearing:Stripe", "-50.00")),
            moved("15", "Payroll", leg("Expenses:Payroll:Wages", "200.00"),
                  leg("Liabilities:Payroll:IncomeTax", "-40.00"), leg("Assets:Bank", "-160.00")),
            moved("20", "Payroll deposit", leg("Liabilities:Payroll:IncomeTax", "40.00"), leg("Assets:Bank", "-40.00")),
            moved("25", "Tax return", leg("Liabilities:SalesTax", "80.00"), leg("Assets:Bank", "-80.00")),
        ])
        self.recipe("batch")
        if self.published:
            return  # The published minimum bea has no `report cash-flow`.
        flow = self.cash_flow("2026-02")
        # Every one of these moved the bank balance through ordinary trade:
        # 1080 - 300 + 50 - 160 - 40 - 80 = 550.
        self.assertEqual(flow["totals"], {"operating": {"USD": "550.00"}, "investing": {}, "financing": {}})
        sources = {row["account"]: row["role_source"] for row in flow["sections"]["operating"]}
        # Withheld and deposited in one month, the payroll liability nets to no row.
        self.assertEqual(sources, {
            "Assets:AccountsReceivable": "declared", "Assets:Clearing:Stripe": "declared",
            "Expenses:Payroll:Wages": "heuristic", "Liabilities:AccountsPayable": "declared",
            "Liabilities:SalesTax": "declared"})

    def test_an_account_already_open_takes_the_printed_role_line_where_open_role_points(self):
        # The books keep their own name for the receivable, opened in an included file.
        self.open_ledger("Assets:Bank", "Income:Sales", body=(
            '2026-02-01 * "Invoice"\n  Assets:Debtors  100.00 USD\n  Income:Sales\n'
            '2026-02-09 * "Paid"\n  Assets:Bank  100.00 USD\n  Assets:Debtors\n'))
        self.target.write_text('; accounts\n2026-01-01 open Assets:Debtors USD\n  note: "clients"\n', encoding="utf-8")
        if not self.published:  # The published minimum bea has no `report cash-flow`.
            self.assertEqual(self.cash_flow("2026-02")["totals"]["investing"], {"USD": "100.00"})
        before = self.ledger.read_bytes()
        self.add_printed_role_line("Assets:Debtors")
        self.assertEqual(self.ledger.read_bytes(), before)
        self.assertEqual(
            self.target.read_text(encoding="utf-8"),
            '; accounts\n2026-01-01 open Assets:Debtors USD\n  cash-flow-role: "operating"\n  note: "clients"\n')
        self.assertEqual(self.recipe("open-role", account="Assets:Debtors")["rows"][0][1], "operating")
        if not self.published:
            totals = self.cash_flow("2026-02")["totals"]
            self.assertEqual((totals["operating"], totals["investing"]), ({"USD": "100.00"}, {}))

    def test_an_account_a_plugin_opened_takes_its_role_from_a_written_open(self):
        if self.published:
            self.skipTest("0.4.1 and earlier have no `add open --meta` (bea-cli.md, Version notes)")
        self.ledger.write_text(
            'option "operating_currency" "USD"\nplugin "beancount.plugins.auto_accounts"\n'
            '2026-02-09 * "Paid"\n  Assets:Bank  100.00 USD\n  Assets:AccountsReceivable\n', encoding="utf-8")
        row = self.recipe("open-role", account="Assets:AccountsReceivable")["rows"][0]
        self.assertEqual(row[1:3], [None, "<auto_accounts>"])
        self.recipe("open-with-role", role="operating", open_date="2026-02-09")
        row = self.recipe("open-role")["rows"][0]
        self.assertEqual((row[1], Path(row[2]).name), ("operating", self.ledger.name))
        self.assertEqual(self.cash_flow("2026-02")["totals"]["operating"], {"USD": "100.00"})

    def cash_flow(self, month: str) -> dict:
        result = subprocess.run(
            [*self.bea, "--file", self.values["ledger"], "--json", "--no-input", "report", "cash-flow", "--time", month],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["data"]

    def test_option_batch_and_native_expiry_preserve_lot_booking_and_links(self):
        before = self.target.read_bytes()
        for account in ("Assets:Brokerage:Options", "Expenses:Trading:Fees", "Income:Trading:OptionPremium"):
            self.values["account"] = account
            self.recipe("open")
        self.assertEqual(self.target.read_bytes(), before)
        self.batch(json.loads(self.block("option-batch-json", "json")))
        self.recipe("batch")
        self.values.update(
            trade_date="2026-06-20", narration="Expire put", trade_link="option-1",
            option_posting="Assets:Brokerage:Options 1 AAPL_PUT_20260620_00150000 {} @ 0 USD",
            income_account="Income:Trading:OptionPremium",
        )
        self.recipe("option-expiry")
        self.assertIn("{150.00 USD}", self.target.read_text())
        self.assertIn("{} @ 0 USD", self.target.read_text())
        self.assertEqual(self.target.read_text().count("^option-1"), 2)
        self.recipe("check")

    def test_existing_ledger_recipe_describes_the_books_and_changes_none(self):
        # beancount-init's existing-ledger branch (w1/m42): the root names its
        # include, the decoy main.bean one level up is never read, and no
        # ledger byte changes.
        before = {path: path.read_bytes() for path in self.books.rglob("*") if path.is_file()}
        if self.published:
            # 0.3.1 has no --existing; the skill checks `init --help` first.
            refused = self.recipe("init-existing", succeeds=False)
            self.assertIn("--existing", refused.stderr)
            self.assertFalse((self.books / "AGENTS.md").exists())
            return
        data = self.recipe("init-existing")
        self.assertEqual({path: path.read_bytes() for path in before}, before)
        self.assertEqual(data["agent_files"], {"AGENTS.md": "created", "CLAUDE.md": "created"})
        self.assertEqual(data["files"], ["transactions/2026.bean"])
        self.assertEqual(data["attention"], [])
        agents = (self.books / "AGENTS.md").read_text()
        self.assertIn("`household.beancount`", agents)
        self.assertIn("`--into transactions/2026.bean`", agents)
        self.assertEqual((self.books / "CLAUDE.md").read_text(), "@AGENTS.md\n")
        self.assertEqual(self.recipe("init-existing")["agent_files"], {"AGENTS.md": "kept", "CLAUDE.md": "skipped"})

    def test_existing_ledger_recipe_names_a_dangling_link_or_folder_the_skill_handles(self):
        # w1/485: a dangling AGENTS.md link or a CLAUDE.md folder is reported as
        # such, never followed or replaced, and beancount-init names the state.
        if self.published:
            self.skipTest("0.3.1 has no --existing; the describe test covers its refusal")
        skill = (SUITE / "beancount-init" / "SKILL.md").read_text(encoding="utf-8")
        agents, claude = self.books / "AGENTS.md", self.books / "CLAUDE.md"
        agents.symlink_to("../shared/AGENTS.md")
        claude.mkdir()
        data = self.recipe("init-existing")
        self.assertEqual(data["agent_files"], {"AGENTS.md": "broken-link", "CLAUDE.md": "skipped"})
        self.assertFalse((self.root / "shared").exists(), "the dangling link was followed")
        agents.unlink()
        data = self.recipe("init-existing")
        self.assertEqual(data["agent_files"], {"AGENTS.md": "created", "CLAUDE.md": "not-a-file"})
        self.assertEqual(list(claude.iterdir()), [])
        unnamed = [state for state in ("broken-link", "not-a-file", "skipped") if f"`{state}`" not in skill]
        self.assertEqual(unnamed, [], "beancount-init/SKILL.md does not name these agent_files states")

    def test_historical_init_open_batch_and_assertion_need_no_date_rewrite(self):
        directory = self.root / "migration"
        self.values.update(directory=str(directory), currency="USD", open_date="2022-12-31")
        self.recipe("init")
        ledger = directory / "main.bean"
        self.assertIn("2022-12-31 open Assets:Checking USD", ledger.read_text())
        self.values.update(ledger=str(ledger), target="main.bean", open_target="main.bean", account="Assets:Bank:History")
        self.recipe("open")
        self.batch([{
            "date": "2022-12-31", "narration": "Opening balance (migrated)",
            "postings": [
                {"account": "Assets:Bank:History", "amount": "100 USD"},
                {"account": "Equity:OpeningBalances"},
            ],
        }, {
            "date": "2023-01-01", "narration": "Migrated purchase", "meta": {"import-id": "bank:history-1"},
            "postings": [
                {"account": "Assets:Bank:History", "amount": "-12.50 USD"},
                {"account": "Expenses:Dining"},
            ],
        }])
        self.recipe("batch")
        self.values.update(assertion_date="2023-01-02", amount="87.50 USD")
        self.recipe("balance")
        self.recipe("check")

    def test_tie_out_diagnoses_a_ledger_its_failing_assertion_made_red(self):
        fixture = SUITE / "beancount-reconcile" / "evals" / "files" / "eval16_ledger.beancount"
        ledger = self.books / "main.bean"
        ledger.write_text(fixture.read_text())
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), account="Assets:Bank:Checking", currency="USD",
            assertion_date="2026-06-01", statement_ending="2902.70", proposed_net="(-31.10 + -12.00)",
        )

        # The strict read refuses the red ledger; the documented read-only
        # variant answers and says the ledger is invalid (w5/554).
        refused = self.recipe("tie-out", succeeds=False)
        self.assertIn("Pass --allow-errors", refused.stdout + refused.stderr)
        answer = self.recipe("tie-out-on-a-red-ledger", envelope=True)
        self.assertEqual(answer["data"]["rows"], [["2945.80", "2902.70", "0.00"]])
        if self.published:
            # 0.3.1 omits the errors from the answer; the check recipe names them.
            self.assertNotIn("ledger_errors", answer)
            errors = self.recipe("check", succeeds=False)
            self.assertIn("Balance failed for 'Assets:Bank:Checking'", errors.stdout + errors.stderr)
        else:
            self.assertFalse(answer["ledger_valid"])
            self.assertTrue(any("Balance failed for 'Assets:Bank:Checking'" in str(e) for e in answer["ledger_errors"]))
        self.assertEqual(ledger.read_bytes(), before)
        # The confirmed write needs no flag: the missing rows clear the assertion.
        self.values["target"] = ledger.name
        self.batch([
            {"date": day, "flag": "*", "narration": what, "postings": [
                {"account": "Assets:Bank:Checking", "units": {"number": amount, "currency": "USD"}},
                {"account": "Expenses:Food:Groceries"},
            ]}
            for day, what, amount in (("2026-05-12", "TRADER JOES #123", "-31.10"), ("2026-05-22", "CITY PARKING", "-12.00"))
        ])
        self.recipe("batch")
        self.recipe("check")

    def test_tie_out_computes_preview_balance_and_signed_residual_read_only(self):
        # The first-month rehearsal's imported August ledger, plus postings the
        # tie-out must exclude: another currency and activity after the period.
        fixture = SUITE / "beancount-reconcile" / "evals" / "files" / "eval12_ledger.beancount"
        ledger = self.books / "main.bean"
        ledger.write_text(
            re.sub(r"^(\S+ open \S+) USD$", r"\1 USD,EUR", fixture.read_text(), flags=re.M)
            + '2026-08-20 * "Foreign"\n  Assets:Checking 7.00 EUR\n  Equity:OpeningBalances\n'
            + '2026-09-01 * "Next period"\n  Assets:Checking -9.00 USD\n  Expenses:Fees\n'
        )
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), account="Assets:Checking", currency="USD",
            assertion_date="2026-09-01", statement_ending="2942.00", proposed_net="-3.00",
        )
        self.assertEqual(self.recipe("tie-out")["rows"], [["2945.00", "2942.00", "0.00"]])
        # Unresolved statement: nothing proposed, ledger 4.00 above the claim.
        self.values.update(statement_ending="2941.00", proposed_net="0.00")
        self.assertEqual(self.recipe("tie-out")["rows"], [["2945.00", "2945.00", "-4.00"]])
        # Several proposed entries: the net is a parenthesized decimal sum.
        self.values.update(statement_ending="2940.00", proposed_net="(-3.00 + -1.00)")
        self.assertEqual(self.recipe("tie-out")["rows"], [["2945.00", "2941.00", "-1.00"]])
        self.assertEqual(ledger.read_bytes(), before)

    def trade_example_parts(self, prefix):
        text = (SUITE / "beancount-trade/SKILL.md").read_text(encoding="utf-8")
        line = next((line for line in text.splitlines() if line.startswith(prefix)), "")
        self.assertTrue(line, f"Missing trade procedure {prefix}")
        return re.findall(r"`([^`]+)`", line)

    def trade_example_amounts(self, prefix):
        return [part for part in self.trade_example_parts(prefix) if re.match(r"-?\d[\d.]* \w+ \{", part)]

    def trade_entry(self, date, first, second, *, succeeds=True, extra=()):
        return self.recipe(
            "transaction", entry_date=date, payee="Broker", narration="Confirmed trade",
            posting_1=first, posting_2=second, succeeds=succeeds, extra=extra,
        )

    def trade_lots(self, account, commodity):
        rows = self.recipe("lots-held", account=account, commodity=commodity)["rows"]
        return sorted((Decimal(cost), date, Decimal(units)) for cost, date, units in rows if Decimal(units))

    def test_trade_swap_example_infers_gain_and_keeps_both_lots(self):
        self.ledger.write_bytes((SUITE / "beancount-trade/evals/files/eval11_ledger.beancount").read_bytes())
        self.values.update(target=self.ledger.name)
        outgoing, incoming = self.trade_example_amounts("- **Swap (")
        gains, = [part for part in self.trade_example_parts("- **Swap (") if part.startswith("Income:")]
        self.assertEqual(gains, "Income:CapitalGains")
        self.trade_entry("2026-04-01", f"Assets:Crypto:Exchange {outgoing}",
                         f"Assets:Crypto:Exchange {incoming}", extra=("--posting", gains))
        self.assertEqual(self.trade_lots("Assets:Crypto:Exchange", "BTC"),
                         [(Decimal("40000"), "2025-01-10", Decimal("0.3"))])
        self.assertEqual(self.trade_lots("Assets:Crypto:Exchange", "ETH"),
                         [(Decimal("3000"), "2026-04-01", Decimal("4"))])
        gain = self.recipe("realized-gains-booked", gains_pattern="^Income:CapitalGains$", currency="USD",
                           year_start="2026-01-01", year_end="2027-01-01")["rows"]
        self.assertEqual([[Decimal(value) for value in row] for row in gain], [[Decimal("4000")]])
        disposals = self.recipe("realized-gains")["rows"]
        self.assertEqual(len(disposals), 1)
        self.assertEqual([Decimal(value) for value in disposals[0][6:9]],
                         [Decimal("12000"), Decimal("8000"), Decimal("4000")])
        self.recipe("check")

    def test_trade_staking_example_keeps_receipt_dates_and_explicit_zero_value(self):
        self.ledger.write_bytes((SUITE / "beancount-trade/evals/files/eval13_ledger.beancount").read_bytes())
        self.values.update(target=self.ledger.name, open_target=self.ledger.name)
        reward, zero = self.trade_example_amounts("- **Staking reward / airdrop.**")
        for date in ("2026-02-01", "2026-03-01", "2026-04-01"):
            self.trade_entry(date, f"Assets:Crypto:Wallet {reward}", "Income:Staking")
        self.assertEqual(self.trade_lots("Assets:Crypto:Wallet", "ETH"), [
            (Decimal("2800"), "2026-01-05", Decimal("2")),
            *[(Decimal("3000"), date, Decimal("0.01")) for date in ("2026-02-01", "2026-03-01", "2026-04-01")],
        ])
        # Zero is an explicit user-supplied value, not a missing-value default.
        self.recipe("open", account="Assets:Crypto:Airdrop")
        self.trade_entry("2026-04-02", f"Assets:Crypto:Airdrop {zero}", "Income:Staking 0 USD")
        self.assertEqual(self.trade_lots("Assets:Crypto:Airdrop", "XYZ"),
                         [(Decimal("0"), "2026-04-02", Decimal("100"))])
        income = self.recipe("realized-gains-booked", gains_pattern="^Income:Staking$", currency="USD",
                             year_start="2026-01-01", year_end="2027-01-01")["rows"]
        self.assertEqual([[Decimal(value) for value in row] for row in income], [[Decimal("90")]])
        self.recipe("check")

    def test_trade_network_fee_examples_preserve_principal_and_separate_disposal(self):
        for prefix, expense, gain in (("  - the user states the fee's value", "30", "10"),
                                      ("  - no value stated:", "20", "0")):
            with self.subTest(fee=prefix):
                self.ledger.write_bytes((SUITE / "beancount-trade/evals/files/eval14_ledger.beancount").read_bytes())
                self.values.update(target=self.ledger.name)
                fee, *postings = self.trade_example_parts(prefix)
                if gain == "10":
                    self.assertEqual(postings[-1], "Income:CapitalGains")
                extra = tuple(part for posting in [f"Assets:Crypto:Exchange {fee}", *postings]
                              for part in ("--posting", posting))
                self.trade_entry("2026-04-01",
                                 "Assets:Crypto:Exchange -0.2 BTC {40000 USD, 2025-01-10}",
                                 "Assets:Crypto:Wallet 0.2 BTC {40000 USD, 2025-01-10}", extra=extra)
                self.assertEqual(self.trade_lots("Assets:Crypto:Exchange", "BTC"),
                                 [(Decimal("40000"), "2025-01-10", Decimal("0.2995"))])
                self.assertEqual(self.trade_lots("Assets:Crypto:Wallet", "BTC"),
                                 [(Decimal("40000"), "2025-01-10", Decimal("0.2"))])
                for account, expected in (("Expenses:Fees", expense), ("Income:CapitalGains", str(-Decimal(gain)))):
                    rows = self.recipe("tie-out", account=account, currency="USD", assertion_date="2026-04-02",
                                       statement_ending=expected, proposed_net="0")["rows"]
                    if account == "Income:CapitalGains" and gain == "0":
                        self.assertEqual(rows, [])  # At cost: no gain posting at all.
                        continue
                    row = rows[0]
                    self.assertEqual([Decimal(value) for value in row],
                                     [Decimal(expected), Decimal(expected), Decimal("0")])
                disposals = self.recipe("realized-gains", year_start="2026-01-01", year_end="2027-01-01")["rows"]
                if gain == "10":
                    self.assertEqual(len(disposals), 1)
                    self.assertEqual([Decimal(value) for value in disposals[0][6:9]],
                                     [Decimal("30"), Decimal("20"), Decimal("10")])
                else:
                    self.assertEqual(disposals, [])
                self.recipe("check")

    def test_trade_transfer_example_keeps_each_lots_cost_and_date(self):
        for account in ("Assets:Brokerage", "Assets:Brokerage:Roth"):
            self.recipe("open", account=account)
        self.trade_entry("2026-01-15", "Assets:Brokerage 10 VTI {250.00 USD}", "Equity:OpeningBalances")
        outgoing, incoming = self.trade_example_amounts("- **Transfer between")
        self.trade_entry("2026-03-01", f"Assets:Brokerage {outgoing}", f"Assets:Brokerage:Roth {incoming}")
        expected = [(Decimal("250"), "2026-01-15", Decimal("5"))]
        self.assertEqual(self.trade_lots("Assets:Brokerage", "VTI"), expected)
        self.assertEqual(self.trade_lots("Assets:Brokerage:Roth", "VTI"), expected)
        self.recipe("check")

    def test_trade_split_examples_keep_total_cost_and_acquisition_date(self):
        self.recipe("open", account="Assets:Brokerage")
        self.trade_entry("2026-01-15", "Assets:Brokerage 10 ACME {200.00 USD}", "Equity:OpeningBalances")
        self.trade_entry("2026-02-03", "Assets:Brokerage 10 VTI {100.00 USD}", "Equity:OpeningBalances")
        parts = self.trade_example_amounts("- **Split.")
        (old, new), (sold, *lots) = ([part for part in parts if f" {name} " in part] for name in ("ACME", "VTI"))
        # A total that divides evenly keeps the total-cost form.
        self.trade_entry("2026-03-01", f"Assets:Brokerage {old}", f"Assets:Brokerage {new}")
        self.assertEqual(self.trade_lots("Assets:Brokerage", "ACME"), [(Decimal("50"), "2026-01-15", Decimal("40"))])
        # 1000.00 / 30 repeats: in total-cost form the 28-digit cost per unit
        # misses the total, and with no cash leg nothing tolerates it (w1/556).
        refused = self.trade_entry(
            "2026-03-01", f"Assets:Brokerage {sold}", "Assets:Brokerage 30 VTI {{1000.00 USD, 2026-02-03}}",
            succeeds=False,
        )
        self.assertIn("does not balance", refused.stderr)
        # The two lots the skill gives sum to the total exactly, on the lot's date.
        first, second = lots
        self.trade_entry(
            "2026-03-01", f"Assets:Brokerage {sold}", f"Assets:Brokerage {first}",
            extra=("--posting", f"Assets:Brokerage {second}"),
        )
        held = self.trade_lots("Assets:Brokerage", "VTI")
        self.assertEqual({acquired for _, acquired, _ in held}, {"2026-02-03"})
        self.assertEqual(sum(units for _, _, units in held), Decimal("30"))
        self.assertEqual(sum(cost * units for cost, _, units in held), Decimal("1000.00"))
        self.recipe("check")

    def test_trade_reinvested_dividend_example_records_units_and_income(self):
        for account in ("Assets:Brokerage", "Income:Dividends"):
            self.recipe("open", account=account)
        amount, = self.trade_example_amounts("- **Cash dividend.")
        self.trade_entry("2026-03-16", f"Assets:Brokerage {amount}", "Income:Dividends")
        self.assertEqual(self.trade_lots("Assets:Brokerage", "VTI"), [(Decimal("300"), "2026-03-16", Decimal("0.15"))])
        # Reuse the parameterized booked-credit query as an independent check
        # of the income posting, not just the text bea happened to print.
        credits = self.recipe(
            "realized-gains-booked", gains_pattern="^Income:Dividends$", currency="USD",
            year_start="2026-01-01", year_end="2027-01-01",
        )["rows"]
        self.assertEqual([[Decimal(value) for value in row] for row in credits], [[Decimal("45")]])
        self.recipe("check")

    def test_trade_vest_example_records_fair_value_and_compensation(self):
        for account in ("Assets:Compensation", "Income:Compensation"):
            self.recipe("open", account=account)
        amount, = self.trade_example_amounts("- **RSU/ESPP vest.")
        self.trade_entry("2026-05-01", f"Assets:Compensation {amount}", "Income:Compensation")
        self.assertEqual(self.trade_lots("Assets:Compensation", "ACME"), [(Decimal("200"), "2026-05-01", Decimal("8"))])
        credits = self.recipe(
            "realized-gains-booked", gains_pattern="^Income:Compensation$", currency="USD",
            year_start="2026-01-01", year_end="2027-01-01",
        )["rows"]
        self.assertEqual([[Decimal(value) for value in row] for row in credits], [[Decimal("1600")]])
        self.recipe("check")

    def test_trade_ambiguous_strict_sell_is_refused_without_a_write(self):
        for account in ("Assets:Brokerage", "Income:CapitalGains"):
            self.recipe("open", account=account)
        for date, cost in (("2026-01-15", "100"), ("2026-02-15", "120")):
            self.trade_entry(date, f"Assets:Brokerage 10 VTI {{{cost} USD}}", "Equity:OpeningBalances")
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        refused = self.trade_entry(
            "2026-03-01", "Assets:Brokerage -5 VTI {} @ 300 USD", "Assets:Brokerage 1500 USD",
            succeeds=False, extra=("--posting", "Income:CapitalGains"),
        )
        self.assertIn("Ambiguous", refused.stdout + refused.stderr)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        self.recipe("check")

    def test_trade_unknown_booking_method_is_refused_without_an_open(self):
        before = (self.ledger.read_bytes(), self.target.read_bytes())
        refused = self.recipe("open", account="Assets:Brokerage", succeeds=False, extra=("--booking", "UNKNOWN"))
        self.assertIn("booking", refused.stdout + refused.stderr)
        self.assertEqual((self.ledger.read_bytes(), self.target.read_bytes()), before)
        self.recipe("open", account="Assets:Brokerage", extra=("--booking", "FIFO"))
        self.assertIn('"FIFO"', self.ledger.read_text())
        self.recipe("check")

    def test_realized_gains_rows_totals_and_tie_out(self):
        ledger = self.books / "main.bean"
        ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2025-01-01 open Assets:Brokerage USD,VTI\n"
            "2025-01-01 open Assets:Brokerage:Roth USD,VTI\n"
            "2025-01-01 open Income:CapitalGains USD\n"
            "2025-01-01 open Equity:Opening-Balances\n"
            '2025-01-02 * "Cash in"\n  Assets:Brokerage 20000.00 USD\n  Equity:Opening-Balances\n'
            '2025-01-15 * "Buy lot one"\n  Assets:Brokerage 10 VTI {250.00 USD}\n  Assets:Brokerage -2500.00 USD\n'
            '2025-02-15 * "Buy lot two"\n  Assets:Brokerage 10 VTI {260.00 USD}\n  Assets:Brokerage -2600.00 USD\n'
            '2026-01-10 * "Buy lot three"\n  Assets:Brokerage 10 VTI {270.00 USD}\n  Assets:Brokerage -2700.00 USD\n'
            '2026-02-01 * "Transfer two of lot one"\n  Assets:Brokerage -2 VTI {250.00 USD, 2025-01-15}\n  Assets:Brokerage:Roth 2 VTI {250.00 USD, 2025-01-15}\n'
            '2026-03-01 * "Sell five of lot one"\n  Assets:Brokerage -5 VTI {250.00 USD, 2025-01-15} @ 300.00 USD\n  Assets:Brokerage 1500.00 USD\n  Income:CapitalGains -250.00 USD\n'
            '2026-03-02 * "Sell four of lot two"\n  Assets:Brokerage -4 VTI {260.00 USD, 2025-02-15} @ 280.00 USD\n  Assets:Brokerage 1120.00 USD\n  Income:CapitalGains -80.00 USD\n'
            '2026-06-01 * "Sell three of lot three"\n  Assets:Brokerage -3 VTI {270.00 USD, 2026-01-10} @ 290.00 USD\n  Assets:Brokerage 870.00 USD\n  Income:CapitalGains -60.00 USD\n'
        )
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), year_start="2026-01-01", year_end="2027-01-01",
            gains_pattern="CapitalGains", currency="USD",
        )
        # The transfer (no price) is excluded; partial sells close parts of lots.
        self.assertEqual(
            self.recipe("realized-gains")["rows"],
            [
                ["Assets:Brokerage", "VTI", "2025-01-15", "2026-03-01", 410, "5", "1500.00", "1250.00", "250.00", "USD"],
                ["Assets:Brokerage", "VTI", "2025-02-15", "2026-03-02", 380, "4", "1120.00", "1040.00", "80.00", "USD"],
                ["Assets:Brokerage", "VTI", "2026-01-10", "2026-06-01", 142, "3", "870.00", "810.00", "60.00", "USD"],
            ],
        )
        self.assertEqual(
            sorted(self.recipe("realized-gains-totals")["rows"], key=str),
            [[False, "USD", "60.00"], [True, "USD", "330.00"]],
        )
        # Independent tie-out: gains actually booked to the income account.
        self.assertEqual(self.recipe("realized-gains-booked")["rows"], [["390.00"]])
        self.assertEqual(ledger.read_bytes(), before)

    def option_entries(self, reference):
        """Every transaction in a beancount-options reference, in document order."""
        text = (SUITE / "beancount-options/references" / f"{reference}.md").read_text(encoding="utf-8")
        blocks = "\n".join(re.findall(r"^```\n(.*?)^```$", text, re.DOTALL | re.MULTILINE))
        return re.findall(r'^\d{4}-\d{2}-\d{2} \* "[^\n]*\n(?:  [^\n]+\n)+', blocks, re.MULTILINE)

    def option_entry(self, reference, narration):
        found = [entry for entry in self.option_entries(reference) if entry[14:].startswith(narration)]
        self.assertEqual(len(found), 1, f"{narration} in {reference}.md")
        return found[0]

    def test_option_templates_price_expiries_but_not_assignments_or_exercises(self):
        seen = Counter()
        for path in sorted((SUITE / "beancount-options/references").glob("*.md")):
            for entry in self.option_entries(path.stem):
                kind = entry[14:].split()[0]
                if kind not in ("ASSN", "EXER", "EXP"):
                    continue
                for option_leg in re.findall(r"^.*_(?:PUT|CALL)_.*$", entry, re.MULTILINE):
                    seen[kind] += 1
                    with self.subTest(reference=path.name, leg=option_leg.strip()):
                        self.assertEqual("@" in option_leg, kind == "EXP")
        self.assertEqual(set(seen), {"ASSN", "EXER", "EXP"})

    def test_option_templates_report_the_gains_they_book(self):
        """Run the reference templates to a flat position: what `capital-gains` reports,
        what the income accounts book and the cash made before fees must all agree."""
        def entry(date, *postings):
            return f'{date} * "Test fixture"\n' + "".join(f"  {posting}\n" for posting in postings)

        cash, stock, options = (f"Assets:Brokerage:Robinhood:{name}" for name in ("Cash", "Stock", "Options"))
        gains = "Income:Trading:CapitalGains"

        def buy(date, units, cost, total):
            return entry(date, f"{stock} {units} {{{cost} USD}}", f"{cash} -{total} USD")

        def sell(date, units, price, total):
            return entry(date, f"{stock} -{units} {{}} @ {price} USD", f"{cash} {total} USD", gains)

        def cover(date, units, proceeds, price, total):
            return entry(date, f"{stock} {units} {{{proceeds} USD}} @ {price} USD", f"{cash} -{total} USD", gains)

        def option(date, units, premium):
            sign = "-" if not units.startswith("-") else ""
            return entry(date, f"{options} {units} {{{premium} USD}}", f"{cash} {sign}{premium} USD")

        example = self.option_entry
        short_call = option("2026-05-01", "-1 AAPL_CALL_20260620_00160000", "200.00")
        long_put = option("2026-05-01", "1 AAPL_PUT_20260620_00140000", "150.00")
        held_since_2025 = buy("2025-01-15", "100 AAPL", "120.00", "12000.00")
        # Scenario: its entries, and the gain of each closed lot, computed by hand.
        scenarios = {
            # Expired call 200; stock (167.50 - 148.50) x 100.
            "Wheel": (self.option_entries("wheel"), ["200", "1900"]),
            "PutAssigned": ([
                option("2026-04-01", "-1 SPY_PUT_20260501_00480000", "210.00"),
                example("assignment", "ASSN SPY 480P"), sell("2026-07-01", "100 SPY", "480.00", "48000.00"),
            ], ["210"]),
            "CoveredCallAssigned": ([
                buy("2026-03-20", "100 AAPL", "148.00", "14800.00"), short_call,
                example("assignment", "ASSN AAPL 160C 6/20 → sold"),
            ], ["1400"]),
            "NakedCallAssigned": ([
                short_call, example("assignment", "ASSN AAPL 160C 6/20 → short"),
                cover("2026-07-01", "100 AAPL", "162.00", "155.00", "15500.00"),
            ], ["700"]),
            "CallExercised": ([
                option("2026-05-01", "1 AAPL_CALL_20260620_00150000", "200.00"),
                example("exercise", "EXER AAPL 150C"), sell("2026-07-01", "100 AAPL", "160.00", "16000.00"),
            ], ["800"]),
            "PutExercised": ([
                held_since_2025, long_put, example("exercise", "EXER AAPL 140P 6/20 → sold"),
            ], ["1850"]),
            "PutExercisedShort": ([
                long_put, example("exercise", "EXER AAPL 140P 6/20 → short"),
                cover("2026-07-01", "100 AAPL", "138.50", "130.00", "13000.00"),
            ], ["850"]),
            "ProtectivePut": ([
                held_since_2025, example("stock-plus-option", "BTO AAPL 140P"),
                example("stock-plus-option", "EXER AAPL 140P"),
            ], ["1850"]),
            # The assigned leg's 210 is in the stock's 477.90; the expired leg loses its 100.
            "SpreadPartlyAssigned": ([
                example("verticals", "STO bull put spread"), example("verticals", "ASSN SPY 480P"),
                example("verticals", "EXP SPY 475P"), sell("2026-07-01", "100 SPY", "478.00", "47800.00"),
            ], ["-100", "10"]),
            "SpreadBoughtBack": ([
                example("verticals", "STO bull put spread"), example("verticals", "BTC bull put spread"),
            ], ["-90", "160"]),
            "SpreadExpired": ([
                example("verticals", "STO bull put spread"), example("verticals", "EXP bull put spread"),
            ], ["-100", "210"]),
        }
        body = 'option "operating_currency" "USD"\n'
        for name, (entries, _) in scenarios.items():
            text = "".join(entries).replace(":Robinhood:", f":{name}:").replace("Trading:", f"Trading:{name}:")
            accounts = sorted(set(re.findall(r"(?:Assets|Income|Expenses):[\w:]+", text)))
            body += "".join(f"2025-01-01 open {account}\n" for account in accounts) + "\n" + text + "\n"

        def read(ledger, *args):
            result = subprocess.run(
                [*self.bea, "--file", str(ledger), "--json", "--no-input", *args],
                cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            return json.loads(result.stdout)["data"]

        for plugin in ("", 'plugin "beancount.plugins.sellgains"\n'):
            ledger = self.books / "options.bean"
            ledger.write_text(plugin + body, encoding="utf-8")
            read(ledger, "check")
            totals = {
                account: Decimal(total) for account, total in
                read(ledger, "query", "SELECT account, sum(number) WHERE currency = 'USD' GROUP BY account")["rows"]
            }
            # The published minimum bea has no `report capital-gains`.
            report = None if self.published else read(
                ledger, "report", "capital-gains", "--from-date", "2026-01-01", "--to-date", "2026-12-31")
            for name, (_, lots) in scenarios.items():
                with self.subTest(scenario=name, plugin=plugin.strip()):
                    expected = sorted(map(Decimal, lots))
                    booked = -sum(total for account, total in totals.items() if account.startswith(f"Income:Trading:{name}:"))
                    made = totals[f"Assets:Brokerage:{name}:Cash"] + totals.get(f"Expenses:Trading:{name}:Fees", 0)
                    self.assertEqual((booked, made), (sum(expected), sum(expected)))
                    if report is not None:
                        rows = [row for row in report["rows"] if f":{name}:" in row["account"]]
                        self.assertEqual(sorted(Decimal(row["gain"]["number"]) for row in rows), expected)

    def property_example(self, heading):
        text = (SUITE / "beancount-property/SKILL.md").read_text(encoding="utf-8")
        self.assertIn(heading + "\n", text)
        section = re.split(r"\n#{2,3} ", text.split(heading + "\n", 1)[1], maxsplit=1)[0]
        blocks = re.findall(r"```[^\n]*\n(.*?)\n```", section, re.DOTALL)
        block = next((block for block in blocks if re.search(r"^\d{4}-\d{2}-\d{2} \* ", block, re.MULTILINE)), "")
        self.assertTrue(block, f"Missing property transaction example under {heading}")
        opens = re.findall(r"^(\d{4}-\d{2}-\d{2}) open (\S+) (\S+)$", block, re.MULTILINE)
        entry = re.search(r"^(\d{4}-\d{2}-\d{2}) \* [^\n]+\n((?:  [^\n]+\n?)+)", block, re.MULTILINE)
        self.assertIsNotNone(entry)
        # The guide's explanatory comments are not --posting arguments.
        return opens, entry.group(1), [line.split(";", 1)[0].strip() for line in entry.group(2).splitlines()]

    def write_property_example(self, fixture, heading):
        self.ledger.write_bytes((SUITE / "beancount-property/evals/files" / fixture).read_bytes())
        self.values.update(ledger=str(self.ledger), target=self.ledger.name, open_target=self.ledger.name)
        opens, date, postings = self.property_example(heading)
        for opened, account, currency in opens:
            self.recipe("open", open_date=opened, account=account, extra=("--currency", currency))
        extra = tuple(part for posting in postings[2:] for part in ("--posting", posting))
        self.recipe(
            "transaction", entry_date=date, payee="Property", narration="Approved example",
            posting_1=postings[0], posting_2=postings[1], extra=extra,
        )
        self.recipe("check")
        return postings

    def test_property_purchase_example_keeps_costs_escrow_and_stated_market_value_distinct(self):
        self.write_property_example("eval1_ledger.beancount", "### 3. Propose")
        self.assertEqual(self.trade_lots("Assets:Property:OakSt", "OAKST"),
                         [(Decimal("510000"), "2026-02-01", Decimal("1"))])
        for account, expected in (
            ("Assets:Checking", "85000"), ("Assets:Escrow:OakSt", "3000"),
            ("Liabilities:Mortgage:OakSt", "-400000"), ("Expenses:ClosingCosts", "2000"),
        ):
            row = self.recipe("tie-out", account=account, currency="USD", assertion_date="2026-02-02",
                              statement_ending=expected, proposed_net="0")["rows"][0]
            self.assertEqual([Decimal(value) for value in row], [Decimal(expected), Decimal(expected), Decimal("0")])
        book = self.query_recipe("net-worth")[0][0]
        self.assertEqual([(item["units"]["currency"], Decimal(item["units"]["number"])) for item in book],
                         [("USD", Decimal("198000"))])
        self.recipe("price", price_date="2026-06-01", commodity="OAKST", price="620000.00 USD")
        market = self.query_recipe("holdings-lots-market")
        self.assertEqual(len(market), 1)
        self.assertEqual([Decimal(value) for value in market[0][5:]],
                         [Decimal("510000"), Decimal("620000"), Decimal("110000")])
        # A stated price changes valuation, never the booked cost basis.
        self.assertEqual(self.query_recipe("net-worth")[0][0], book)
        self.recipe("check")

    def test_property_payment_example_reduces_loan_and_keeps_escrow_an_asset(self):
        self.write_property_example("eval2_ledger.beancount", "## Monthly mortgage payments")
        for account, expected in (
            ("Liabilities:Mortgage:OakSt", "-399400"), ("Assets:Escrow:OakSt", "3300"),
            ("Expenses:Interest", "1500"), ("Assets:Checking", "47600"),
        ):
            row = self.recipe("tie-out", account=account, currency="USD", assertion_date="2026-03-02",
                              statement_ending=expected, proposed_net="0")["rows"][0]
            self.assertEqual([Decimal(value) for value in row], [Decimal(expected), Decimal(expected), Decimal("0")])

    def test_property_sale_example_infers_gain_and_leaves_accounts_open(self):
        postings = self.write_property_example("eval5_ledger.beancount", "## Selling a property")
        self.assertEqual(postings[-1], "Income:CapitalGains")
        self.assertEqual(self.trade_lots("Assets:Property:OakSt", "OAKST"), [])
        gain = self.recipe(
            "realized-gains-booked", gains_pattern="^Income:CapitalGains$", currency="USD",
            year_start="2027-01-01", year_end="2028-01-01",
        )["rows"]
        self.assertEqual([[Decimal(value) for value in row] for row in gain], [[Decimal("140000")]])
        # Escrow is a separate refund, not part of the sale price or gain.
        self.recipe(
            "transaction", entry_date="2027-06-01", payee="Servicer", narration="Approved escrow refund",
            posting_1="Assets:Escrow:OakSt -2100.00 USD", posting_2="Assets:Checking 2100.00 USD",
        )
        for account, expected in (
            ("Liabilities:Mortgage:OakSt", "0"), ("Assets:Escrow:OakSt", "0"),
            ("Assets:Checking", "242700"), ("Expenses:ClosingCosts", "10000"),
        ):
            row = self.recipe("tie-out", account=account, currency="USD", assertion_date="2027-06-02",
                              statement_ending=expected, proposed_net="0")["rows"][0]
            self.assertEqual([Decimal(value) for value in row], [Decimal(expected), Decimal(expected), Decimal("0")])
        self.assertNotRegex(self.ledger.read_text(), r"(?m)^\d{4}-\d{2}-\d{2} close ")
        self.recipe("check")

    def test_coverage_recipes_count_the_window_and_check_statement_arithmetic(self):
        ledger = self.books / "main.bean"
        ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2023-01-01 open Assets:Checking USD,EUR\n"
            "2023-01-01 open Expenses:Dining USD\n"
            "2023-01-01 open Equity:OpeningBalances\n"
            '2026-05-01 * "Opening"\n  Assets:Checking 1000.00 USD\n  Equity:OpeningBalances\n'
            '2026-05-07 * "Groceries"\n  Assets:Checking -54.20 USD\n  Expenses:Dining\n'
            '2026-05-09 * "Parking"\n  Assets:Checking -12.00 USD\n  Expenses:Dining\n'
            '2026-05-20 * "Foreign"\n  Assets:Checking -7.00 EUR\n  Equity:OpeningBalances\n'
            '2026-06-05 * "After window"\n  Assets:Checking -9.00 USD\n  Expenses:Dining\n'
        )
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), account="Assets:Checking", currency="USD",
            start="2026-05-01", end_plus_1="2026-06-01",
            opening="1000.00", included_total="(-54.20 + -12.00)", printed_ending="933.80",
        )
        # One row per currency; the after-window posting is excluded.
        self.assertEqual(
            self.recipe("coverage-ledger-side")["rows"],
            [["EUR", 1, "-7.00"], ["USD", 3, "933.80"]],
        )
        # Statement ties against itself: computed ending equals printed, gap zero.
        self.assertEqual(
            self.recipe("statement-arithmetic")["rows"],
            [["-66.20", "933.80", "0.00"]],
        )
        # A printed ending the rows do not reach is an extraction gap, signed.
        self.values.update(printed_ending="930.00")
        self.assertEqual(
            self.recipe("statement-arithmetic")["rows"],
            [["-66.20", "933.80", "-3.80"]],
        )
        # Credits belong in the source net, not just in the ending balance.
        statement = SUITE / "beancount-reconcile/evals/files/eval2_statement.csv"
        with statement.open(newline="") as handle:
            amounts = [Decimal(row["Amount"]) for row in csv.DictReader(handle)]
        self.values.update(
            included_total="(" + " + ".join(map(str, amounts)) + ")",
            printed_ending="2902.70",
        )
        answer = self.recipe("statement-arithmetic")["rows"][0]
        self.assertEqual(Decimal(answer[0]), sum(amounts))
        self.assertEqual(answer[1:], ["2902.70", "0.00"])
        self.assertEqual(ledger.read_bytes(), before)

    def test_statement_gap_and_first_tie_out_answer_with_no_postings(self):
        # w1/671: a sum over no postings returns no row, which hid a misread
        # statement's gap and left a new account's residual uncomputed.
        ledger = self.books / "main.bean"
        ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Checking\n"
            "2026-01-01 open Assets:Savings USD,EUR\n"
            "2026-01-01 open Equity:Opening\n"
            '2026-05-31 * "Opening"\n  Assets:Checking 1450.00 USD\n  Equity:Opening\n'
        )
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), account="Assets:Checking", currency="USD",
            opening="1450.00", included_total="(500.00 + -42.00)", printed_ending="1918.00",
        )
        # The same misread statement shows its gap in a month with no postings and one with some.
        for start, end, window in (("2026-06-01", "2026-07-01", []),
                                   ("2026-05-01", "2026-06-01", [["USD", 1, "1450.00"]])):
            with self.subTest(start=start):
                self.values.update(start=start, end_plus_1=end)
                self.assertEqual(self.recipe("coverage-ledger-side")["rows"], window)
                self.assertEqual(self.recipe("statement-arithmetic")["rows"], [["458.00", "1908.00", "10.00"]])

        # A new account's first statement: no tie-out row, no postings, then an executed zero residual.
        self.values.update(account="Assets:Savings", assertion_date="2026-07-01",
                           proposed_net="(500.00 + -66.20)", statement_ending="433.80")
        self.assertEqual(self.recipe("tie-out")["rows"], [])
        self.assertEqual(self.recipe("postings-before-assertion")["rows"], [])
        empty = [["Assets:Savings", ["USD", "EUR"], "0.00", "433.80", "0.00"]]
        self.assertEqual(self.recipe("tie-out-no-postings")["rows"], empty)
        self.assertEqual(self.recipe("tie-out-no-postings", statement_ending="430.80")["rows"][0][-1], "-3.00")
        # A mistyped account has no postings either, but never gets a residual.
        self.values.update(account="Assets:Savngs", statement_ending="433.80")
        self.assertEqual(self.recipe("postings-before-assertion")["rows"], [])
        self.assertEqual(self.recipe("tie-out-no-postings")["rows"], [])
        # An account that does have postings says so, so a mistyped currency is caught.
        self.values.update(account="Assets:Checking", currency="USDD")
        self.assertEqual(self.recipe("tie-out")["rows"], [])
        self.assertEqual(self.recipe("postings-before-assertion")["rows"], [["USD", 1]])
        self.assertEqual(ledger.read_bytes(), before)

        # The first statement's own assertion can already be in the ledger, failing.
        ledger.write_text(ledger.read_text() + "2026-07-01 balance Assets:Savings 433.80 USD\n")
        self.values.update(account="Assets:Savings", currency="USD")
        self.recipe("tie-out-no-postings", succeeds=False)
        self.assertEqual(self.recipe("tie-out-on-a-red-ledger")["rows"], [])
        for name, rows in (("postings-before-assertion", []), ("tie-out-no-postings", empty),
                           ("statement-arithmetic", [["458.00", "1908.00", "10.00"]])):
            self.assertEqual(self.recipe(name, extra=("--allow-errors",))["rows"], rows)

    def test_coverage_window_keeps_its_last_day_reports_an_empty_window_and_keeps_precision(self):
        # w2/m48/t007: the window's edges, an empty window, and a fund's
        # three-decimal units, none of which the counting test above reaches.
        ledger = self.books / "main.bean"
        ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2023-01-01 open Assets:Checking USD\n"
            "2023-01-01 open Assets:Fund FUND\n"
            "2023-01-01 open Equity:OpeningBalances\n"
            '2026-04-30 * "Day before"\n  Assets:Checking 5.00 USD\n  Equity:OpeningBalances\n'
            '2026-05-01 * "First day"\n  Assets:Checking 100.00 USD\n  Equity:OpeningBalances\n'
            '2026-05-31 * "Last day"\n  Assets:Checking -20.00 USD\n  Equity:OpeningBalances\n'
            '2026-06-01 * "Day after"\n  Assets:Checking -9.00 USD\n  Equity:OpeningBalances\n'
            '2026-05-10 * "Units"\n  Assets:Fund 1.235 FUND\n  Equity:OpeningBalances -1.235 FUND\n'
            '2026-05-20 * "Units"\n  Assets:Fund 0.010 FUND\n  Equity:OpeningBalances -0.010 FUND\n'
        )
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), account="Assets:Checking", currency="USD",
            start="2026-05-01", end_plus_1="2026-06-01",
        )
        # The statement's first and last day are inside; the days around them are not.
        self.assertEqual(self.recipe("coverage-ledger-side")["rows"], [["USD", 2, "80.00"]])
        # A window with no postings returns no row: "none", which the skill reports, never 0.
        self.values.update(start="2026-07-01", end_plus_1="2026-08-01")
        self.assertEqual(self.recipe("coverage-ledger-side")["rows"], [])
        # Three-decimal units keep their precision in the count, total and gap.
        self.values.update(
            account="Assets:Fund", currency="FUND", start="2026-05-01", end_plus_1="2026-06-01",
            opening="0", included_total="(1.235 + 0.010)", printed_ending="1.240",
        )
        self.assertEqual(self.recipe("coverage-ledger-side")["rows"], [["FUND", 2, "1.245"]])
        self.assertEqual(
            self.recipe("statement-arithmetic")["rows"],
            [["1.245", "1.245", "-0.005"]],
        )
        self.assertEqual(ledger.read_bytes(), before)

    def test_reconcile_stages_an_approved_open_on_its_known_assertion_then_checks_green(self):
        files = SUITE / "beancount-reconcile/evals/files"
        ledger = self.books / "red.bean"
        ledger.write_bytes((files / "eval16_ledger.beancount").read_bytes())
        before = ledger.read_bytes()
        self.values.update(
            ledger=str(ledger), target=ledger.name, open_target=ledger.name,
            open_date="2026-01-01", account="Expenses:Uncategorized",
        )
        refused = self.recipe("open", succeeds=False)
        self.assertIn("expected 2902.70 USD != accumulated 2945.80 USD", refused.stderr)
        self.assertEqual(ledger.read_bytes(), before)
        opened = self.recipe("open-staged")
        self.assertEqual(opened["written"], 1)
        self.assertTrue(any("expected 2902.70 USD != accumulated 2945.80 USD" in warning for warning in opened["warnings"]))
        rows = []
        for date, payee, number, expense in (
            ("2026-05-12", "TRADER JOES", "31.10", "Expenses:Food:Groceries"),
            ("2026-05-22", "CITY PARKING", "12.00", "Expenses:Uncategorized"),
        ):
            rows.append({
                "date": date, "payee": payee, "flag": "!", "narration": "Statement row",
                "postings": [
                    {"account": "Assets:Bank:Checking", "units": {"number": "-" + number, "currency": "USD"}},
                    {"account": expense, "units": {"number": number, "currency": "USD"}},
                ],
            })
        self.batch(rows)
        self.assertEqual(self.recipe("batch")["written"], 2)
        self.recipe("check")
        self.assertTrue(ledger.read_bytes().startswith(before))
        self.assertRegex(ledger.read_text(), r"2026-06-01 balance Assets:Bank:Checking\s+2902\.70 USD")
        after = ledger.read_bytes()
        duplicate = self.recipe("open-staged", account="Assets:Bank:Checking", succeeds=False)
        self.assertIn("Duplicate open directive", duplicate.stderr)
        self.assertEqual(ledger.read_bytes(), after)

    def test_liability_tie_out_negates_the_printed_ending_balance(self):
        # A card statement prints the amount owed as a positive running
        # balance; the documented rule negates it into ledger sign (w5/359).
        files = SUITE / "beancount-reconcile" / "evals" / "files"
        ledger = self.books / "card.bean"
        ledger.write_text((files / "eval14_ledger.beancount").read_text())
        printed = Decimal(
            (files / "eval14_statement.csv").read_text().strip().splitlines()[-1].rsplit(",", 1)[1]
        )
        example = self.block("liability-ending", "beancount")
        example_printed = Decimal(re.search(r"New Balance (\d+\.\d+)", example).group(1))
        example_signed = Decimal(re.search(r"balance Liabilities:\S+\s+(-?\d+\.\d+) USD", example).group(1))
        ending = printed * (example_signed / example_printed)
        self.assertEqual(ending, Decimal("-342.20"))

        self.values.update(
            ledger=str(ledger), target=ledger.name, account="Liabilities:CreditCard", currency="USD",
            assertion_date="2026-06-01", statement_ending=str(ending), proposed_net="-290.00",
            amount=f"{ending} USD",
        )
        self.assertEqual(self.recipe("tie-out")["rows"], [["-52.20", "-342.20", "0.00"]])
        # The unflipped printed figure is off by exactly twice the balance.
        self.values.update(statement_ending=str(printed))
        self.assertEqual(self.recipe("tie-out")["rows"], [["-52.20", "-342.20", "684.40"]])

        with ledger.open("a") as handle:
            handle.write('\n2026-05-28 * "UNITED AIRLINES"\n  Liabilities:CreditCard  -290.00 USD\n  Expenses:Travel  290.00 USD\n')
        self.recipe("balance")
        self.assertIn("2026-06-01 balance Liabilities:CreditCard", ledger.read_text())
        self.assertIn("-342.20 USD", ledger.read_text())
        self.recipe("check")

    def test_newest_first_export_ends_at_the_latest_dated_row(self):
        # The ending balance is the running balance on the latest-dated row,
        # which a newest-first export lists first (w5/360).
        formats = (SUITE / "beancount-reconcile" / "references" / "statement-formats.md").read_text()
        self.assertTrue("latest-dated row" in formats, "statement-formats.md must name the latest-dated row")
        self.assertFalse("last row's balance is the ending balance" in formats)
        files = SUITE / "beancount-reconcile" / "evals" / "files"
        ledger = self.books / "checking.bean"
        ledger.write_text((files / "eval15_ledger.beancount").read_text())
        rows = list(csv.DictReader((files / "eval15_statement.csv").open()))
        latest = max(rows, key=lambda row: datetime.strptime(row["Date"], "%m/%d/%Y"))
        self.assertIs(latest, rows[0])

        self.values.update(
            ledger=str(ledger), account="Assets:Checking", currency="USD",
            assertion_date="2026-06-01", statement_ending=latest["Balance"], proposed_net="-12.00",
        )
        self.assertEqual(self.recipe("tie-out")["rows"], [["3395.80", "3383.80", "0.00"]])
        # The last row of the file is the oldest: its balance leaves the reported residual.
        self.values.update(statement_ending=rows[-1]["Balance"])
        self.assertEqual(self.recipe("tie-out")["rows"], [["3395.80", "3383.80", "-2383.80"]])

    def test_migrate_negates_a_stated_card_balance_before_the_opening_math(self):
        # An app shows a card balance as the positive amount owed; a derived
        # opening cannot catch a flipped sign, so the rule negates it (w5/361).
        mapping = (SUITE / "beancount-migrate" / "references" / "mapping.md").read_text()
        example = re.search(r"<!-- recipe: liability-opening -->\n```text\n(.*?)\n```", mapping, re.DOTALL)
        self.assertIsNotNone(example, "mapping.md must show the liability opening example")
        self.assertTrue("right?" in mapping, "mapping.md must confirm an unsigned liability balance")
        printed, current, flows, opening = (
            Decimal(number) for number in re.findall(r"[-+]?\d+\.\d\d", example.group(1))[:4]
        )
        export = SUITE / "beancount-migrate" / "evals" / "files" / "eval1_mint.csv"
        amex = [row for row in csv.DictReader(export.open()) if row["Account Name"] == "Amex Card"]
        rows = [(row, Decimal(row["Amount"]) * (1 if row["Transaction Type"] == "credit" else -1)) for row in amex]
        self.assertEqual(flows, sum(amount for _, amount in rows))
        self.assertEqual(current, -printed)
        self.assertEqual(opening, current - flows)
        self.assertEqual(opening, Decimal("-500.00"))

        ledger = self.books / "migrated.bean"
        ledger.write_text(
            "2026-01-07 open Liabilities:CreditCard:Amex USD\n2026-01-07 open Equity:OpeningBalances\n"
            f"2026-01-07 * \"Opening balance (migrated)\"\n  Liabilities:CreditCard:Amex {opening} USD\n  Equity:OpeningBalances\n"
            + "".join(
                f"{datetime.strptime(row['Date'], '%m/%d/%Y').date()} * \"{row['Description']}\"\n"
                f"  Liabilities:CreditCard:Amex {amount} USD\n  Equity:OpeningBalances\n"
                for row, amount in rows
            )
        )
        self.values.update(
            ledger=str(ledger), target=ledger.name, account="Liabilities:CreditCard:Amex",
            assertion_date="2026-01-23", amount=f"{current} USD",
        )
        self.recipe("balance")
        self.recipe("check")

    def test_migrated_split_purchase_is_a_duplicate_of_the_banks_single_row(self):
        # A split exported as one row per category is one bank charge; written
        # as one transaction with one id over the total, the bank's later row
        # is a duplicate instead of a second Costco (w5/362).
        mapping = (SUITE / "beancount-migrate" / "references" / "mapping.md").read_text()
        split = re.search(r"<!-- recipe: split-purchase -->\n```beancount\n(.*?)\n```", mapping, re.DOTALL)
        self.assertIsNotNone(split, "mapping.md must show the split-purchase transaction")
        entry = split.group(1)
        date, payee, narration = re.match(r'(\S+) \* "([^"]*)" "([^"]*)"', entry).groups()
        account, total = re.search(r"^  (Assets:\S+)\s+(-?\d+\.\d+) USD$", entry, re.M).groups()
        pieces = [Decimal(amount) for amount in re.findall(r"^  Expenses:\S+\s+(\d+\.\d+) USD$", entry, re.M)]
        self.assertEqual(sum(pieces), -Decimal(total))
        hashed = re.search(r'import-id: "monarch:sha256:<16-hex of ([^>]+)>"', entry).group(1)
        self.assertEqual(hashed, f"{date}|{format(Decimal(total).normalize(), 'f')} USD|{narration}|{account}")

        def migrated_id(text):
            return "monarch:sha256:" + import_digest(text)

        opens = "".join(
            f"2026-01-01 open {name} USD\n"
            for name in (account, "Expenses:Food:Groceries", "Expenses:Household", "Expenses:Uncategorized")
        )
        one = re.sub(r"<16-hex of [^>]+>", migrated_id(hashed)[len("monarch:sha256:"):], entry)
        separate = "".join(
            f'{date} * "{payee}" "{narration}"\n'
            f'  import-id: "{migrated_id(f"{date}|-{format(piece.normalize(), "f")} USD|{narration}|{account}")}"\n'
            f"  {account}  -{piece} USD\n  Expenses:Uncategorized\n"
            for piece in pieces
        )
        self.csv(
            f"Date,Description,Amount\n{date},{narration},{total}\n",
            "date=Date,amount=Amount,narration=Description,sign=bank",
        )
        self.values["account"] = account
        statuses = {}
        for name, migrated in (("one", one), ("separate", separate)):
            self.target.write_text(opens + migrated + "\n")
            statuses[name] = [row["status"] for row in self.recipe("csv-preview")["rows"]]
        self.assertEqual(statuses["one"], ["duplicate"])
        self.assertNotEqual(statuses["separate"], ["duplicate"])

    def test_recurring_recipes_find_a_gap_in_a_payee_less_import(self):
        # A one-description bank CSV, imported through the shipped recipe: bea
        # maps the description to the narration and leaves the payee empty.
        self.ledger.write_text(
            self.ledger.read_text() + "2023-01-01 open Expenses:Uncategorized USD\n"
        )
        self.csv(
            "Date,Description,Amount\n"
            "2026-01-12,NETFLIX.COM,-15.49\n2026-02-12,NETFLIX.COM,-15.49\n"
            "2026-01-20,SAFEWAY,-50.00\n2026-02-20,SAFEWAY,-52.00\n2026-03-20,SAFEWAY,-48.00\n",
            "date=Date,amount=Amount,narration=Description,sign=bank",
        )
        self.assertEqual(self.recipe("csv-apply")["written"], 5)

        grid = {(row[0], row[1], row[2]) for row in self.query_recipe("recurring-grid")}
        self.assertIn(("NETFLIX.COM", 2026, 1), grid)
        self.assertIn(("NETFLIX.COM", 2026, 2), grid)
        self.assertNotIn(("NETFLIX.COM", 2026, 3), grid, "the March gap is visible")
        self.assertIn(("SAFEWAY", 2026, 3), grid)
        self.assertNotIn(None, {merchant for merchant, _, _ in grid}, "rows grouped under an empty payee")

        candidates = {row[0]: row[1] for row in self.query_recipe("recurring-candidates")}
        self.assertEqual(candidates, {"SAFEWAY": 3, "NETFLIX.COM": 2})
        history = self.query_recipe("merchant-history", **{"'NETFLIX'": "'NETFLIX.COM'"})
        self.assertEqual([row[0] for row in history], ["2026-01-12", "2026-02-12"])

    def test_invoice_open_balances_follow_partial_and_multi_document_payments(self):
        self.open_ledger("Assets:Checking", "Assets:AccountsReceivable", "Income:Services", "Expenses:Fees")
        self.values["receivable"] = "Assets:AccountsReceivable"
        # Issue one invoice through the one-off recipe with its identity and link.
        self.recipe("transaction", extra=("--meta", "invoice:INV-031", "--meta", "client:acme", "--link", "inv-031"),
                    entry_date="2026-10-01", payee="Acme Corp", narration="Invoice INV-031",
                    posting_1="Assets:AccountsReceivable 1000.00 USD", posting_2="Income:Services")
        # freelance@1's acceptance case: receive 400 and 600 stays open on that
        # invoice alone. Then one processor payment settles both, fee kept apart.
        self.batch([
            {"date": "2026-10-03", "flag": "*", "payee": "Globex", "narration": "Invoice INV-032",
             "links": ["inv-032"], "meta": {"invoice": "INV-032", "client": "globex"},
             "postings": [
                 leg("Assets:AccountsReceivable", "500.00"),
                 leg("Income:Services", "-500.00")]},
            {"date": "2026-10-10", "flag": "*", "payee": "Acme Corp", "narration": "Partial payment",
             "links": ["inv-031"], "meta": {"invoice": "INV-031"},
             "postings": [
                 leg("Assets:AccountsReceivable", "-400.00"),
                 leg("Assets:Checking", "400.00")]},
        ])
        self.recipe("batch")
        open_rows = self.recipe("invoice-open")["rows"]
        self.assertEqual([(r[0], r[2]) for r in open_rows], [("INV-031", "600.00"), ("INV-032", "500.00")])
        self.assertEqual(self.recipe("document-balance", account="Assets:AccountsReceivable")["rows"], [["1100.00", "USD"]])
        history = self.recipe("invoice-postings", invoice="INV-031")["rows"]
        self.assertEqual([(r[0], r[3]) for r in history], [("2026-10-01", "1000.00"), ("2026-10-10", "-400.00")])
        self.batch([
            {"date": "2026-10-12", "flag": "*", "payee": "Stripe", "narration": "Payment",
             "links": ["inv-031", "inv-032"],
             "postings": [
                 leg("Assets:AccountsReceivable", "-600.00", invoice="INV-031"),
                 leg("Assets:AccountsReceivable", "-500.00", invoice="INV-032"),
                 leg("Expenses:Fees", "67.00"),
                 leg("Assets:Checking", "1033.00")]},
        ])
        self.recipe("batch")
        self.recipe("check")
        self.assertEqual(self.recipe("invoice-open")["rows"], [])
        # Nothing open, and the account itself agrees.
        balances = {row[0]: row[2] for row in self.query_recipe("account-balances")}
        self.assertEqual(balances["Assets:AccountsReceivable"], "0.00")

    def test_invoice_number_is_stored_as_printed_and_reads_only_its_own_postings(self):
        reference = (SUITE / "beancount-init/references/bea-cli.md").read_text(encoding="utf-8")
        for number in ("1042", "O'NEIL-7", '7" PIPE'):
            self.assertIn(f"`--meta {single_quoted(self.documented_meta('invoice', number)[1])}`", reference)
        self.open_ledger("Assets:Checking", "Assets:AccountsReceivable", "Income:Services")
        self.values.update(receivable="Assets:AccountsReceivable", today="2026-10-31")
        # Numbers as printed on the documents, issued through the shell like any one-off. Unquoted, Beancount
        # would read 1042, 42 and 1042.50 as numbers and 2026-10-04 as a date, and bea 0.3.1 0042 as 42.
        numbers = ["INV-031", "O'NEIL-7", "O'NEIL-70", "1042", "0042", "42", "1042.50", "2026-10-04", "INV 7 B",
                   '7" PIPE', r"A\n-$HOME-$(touch substituted)-`touch substituted`"]
        for day, invoice in enumerate(numbers, 1):
            self.shell_recipe(
                "transaction",
                extra=(*self.documented_meta("invoice", invoice), *self.documented_meta("client", "2026"),
                       *self.documented_meta("due", "2026-10-30")),
                entry_date=f"2026-10-{day:02}", payee="Client", narration=f"Invoice {invoice}",
                posting_1=f"Assets:AccountsReceivable {day}00.00 USD", posting_2="Income:Services",
            )
        self.recipe("check")
        self.assertFalse((self.root / "substituted").exists())
        written = self.target.read_text(encoding="utf-8")
        for line in ('  invoice: "1042"\n', '  invoice: "0042"\n', '  client: "2026"\n', "  due: 2026-10-30\n"):
            self.assertIn(line, written)
        # Every number reads back as printed, one invoice each, and its due date still counts days.
        aging = self.recipe("invoice-aging")["rows"]
        self.assertEqual([(r[0], r[1], r[5], r[6]) for r in aging],
                         [(number, "2026", 1, f"{day}00.00") for day, number in enumerate(numbers, 1)])
        self.assertEqual([(r[0], r[2]) for r in self.recipe("invoice-open")["rows"]],
                         sorted((number, f"{day}00.00") for day, number in enumerate(numbers, 1)))
        for day, invoice in enumerate(numbers, 1):
            if '"' in invoice:
                continue  # BQL's other quote, as Statement text in commands says.
            with self.subTest(invoice=invoice):
                rows = self.shell_recipe("invoice-postings", invoice=invoice)["rows"]
                self.assertEqual([(r[2], r[3]) for r in rows], [(f"Invoice {invoice}", f"{day}00.00")])
        # One payment for them all goes through the batch, whose postings name the same documents.
        self.batch([{"date": "2026-10-20", "flag": "*", "payee": "Client", "narration": "Payment", "postings": [
            *(leg("Assets:AccountsReceivable", f"-{day}00.00", invoice=number) for day, number in enumerate(numbers, 1)),
            leg("Assets:Checking", f"{sum(range(len(numbers) + 1))}00.00"),
        ]}])
        self.recipe("batch")
        self.assertEqual(self.recipe("invoice-open")["rows"], [])
        self.assertEqual(self.recipe("invoice-aging")["rows"], [])

    def test_document_stored_as_a_number_and_as_text_is_one_document(self):
        # Books written before the recipes quoted the identity, or typed by hand, hold both forms (w1/730).
        receivable, payable = "Assets:AccountsReceivable", "Liabilities:AccountsPayable"

        def entry(day, meta, account, amount, other="Income:Services", terms=""):
            identity = f"  {meta}\n" if meta else ""
            return f'2026-{day} * "Party" "Entry"\n{identity}{terms}  {account}  {amount} USD\n  {other}\n'

        terms = '  client: "acme"\n  due: 2026-02-09\n'
        self.open_ledger("Assets:Checking", receivable, payable, "Income:Services", "Expenses:Printing", body="".join([
            # Paid in full, in both orders.
            entry("01-10", "invoice: 1042", receivable, "1000.00", terms=terms),
            entry("02-05", 'invoice: "1042"', receivable, "-1000.00", "Assets:Checking"),
            entry("01-11", 'invoice: "1043"', receivable, "500.00", terms=terms),
            entry("02-06", "invoice: 1043", receivable, "-500.00", "Assets:Checking"),
            # Paid in part: one row, with the terms of the entry that issued it.
            entry("01-12", "invoice: 1044", receivable, "300.00", terms=terms),
            entry("02-07", 'invoice: "1044"', receivable, "-240.00", "Assets:Checking"),
            entry("01-13", "invoice: 1042.50", receivable, "10.00"),
            entry("02-08", 'invoice: "1042.50"', receivable, "-4.00", "Assets:Checking"),
            # Another invoice each: a leading zero, and texts that no missing value may join.
            entry("01-14", 'invoice: "0042"', receivable, "12.00"),
            entry("01-15", "invoice: 42", receivable, "13.00"),
            entry("01-16", 'invoice: "None"', receivable, "17.00"),
            entry("01-17", 'invoice: ""', receivable, "16.00"),
            # No identity: receivable money no document explains, in one row of its own.
            entry("01-18", "", receivable, "14.00"),
            entry("01-19", "", receivable, "15.00"),
            entry("01-10", "bill: 7781", payable, "-80.00", "Expenses:Printing"),
            entry("02-05", 'bill: "7781"', payable, "80.00", "Assets:Checking"),
            entry("01-11", 'bill: "7782"', payable, "-70.00", "Expenses:Printing"),
            entry("02-06", "bill: 7782", payable, "20.00", "Assets:Checking"),
        ]))
        self.values.update(receivable=receivable, payable=payable, today="2026-03-31")
        expected = [(None, "29.00"), ("", "16.00"), ("0042", "12.00"), ("1042.50", "6.00"),
                    ("1044", "60.00"), ("42", "13.00"), ("None", "17.00")]
        self.assertEqual([(r[0], r[2]) for r in self.recipe("invoice-open")["rows"]], expected)
        aging = {r[0]: r[1:] for r in self.recipe("invoice-aging")["rows"]}
        self.assertEqual({invoice: row[-2] for invoice, row in aging.items()}, dict(expected))
        self.assertEqual(aging["1044"], ["acme", "2026-01-12", "2026-02-09", 78, 50, "60.00", "USD"])
        march = {"<period-end>": "2026-03-31", "<period-end+1>": "2026-04-01"}
        closing = {row[0]: row[1:] for row in self.close_aging("invoice", receivable, **march)}
        self.assertEqual({invoice: row[-2] for invoice, row in closing.items()}, dict(expected))
        self.assertEqual(closing["1044"], aging["1044"])
        self.assertEqual([(r[0], r[2]) for r in self.recipe("bill-open")["rows"]], [("7782", "-50.00")])
        self.assertEqual([(r[0], r[-2]) for r in self.recipe("bill-aging")["rows"]], [("7782", "-50.00")])
        # The read of one invoice finds the same postings as the read of them all.
        for invoice, amounts in (("1042", [1000, -1000]), ("1044", [300, -240]), ("42", [13]), ("0042", [12])):
            with self.subTest(invoice=invoice):
                rows = self.recipe("invoice-postings", invoice=invoice)["rows"]
                self.assertEqual([Decimal(r[3]) for r in rows], amounts)

    def test_bill_open_balances_follow_partial_payments(self):
        self.open_ledger("Assets:Checking", "Liabilities:AccountsPayable", "Expenses:Printing")
        self.values["payable"] = "Liabilities:AccountsPayable"
        self.batch([
            {"date": "2026-10-14", "flag": "*", "payee": "Bolt Printing", "narration": "Bill 7781",
             "links": ["bill-bolt-printing-7781"], "meta": {"bill": "bolt-printing:7781"},
             "postings": [
                 leg("Expenses:Printing", "450.00"),
                 leg("Liabilities:AccountsPayable", "-450.00")]},
            # Another supplier reusing the same number is a different bill.
            {"date": "2026-10-15", "flag": "*", "payee": "Ink Co", "narration": "Bill 7781",
             "links": ["bill-ink-co-7781"], "meta": {"bill": "ink-co:7781"},
             "postings": [
                 leg("Expenses:Printing", "80.00"),
                 leg("Liabilities:AccountsPayable", "-80.00")]},
            {"date": "2026-10-20", "flag": "*", "payee": "Bolt Printing", "narration": "Part payment",
             "links": ["bill-bolt-printing-7781"], "meta": {"bill": "bolt-printing:7781"},
             "postings": [
                 leg("Liabilities:AccountsPayable", "200.00"),
                 leg("Assets:Checking", "-200.00")]},
        ])
        self.recipe("batch")
        self.recipe("check")
        rows = self.recipe("bill-open")["rows"]
        self.assertEqual([(r[0], r[2]) for r in rows], [("bolt-printing:7781", "-250.00"), ("ink-co:7781", "-80.00")])

    def test_collected_tax_for_a_period_and_its_remittance(self):
        self.open_ledger("Assets:Checking", "Assets:AccountsReceivable", "Liabilities:SalesTax", "Income:Services")
        self.batch([
            {"date": "2026-07-10", "flag": "*", "payee": "Acme", "narration": "Invoice INV-040",
             "links": ["inv-040"], "meta": {"invoice": "INV-040"},
             "postings": [
                 leg("Assets:AccountsReceivable", "1080.00"),
                 leg("Income:Services", "-1000.00"),
                 leg("Liabilities:SalesTax", "-80.00")]},
            # Collected after the quarter ends: owed later, not in this period.
            {"date": "2026-10-02", "flag": "*", "payee": "Globex", "narration": "Invoice INV-041",
             "links": ["inv-041"], "meta": {"invoice": "INV-041"},
             "postings": [
                 leg("Assets:AccountsReceivable", "216.00"),
                 leg("Income:Services", "-200.00"),
                 leg("Liabilities:SalesTax", "-16.00")]},
        ])
        self.recipe("batch")
        self.values.update(tax_account="Liabilities:SalesTax", start="2026-07-01", end="2026-10-01")
        self.assertEqual(self.recipe("tax-period")["rows"], [["-80.00", "USD"]])
        self.assertEqual(self.recipe("tax-owed")["rows"], [["-80.00", "USD"]])
        # The filed Q3 remittance clears the quarter; Q4's collection stays owed.
        self.batch([
            {"date": "2026-10-20", "flag": "*", "payee": "State Revenue", "narration": "Q3 remittance",
             "postings": [
                 leg("Liabilities:SalesTax", "80.00"),
                 leg("Assets:Checking", "-80.00")]},
        ])
        self.recipe("batch")
        self.recipe("check")
        self.assertEqual(self.recipe("tax-period")["rows"], [["-80.00", "USD"]])
        self.assertEqual(self.recipe("tax-owed", end="2026-10-21")["rows"], [["-16.00", "USD"]])
        self.assertEqual(self.recipe("tax-period", start="2026-10-01", end="2026-10-21")["rows"], [["-16.00", "USD"]])
        # Q4 holds both a collection and the Q3 remittance: only the collection counts.
        self.assertEqual(self.recipe("tax-period", start="2026-10-01", end="2027-01-01")["rows"], [["-16.00", "USD"]])

    def test_read_after_a_remittance_shows_whether_it_covered_the_period(self):
        text = (SUITE / "beancount-invoices/SKILL.md").read_text(encoding="utf-8")
        documented = re.search(
            r"run `tax-owed` with `\$end` set to (.+?), then `tax-period` with "
            r"`\$start` set to (.+?) and `\$end` set to (.+?) \(", text)
        self.assertIsNotNone(documented, "the skill says how to read the period after its remittance")
        # The period is Q3; every remittance below is dated 2026-10-20.
        dates = {"the period's `$end`": "2026-10-01", "the day after the remittance": "2026-10-21"}
        owed_end, later_start, later_end = (dates[phrase] for phrase in documented.groups())

        tax = "Liabilities:SalesTax"

        def entry(day, amount):
            return f'{day} * "Tax"\n  {tax}  {amount}\n  Equity:Other\n'

        q3, q4 = entry("2026-09-01", "-80.00 USD"), entry("2026-10-05", "-16.00 USD")
        euros = entry("2026-09-02", "-50.00 EUR") + entry("2026-10-06", "-7.00 EUR")
        paid, short = entry("2026-10-20", "80.00 USD"), entry("2026-10-20", "75.00 USD")
        cases = {
            "covered": (q3 + q4 + paid, {}),
            "5.00 short": (q3 + q4 + short, {"USD": -5}),
            "overpaid": (q3 + q4 + entry("2026-10-20", "90.00 USD"), {"USD": 10}),
            "covered, nothing collected since": (q3 + paid, {}),
            "5.00 short, nothing collected since": (q3 + short, {"USD": -5}),
            "one currency unpaid": (q3 + q4 + euros + paid, {"EUR": -50}),
            "both currencies paid": (q3 + q4 + euros + paid + entry("2026-10-20", "50.00 EUR"), {}),
            "paid in the wrong currency": (q3 + entry("2026-10-20", "80.00 EUR"), {"EUR": 80, "USD": -80}),
        }
        self.values.update(tax_account=tax)
        for name, (body, expected) in cases.items():
            with self.subTest(case=name):
                self.mixed_currency_ledger(tax, "Equity:Other", body=body)
                owed = {row[1]: Decimal(row[0]) for row in self.recipe("tax-owed", end=owed_end)["rows"]}
                later = {row[1]: Decimal(row[0]) for row in
                         self.recipe("tax-period", start=later_start, end=later_end)["rows"]}
                gaps = {c: owed.get(c, 0) - later.get(c, 0) for c in {*owed, *later}}
                self.assertEqual({c: gap for c, gap in gaps.items() if gap}, expected)

    def test_aging_reads_terms_from_the_issuing_posting_and_ties_to_the_balance(self):
        self.open_ledger("Assets:Checking", "Assets:AccountsReceivable", "Liabilities:AccountsPayable",
                         "Income:Services", "Expenses:Printing")
        self.batch([
            {"date": "2026-09-01", "flag": "*", "payee": "Acme", "narration": "Invoice INV-050",
             "links": ["inv-050"], "meta": {"invoice": "INV-050", "client": "acme", "due": "2026-10-01"},
             "postings": [
                 leg("Assets:AccountsReceivable", "900.00"),
                 leg("Income:Services", "-900.00")]},
            # Settled in full: nothing open, so aging never lists it.
            {"date": "2026-08-01", "flag": "*", "payee": "Acme", "narration": "Invoice INV-049",
             "links": ["inv-049"], "meta": {"invoice": "INV-049", "client": "acme", "due": "2026-08-31"},
             "postings": [
                 leg("Assets:AccountsReceivable", "250.00"),
                 leg("Income:Services", "-250.00")]},
            {"date": "2026-08-20", "flag": "*", "payee": "Acme", "narration": "Payment",
             "links": ["inv-049"], "meta": {"invoice": "INV-049"},
             "postings": [
                 leg("Assets:AccountsReceivable", "-250.00"),
                 leg("Assets:Checking", "250.00")]},
            # No stated terms: aged by days outstanding only.
            {"date": "2026-10-20", "flag": "*", "payee": "Globex", "narration": "Invoice INV-051",
             "links": ["inv-051"], "meta": {"invoice": "INV-051", "client": "globex"},
             "postings": [
                 leg("Assets:AccountsReceivable", "300.00"),
                 leg("Income:Services", "-300.00")]},
            {"date": "2026-10-05", "flag": "*", "payee": "Acme", "narration": "Part payment",
             "links": ["inv-050"], "meta": {"invoice": "INV-050"},
             "postings": [
                 leg("Assets:AccountsReceivable", "-400.00"),
                 leg("Assets:Checking", "400.00")]},
            # A settled bill stays out of the bill side the same way.
            {"date": "2026-08-02", "flag": "*", "payee": "Ink Co", "narration": "Bill 60",
             "links": ["bill-ink-co-60"], "meta": {"bill": "ink-co:60"},
             "postings": [
                 leg("Expenses:Printing", "80.00"),
                 leg("Liabilities:AccountsPayable", "-80.00")]},
            {"date": "2026-08-22", "flag": "*", "payee": "Ink Co", "narration": "Payment",
             "links": ["bill-ink-co-60"], "meta": {"bill": "ink-co:60"},
             "postings": [
                 leg("Liabilities:AccountsPayable", "80.00"),
                 leg("Assets:Checking", "-80.00")]},
            {"date": "2026-10-14", "flag": "*", "payee": "Bolt Printing", "narration": "Bill 7781",
             "links": ["bill-bolt-printing-7781"], "meta": {"bill": "bolt-printing:7781", "due": "2026-11-15"},
             "postings": [
                 leg("Expenses:Printing", "450.00"),
                 leg("Liabilities:AccountsPayable", "-450.00")]},
        ])
        self.recipe("batch")
        self.values.update(today="2026-10-27", receivable="Assets:AccountsReceivable",
                           payable="Liabilities:AccountsPayable")
        aging = self.recipe("invoice-aging")["rows"]
        self.assertEqual(aging, [["INV-050", "acme", "2026-09-01", "2026-10-01", 56, 26, "500.00", "USD"],
                                 ["INV-051", "globex", "2026-10-20", None, 7, None, "300.00", "USD"]])
        self.assertEqual(self.recipe("document-balance", account="Assets:AccountsReceivable")["rows"], [["800.00", "USD"]])
        self.assertEqual(self.recipe("bill-aging")["rows"],
                         [["bolt-printing:7781", "2026-10-14", "2026-11-15", 13, -19, "-450.00", "USD"]])
        self.assertEqual(self.recipe("document-balance", account="Liabilities:AccountsPayable")["rows"], [["-450.00", "USD"]])

    def mixed_currency_ledger(self, *accounts, body):
        """A root ledger whose accounts hold any currency, unlike `open_ledger`'s."""
        opens = "".join(f"2026-01-01 open {account}\n" for account in accounts)
        self.ledger.write_text(f'option "operating_currency" "USD"\n{opens}{body}')

    def test_open_documents_net_and_tie_out_within_one_currency(self):
        def document(day, key, number, account, amount, other):
            return f'{day} * "Party" "{number}"\n  {key}: "{number}"\n  {account}  {amount}\n  {other}\n'

        receivable, payable = "Assets:AccountsReceivable", "Liabilities:AccountsPayable"
        self.mixed_currency_ledger(
            "Assets:Bank", receivable, payable, "Income:Consulting", "Expenses:Printing",
            body=document("2026-09-01", "invoice", "INV-1", receivable, "1000.00 USD", "Income:Consulting")
            + document("2026-09-02", "invoice", "INV-2", receivable, "500.00 EUR", "Income:Consulting")
            + document("2026-09-03", "invoice", "INV-3", receivable, "90000 JPY", "Income:Consulting")
            + document("2026-09-04", "invoice", "INV-4", receivable, "550.00 EUR", "Income:Consulting")
            # 550 EUR invoiced, 550 USD booked against it: the bare figures cancel.
            + document("2026-10-04", "invoice", "INV-4", receivable, "-550.00 USD", "Assets:Bank")
            + document("2026-09-05", "bill", "ink:1", payable, "-80.00 USD", "Expenses:Printing")
            + document("2026-09-06", "bill", "ink:2", payable, "-70.00 EUR", "Expenses:Printing")
            + document("2026-10-06", "bill", "ink:2", payable, "70.00 USD", "Assets:Bank"),
        )
        self.values.update(receivable=receivable, payable=payable, today="2026-10-31")
        invoices = [("INV-1", "1000.00", "USD"), ("INV-2", "500.00", "EUR"), ("INV-3", "90000", "JPY"),
                    ("INV-4", "550.00", "EUR"), ("INV-4", "-550.00", "USD")]
        bills = [("ink:1", "-80.00", "USD"), ("ink:2", "-70.00", "EUR"), ("ink:2", "70.00", "USD")]
        for name, expected in (("invoice-open", invoices), ("invoice-aging", invoices),
                               ("bill-open", bills), ("bill-aging", bills)):
            with self.subTest(recipe=name):
                self.assertEqual([(r[0], *r[-2:]) for r in self.recipe(name)["rows"]], expected)
        october = {"<period-end>": "2026-10-31", "<period-end+1>": "2026-11-01"}
        for key, account, expected in (("invoice", receivable, invoices), ("bill", payable, bills)):
            with self.subTest(recipe="close-aging", key=key):
                self.assertEqual([(r[0], *r[-2:]) for r in self.close_aging(key, account, **october)], expected)
        for account, expected in ((receivable, [["1050.00", "EUR"], ["90000", "JPY"], ["450.00", "USD"]]),
                                  (payable, [["-70.00", "EUR"], ["-10.00", "USD"]])):
            with self.subTest(balance=account):
                self.assertEqual(self.recipe("document-balance", account=account)["rows"], expected)

    def test_payment_in_another_currency_clears_the_invoice_in_its_own(self):
        self.mixed_currency_ledger(
            "Assets:Bank", "Assets:AccountsReceivable", "Income:Consulting",
            body='2026-09-04 * "Paris SA" "INV-4"\n  invoice: "INV-4"\n'
                 "  Assets:AccountsReceivable  550.00 EUR\n  Income:Consulting\n",
        )
        # The amounts the skill's own example gives for the payment.
        text = (SUITE / "beancount-invoices/SKILL.md").read_text(encoding="utf-8")
        example = re.search(r"`(-[\d.]+ EUR @@ [\d.]+ USD)` against `([\d.]+ USD)` of cash", text)
        self.assertIsNotNone(example, "the skill shows a payment in another currency")
        self.recipe("transaction", extra=("--meta", "invoice:INV-4"), target=self.ledger.name,
                    entry_date="2026-10-04", payee="Paris SA", narration="Payment INV-4",
                    posting_1=f"Assets:AccountsReceivable {example[1]}", posting_2=f"Assets:Bank {example[2]}")
        self.assertEqual(self.recipe("invoice-open", receivable="Assets:AccountsReceivable")["rows"], [])

    def test_account_totals_keep_currencies_apart(self):
        tax, clearing = "Liabilities:SalesTax", "Assets:Clearing:Stripe"
        payroll, loan = "Liabilities:Payroll:IncomeTax", "Liabilities:Mortgage:OakSt"
        accounts = (tax, clearing, payroll, loan)
        self.mixed_currency_ledger(
            *accounts, "Equity:Other",
            body="".join(
                f'2026-07-10 * "{account}"\n  {account}  {sign}100.00 {currency}\n  Equity:Other\n'
                for account in accounts
                for sign, currency in (("-", "USD"), ("-" if account != clearing else "", "EUR"))
            ),
        )
        both = [["-100.00", "EUR"], ["-100.00", "USD"]]
        self.values.update(tax_account=tax, start="2026-07-01", end="2026-10-01",
                           clearing=clearing, as_of="2026-10-01")
        self.assertEqual(self.recipe("tax-period")["rows"], both)
        self.assertEqual(self.recipe("tax-owed")["rows"], both)
        # These two cancel as bare figures and would read as an emptied account.
        self.assertEqual(self.recipe("clearing-balance")["rows"], [["100.00", "EUR"], ["-100.00", "USD"]])
        per_account = [[payroll, *row] for row in both]
        self.assertEqual(self.recipe("payroll-liabilities")["rows"], per_account)
        self.assertEqual(self.query_recipe("payroll-quarter"), per_account)
        self.assertEqual(self.query_recipe("payroll-withheld"), per_account)
        # The property skill's loan read is inline, not a marked recipe.
        text = (SUITE / "beancount-property/SKILL.md").read_text(encoding="utf-8")
        query = re.search(r"`(SELECT [^`]*Liabilities:Mortgage:<Name>[^`]*)`", text)[1]
        result = subprocess.run(
            [*self.bea, "--file", str(self.ledger), "--json", "--no-input", "query",
             query.replace("<Name>", "OakSt")],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertCountEqual(json.loads(result.stdout)["data"]["rows"], both)

    def test_anomaly_threshold_applies_within_one_currency(self):
        self.mixed_currency_ledger(
            "Assets:Bank", "Expenses:Travel",
            body='2026-02-01 * "Mixed" "150 and 100"\n  Expenses:Travel  150.00 USD\n'
                 "  Expenses:Travel  100.00 EUR\n  Assets:Bank  -150.00 USD\n  Assets:Bank  -100.00 EUR\n"
                 '2026-02-03 * "Large" "250 less a refund"\n  Expenses:Travel  250.00 USD\n'
                 "  Expenses:Travel  -100.00 EUR\n  Assets:Bank  -250.00 USD\n  Assets:Bank  100.00 EUR\n",
        )
        self.assertEqual([row[1] for row in self.query_recipe("anomalies")], ["Large"])

    def test_payroll_run_ties_printed_figures_and_books_liabilities(self):
        self.open_ledger("Assets:Checking", "Expenses:Payroll:Wages", "Expenses:Payroll:EmployerTaxes",
                         "Liabilities:Payroll:IncomeTax", "Liabilities:Payroll:SocialSecurity",
                         "Equity:OpeningBalances",
                         body='2026-01-01 * "Opening"\n  Assets:Checking 20000.00 USD\n  Equity:OpeningBalances\n')
        tie = self.recipe("payroll-tie", gross="8000.00", withholdings="(1100.00 + 496.00)", net="6404.00")
        self.assertEqual(tie["rows"], [["6404.00", "0.00"]])
        # A misread net stops the proposal with the gap shown.
        gap = self.recipe("payroll-tie", gross="8000.00", withholdings="(1100.00 + 496.00)", net="6400.00")
        self.assertEqual(gap["rows"], [["6404.00", "-4.00"]])
        self.batch([{
            "date": "2026-07-15", "flag": "*", "payee": "Gusto", "narration": "Payroll 2026-07-15",
            "meta": {"payroll": "2026-07-15"},
            "postings": [
                leg("Expenses:Payroll:Wages", "8000.00"),
                leg("Expenses:Payroll:EmployerTaxes", "496.00"),
                leg("Liabilities:Payroll:IncomeTax", "-1100.00"),
                leg("Liabilities:Payroll:SocialSecurity", "-992.00"),
                leg("Assets:Checking", "-6404.00"),
            ],
        }])
        self.recipe("batch")
        self.recipe("check")
        self.assertIn('payroll: "2026-07-15"', self.target.read_text())

    def test_payroll_tie_answers_before_the_ledger_has_any_posting(self):
        # A business's first payroll run may come before any other entry.
        self.open_ledger("Assets:Checking", "Expenses:Payroll:Wages", include=False)
        tie = self.recipe("payroll-tie", gross="8000.00", withholdings="(1100.00 + 496.00)", net="6404.00")
        self.assertEqual(tie["rows"], [["6404.00", "0.00"]])

    def test_payroll_remittance_and_quarter_totals_tie_to_account_movements(self):
        self.open_ledger("Assets:Checking", "Expenses:Payroll:Wages", "Expenses:Payroll:EmployerTaxes",
                         "Liabilities:Payroll:IncomeTax", "Liabilities:Payroll:SocialSecurity",
                         "Equity:OpeningBalances",
                         body='2026-01-01 * "Opening"\n  Assets:Checking 50000.00 USD\n  Equity:OpeningBalances\n')

        def run(day):
            return {
                "date": day, "flag": "*", "payee": "Gusto", "narration": f"Payroll {day}",
                "meta": {"payroll": day},
                "postings": [
                    leg("Expenses:Payroll:Wages", "8000.00"),
                    leg("Expenses:Payroll:EmployerTaxes", "496.00"),
                    leg("Liabilities:Payroll:IncomeTax", "-1100.00"),
                    leg("Liabilities:Payroll:SocialSecurity", "-992.00"),
                    leg("Assets:Checking", "-6404.00")]}

        self.batch([
            run("2026-07-15"), run("2026-08-15"),
            # A remittance inside the quarter clears July's run only.
            {"date": "2026-08-10", "flag": "*", "payee": "Tax authority", "narration": "July deposit",
             "postings": [
                 leg("Liabilities:Payroll:IncomeTax", "1100.00"),
                 leg("Liabilities:Payroll:SocialSecurity", "992.00"),
                 leg("Assets:Checking", "-2092.00")]},
        ])
        self.recipe("batch")
        self.recipe("check")
        movement = {row[0]: row[1] for row in self.query_recipe("payroll-quarter")}
        self.assertEqual(movement, {
            "Expenses:Payroll:EmployerTaxes": "992.00", "Expenses:Payroll:Wages": "16000.00",
            "Liabilities:Payroll:IncomeTax": "-1100.00", "Liabilities:Payroll:SocialSecurity": "-992.00"})
        withheld = {row[0]: row[1] for row in self.query_recipe("payroll-withheld")}
        self.assertEqual(withheld, {"Liabilities:Payroll:IncomeTax": "-2200.00",
                                    "Liabilities:Payroll:SocialSecurity": "-1984.00"})
        # The add skill's read: what is still owed as of the quarter's end.
        owed = self.recipe("payroll-liabilities", as_of="2026-10-01")["rows"]
        self.assertEqual(owed, [["Liabilities:Payroll:IncomeTax", "-1100.00", "USD"],
                                ["Liabilities:Payroll:SocialSecurity", "-992.00", "USD"]])

    def test_processor_payout_ties_to_its_rows_and_empties_clearing(self):
        self.open_ledger("Assets:Checking", "Assets:Clearing:Stripe", "Income:Sales", "Expenses:Fees",
                         "Liabilities:SalesTax")
        # Two sales and a refund make one 157.28 payout.
        tie = self.recipe("payout-tie", rows_net="(96.80 + 77.38 + -16.90)", payout_total="157.28")
        self.assertEqual(tie["rows"], [["157.28", "0.00"]])
        short = self.recipe("payout-tie", rows_net="(96.80 + 77.38)", payout_total="157.28")
        self.assertEqual(short["rows"], [["174.18", "-16.90"]])

        def sale(day, ident, gross, fee, tax, net):
            postings = [
                leg("Assets:Clearing:Stripe", net),
                leg("Expenses:Fees", fee),
                leg("Income:Sales", f"-{gross}"),
            ]
            if tax:
                postings.append(leg("Liabilities:SalesTax", f"-{tax}"))
            return {"date": day, "flag": "*", "payee": "Stripe", "narration": f"Charge {ident}",
                    "meta": {"import-id": f"stripe:{ident}"}, "postings": postings}

        self.batch([
            sale("2026-10-01", "txn_a", "100.00", "3.20", "", "96.80"),
            # An 80.00 charge with 1.50 stated tax: 78.50 income, 1.50 tax, 2.62 fee, 77.38 net.
            sale("2026-10-02", "txn_b", "78.50", "2.62", "1.50", "77.38"),
            {"date": "2026-10-03", "flag": "*", "payee": "Stripe", "narration": "Refund txn_a part",
             "meta": {"import-id": "stripe:txn_r"},
             "postings": [
                 leg("Income:Sales", "16.90"),
                 leg("Assets:Clearing:Stripe", "-16.90")]},
            {"date": "2026-10-05", "flag": "*", "payee": "Stripe", "narration": "Payout po_1",
             "meta": {"import-id": "stripe:po_1"},
             "postings": [
                 leg("Assets:Clearing:Stripe", "-157.28"),
                 leg("Assets:Checking", "157.28")]},
            # A sale after the payout stays in transit.
            sale("2026-10-06", "txn_c", "50.00", "1.75", "", "48.25"),
        ])
        self.recipe("batch")
        self.recipe("check")
        self.values["clearing"] = "Assets:Clearing:Stripe"
        self.assertEqual(self.recipe("clearing-balance", as_of="2026-10-06")["rows"], [["0.00", "USD"]])
        self.assertEqual(self.recipe("clearing-balance", as_of="2026-10-07")["rows"], [["48.25", "USD"]])

    def test_bank_deposit_meets_the_payout_transfer_in_the_duplicate_window(self):
        self.open_ledger("Assets:Checking", "Assets:Clearing:Stripe", "Income:Sales")
        self.batch([
            {"date": "2026-10-01", "flag": "*", "payee": "Stripe", "narration": "Charge txn_a",
             "meta": {"import-id": "stripe:txn_a"},
             "postings": [
                 leg("Assets:Clearing:Stripe", "157.28"),
                 leg("Income:Sales", "-157.28")]},
            {"date": "2026-10-05", "flag": "*", "payee": "Stripe", "narration": "Payout po_1",
             "meta": {"import-id": "stripe:po_1"},
             "postings": [
                 leg("Assets:Clearing:Stripe", "-157.28"),
                 leg("Assets:Checking", "157.28")]},
        ])
        self.recipe("batch")
        # The bank export later shows "STRIPE TRANSFER" +157.28 on 10-07: the
        # import's ±3-day read on checking finds the payout's counter posting.
        rows = self.recipe("duplicate-window", window_start="2026-10-04", window_end="2026-10-10")["rows"]
        self.assertEqual([(r[0], r[4]) for r in rows], [("2026-10-05", "stripe:po_1")])
        # Skipping that deposit leaves revenue booked once and clearing settled.
        self.values["clearing"] = "Assets:Clearing:Stripe"
        self.assertEqual(self.recipe("clearing-balance", as_of="2026-10-08")["rows"], [["0.00", "USD"]])
        balances = {row[0]: row[2] for row in self.query_recipe("account-balances")}
        self.assertEqual(balances["Assets:Checking"], "157.28")

    def test_processor_charge_settling_an_invoice_credits_the_receivable_at_gross(self):
        self.open_ledger("Assets:Checking", "Assets:AccountsReceivable", "Assets:Clearing:Stripe", "Income:Services",
                         "Expenses:Fees")
        self.values.update(receivable="Assets:AccountsReceivable", clearing="Assets:Clearing:Stripe")
        self.batch([
            {"date": "2026-09-20", "flag": "*", "payee": "Acme", "narration": "Invoice INV-031",
             "links": ["inv-031"], "meta": {"invoice": "INV-031", "client": "acme"},
             "postings": [
                 leg("Assets:AccountsReceivable", "1000.00"),
                 leg("Income:Services", "-1000.00")]},
            {"date": "2026-10-01", "flag": "*", "payee": "Stripe", "narration": "Charge txn_a",
             "links": ["inv-031"], "meta": {"import-id": "stripe:txn_a", "invoice": "INV-031"},
             "postings": [
                 leg("Assets:AccountsReceivable", "-1000.00"),
                 leg("Expenses:Fees", "29.30"),
                 leg("Assets:Clearing:Stripe", "970.70")]},
        ])
        self.recipe("batch")
        self.recipe("check")
        self.assertEqual(self.recipe("invoice-open")["rows"], [])
        self.assertEqual(self.recipe("clearing-balance", as_of="2026-10-02")["rows"], [["970.70", "USD"]])
        # The sale was revenue when invoiced; settling it adds none.
        self.assertEqual(self.recipe("document-balance", account="Income:Services")["rows"], [["-1000.00", "USD"]])

    def test_payout_reimport_finds_every_booked_row_by_its_processor_id(self):
        self.open_ledger("Assets:Checking", "Assets:Clearing:Stripe", "Income:Sales")
        exported = ["stripe:txn_a", "stripe:txn_r", "stripe:po_1"]
        self.batch([
            {"date": "2026-10-01", "flag": "*", "payee": "Stripe", "narration": "Charge txn_a",
             "meta": {"import-id": "stripe:txn_a"},
             "postings": [
                 leg("Assets:Clearing:Stripe", "100.00"),
                 leg("Income:Sales", "-100.00")]},
            {"date": "2026-10-03", "flag": "*", "payee": "Stripe", "narration": "Refund txn_r",
             "meta": {"import-id": "stripe:txn_r"},
             "postings": [
                 leg("Income:Sales", "16.90"),
                 leg("Assets:Clearing:Stripe", "-16.90")]},
            {"date": "2026-10-05", "flag": "*", "payee": "Stripe", "narration": "Payout po_1",
             "meta": {"import-id": "stripe:po_1"},
             "postings": [
                 leg("Assets:Clearing:Stripe", "-83.10"),
                 leg("Assets:Checking", "83.10")]},
        ])
        self.recipe("batch")
        # Layer 1 drops every row of the same export, so the batch path stages nothing.
        rows = self.recipe("duplicate-window", account="Assets:Clearing:Stripe",
                           window_start="2026-09-28", window_end="2026-10-08")["rows"]
        self.assertEqual([r[4] for r in rows], exported)

    def test_profit_by_client_counts_split_parts_once_and_ties_to_the_period(self):
        self.open_ledger("Assets:Checking", "Income:Services", "Expenses:Software", include=False, body=(
            '2026-06-02 * "Acme" "Invoice"\n  client: "acme"\n'
            "  Assets:Checking 1000.00 USD\n  Income:Services -1000.00 USD\n"
            '2026-06-03 * "Globex" "Invoice"\n  client: "globex"\n'
            "  Assets:Checking 400.00 USD\n  Income:Services -400.00 USD\n"
            # One charge split across a client and the business's own overhead.
            '2026-06-05 * "Figma" "Seats"\n  Expenses:Software 30.00 USD\n    client: "acme"\n'
            "  Expenses:Software 20.00 USD\n  Assets:Checking -50.00 USD\n"
            # Outside the period, so neither read counts it.
            '2026-07-01 * "Acme" "Invoice"\n  client: "acme"\n'
            "  Assets:Checking 9.00 USD\n  Income:Services -9.00 USD\n"
        ))

        def amount(total):
            (position,) = total
            return Decimal(position["units"]["number"])

        rows = {(row[0], row[1]): amount(row[2]) for row in self.query_recipe("dimension-pnl")}
        self.assertEqual(rows, {
            ("acme", "Expenses"): Decimal("30.00"), ("acme", "Income"): Decimal("-1000.00"),
            ("globex", "Income"): Decimal("-400.00"), (None, "Expenses"): Decimal("20.00"),
        })
        totals = {row[0]: amount(row[1]) for row in self.query_recipe("dimension-pnl-tie-out")}
        for side, total in totals.items():
            self.assertEqual(sum(v for (_, s), v in rows.items() if s == side), total)
        self.assertEqual(totals, {"Expenses": Decimal("50.00"), "Income": Decimal("-1400.00")})

    def test_period_end_balances_ignore_entries_after_the_period(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Assets:Savings USD\n"
            "2026-01-01 open Expenses:Food USD\n"
            "2026-01-01 open Equity:OpeningBalances USD\n"
            '2026-01-01 * "Opening"\n  Assets:Checking 3000.00 USD\n  Equity:OpeningBalances\n'
            '2026-02-10 * "Grocer"\n  Expenses:Food 185.75 USD\n  Assets:Checking\n'
            '2026-03-05 * "Transfer to savings"\n  Assets:Savings 500.00 USD\n  Assets:Checking\n'
        )

        # Closing February: the bound is the first day after the period.
        rows = self.query_recipe("period-end-balances", **{"<period-end+1>": "2026-03-01", "<start>": "2026-02-01"})

        self.assertEqual(rows, [["Assets:Checking", "USD", "2814.25", "2026-02-10"]])

    def commodity_ledger(self):
        """Books whose accounts hold several commodities, or lots a total at cost hides."""
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            + "".join(f"2026-01-01 open {account}\n" for account in (
                "Assets:Brokerage", "Assets:Emptied", "Assets:Sold", "Assets:Wallet", "Assets:Wise",
                "Expenses:Food", "Equity:Opening"))
            + '2026-01-01 * "Opening"\n  Assets:Wise 1000.00 USD\n  Assets:Wise 1000.00 EUR\n'
            "  Assets:Emptied 5.00 USD\n  Assets:Sold 5 BND {80.00 USD}\n  Equity:Opening\n"
            '2026-02-01 * "Emptied before the period"\n  Assets:Emptied -5.00 USD\n  Equity:Opening\n'
            '2026-05-01 * "Airdrop"\n  Assets:Wallet 100 XYZ {0 USD}\n'
            '2026-05-10 * "Buy; its deposit was never recorded"\n'
            "  Assets:Brokerage 10 VTI {250.00 USD}\n  Assets:Brokerage -2500.00 USD\n"
            '2026-06-10 * "Cafe"\n  Assets:Wise -4.00 EUR\n  Expenses:Food 4.00 EUR\n'
            '2026-06-12 * "Sold out"\n  Assets:Sold -5 BND {80.00 USD}\n  Equity:Opening 400.00 USD\n'
            "2026-06-30 balance Assets:Wise 996.00 EUR\n"
            "2026-07-01 balance Assets:Wise 1000.00 USD\n"
        )

    JUNE = {"<start>": "2026-06-01", "<period-end+1>": "2026-07-01", "<period-end>": "2026-06-30"}

    def test_close_checks_each_commodity_an_account_holds(self):
        self.commodity_ledger()

        held = [tuple(row[:3]) for row in self.query_recipe("period-end-balances", **self.JUNE)]

        # Lots and the cash that paid for them do not cancel, a zero-cost lot is
        # held, and a fund sold out in the period is still checked, against 0.
        self.assertEqual(held, [
            ("Assets:Brokerage", "USD", "-2500.00"),
            ("Assets:Brokerage", "VTI", "10"),
            ("Assets:Sold", "BND", "0"),
            ("Assets:Wallet", "XYZ", "100"),
            ("Assets:Wise", "EUR", "996.00"),
            ("Assets:Wise", "USD", "1000.00"),
        ])
        # The USD assertion pins USD alone; EUR's is dated the period's last day.
        asserted = self.query_recipe("period-end-assertions", **{"<period-end+1>": "2026-07-01"})
        self.assertEqual(asserted, [["Assets:Wise", "USD", "2026-07-01"]])

    CLOSE_FIXTURES = SUITE / "beancount-close" / "evals" / "files"

    def close_fixture(self, number: int):
        fixture = self.CLOSE_FIXTURES / f"eval{number}_ledger.beancount"
        self.ledger.write_text(fixture.read_text(encoding="utf-8"))

    def test_close_tells_business_accounts_from_household_ones(self):
        business = ("Assets:AccountsReceivable", "Assets:Accounts-Receivable-A-R", "Assets:Current:Receivables",
                    "Liabilities:AccountsPayable", "Liabilities:Payable", "Liabilities:SalesTax:Ohio",
                    "Liabilities:VAT", "Liabilities:Payroll:IncomeTax", "Equity:OwnerContributions",
                    "Equity:Owner:Draws", "Equity:Drawings", "Equity:Capital:Partner-A")
        # Near misses a household or a group of friends uses, then every account the
        # household close fixtures open.
        household = {
            "Assets:MemberReceivables", "Liabilities:MemberPayables", "Liabilities:IncomeTax", "Liabilities:Mortgage",
            "Expenses:Payroll:Wages", "Expenses:SalesTax", "Equity:OpeningBalances", "Equity:RetainedEarnings",
        }
        for fixture in self.CLOSE_FIXTURES.glob("eval*_ledger.beancount"):
            if fixture.name.split("_")[0] not in ("eval16", "eval17", "eval18"):
                household.update(re.findall(r"^\S+ open (\S+)", fixture.read_text(encoding="utf-8"), re.M))
        self.assertIn("Liabilities:CreditCard:Amex", household)
        accounts = (*business, *sorted(household))
        self.open_ledger("Income:Other", *accounts, include=False, body="".join(
            f'2026-06-05 * "Entry"\n  {account}  10.00 USD\n  Income:Other\n' for account in accounts))
        self.assertEqual([row[0] for row in self.query_recipe("business-balances", **self.JUNE)], sorted(business))

    def test_close_business_figures_agree_with_the_period_end_balances(self):
        self.close_fixture(16)
        rows = {row[0]: row[2:] for row in self.query_recipe("business-balances", **self.JUNE)}
        # Opening, debits, credits, closing. July's payment and draw are in none of them.
        self.assertEqual(rows, {
            "Assets:AccountsReceivable": ["3240.00", "540.00", "-1400.00", "2380.00"],
            "Equity:OwnerContributions": ["-10000.00", "0.00", "-5000.00", "-15000.00"],
            "Equity:OwnerDrawings": ["1000.00", "1500.00", "0.00", "2500.00"],
            "Liabilities:AccountsPayable": ["0.00", "200.00", "-450.00", "-250.00"],
            "Liabilities:Payroll:IncomeTax": ["-440.00", "440.00", "-440.00", "-440.00"],
            "Liabilities:Payroll:SocialSecurity": ["-496.00", "496.00", "-496.00", "-496.00"],
            "Liabilities:SalesTax": ["-400.00", "160.00", "-40.00", "-280.00"],
        })
        # The same balances the close enumerates for every account.
        held = {row[0]: row[2] for row in self.query_recipe("period-end-balances", **self.JUNE)}
        for account, row in rows.items():
            if not account.startswith("Equity:"):
                self.assertEqual(held[account], row[-1], account)
        owners = "'Equity:OwnerContributions', 'Equity:OwnerDrawings'"
        entries = self.query_recipe("owner-entries", **self.JUNE, **{"<accounts>": owners})
        self.assertEqual([(row[0], row[1], row[4]) for row in entries], [
            ("2026-06-05", "Equity:OwnerContributions", "-5000.00"), ("2026-06-28", "Equity:OwnerDrawings", "1500.00")])

    def close_aging(self, key: str, account: str, **period: str):
        """The close's aging rows for one account, without the account column."""
        rows = self.query_recipe("close-aging", **(period or self.JUNE), **{"<key>": key, "<accounts>": f"'{account}'"})
        return [row[1:] for row in rows]

    def test_close_aging_is_as_of_the_period_end(self):
        self.close_fixture(16)
        # INV-031 was paid in July and INV-020 in May: only the first was open on June 30.
        self.assertEqual(self.close_aging("invoice", "Assets:AccountsReceivable"), [
            ["INV-031", "acme", "2026-05-12", "2026-06-11", 49, 19, "1840.00", "USD"],
            ["INV-032", "globex", "2026-06-20", "2026-07-20", 10, -20, "540.00", "USD"]])
        # A bill has no client, so its supplier comes from the payee.
        self.assertEqual(self.close_aging("bill", "Liabilities:AccountsPayable"), [
            ["bolt-printing:7781", "Bolt Printing", "2026-06-02", "2026-07-02", 28, -2, "-250.00", "USD"]])

        # An account under the ledger's own name, two currencies, no stated terms, and money no invoice explains.
        self.close_fixture(17)
        rows = self.close_aging("invoice", "Assets:Debtors")
        self.assertEqual([(row[0], *row[4:]) for row in rows], [
            ("1001", 57, 27, "1210.00", "EUR"), ("1002", 41, None, "800.00", "USD"), (None, 22, None, "300.00", "EUR")])
        held = {row[1]: row[2] for row in self.query_recipe("period-end-balances", **self.JUNE) if row[0] == "Assets:Debtors"}
        self.assertEqual({c: str(sum(Decimal(row[-2]) for row in rows if row[-1] == c)) for c in held}, held)

    def test_account_balances_show_every_commodity_an_account_holds(self):
        self.commodity_ledger()

        balances = {(row[0], row[1]): row[2] for row in self.query_recipe("account-balances")}

        self.assertEqual(balances[("Assets:Brokerage", "VTI")], "10")
        self.assertEqual(balances[("Assets:Brokerage", "USD")], "-2500.00")
        self.assertEqual(balances[("Assets:Wallet", "XYZ")], "100")
        self.assertEqual(balances[("Assets:Wise", "EUR")], "996.00")

    def test_accrual_calculation_handles_booked_reversed_and_negative(self):
        # The ADR020 worked case: 1200 over 12 months, monthly, cumulative;
        # three months elapsed -> target 300. Draft = target - net booked.
        def ledger_with(postings):
            self.ledger.write_text(
                'option "operating_currency" "USD"\n'
                "2025-01-01 open Liabilities:AccruedRent USD\n"
                "2025-01-01 open Expenses:Rent USD\n"
                "2025-01-01 open Assets:Checking USD\n"
                + postings
            )

        def booked():
            rows = self.query_recipe(
                "accrual-booked", **{
                    "<expense-account>": "Expenses:Rent",
                    "<accrual-account-re>": "^Liabilities:AccruedRent$",
                    "<scope-start>": "2025-01-01", "<as-of>": "2025-04-01",
                }
            )
            return Decimal(rows[0][0][0]["units"]["number"]) if rows and rows[0][0] else Decimal("0")

        target = Decimal("1200") * 3 / 12
        # $200 still booked -> draft 100.
        ledger_with('2025-02-01 * "Accrual" \n  Expenses:Rent 200 USD\n  Liabilities:AccruedRent -200 USD\n')
        self.assertEqual(booked(), Decimal("200"))
        self.assertEqual(target - booked(), Decimal("100"))
        # $200 reversed -> booked nets to zero -> draft 300, not 100.
        ledger_with(
            '2025-02-01 * "Accrual" \n  Expenses:Rent 200 USD\n  Liabilities:AccruedRent -200 USD\n'
            '2025-03-01 * "Reversal" \n  Liabilities:AccruedRent 200 USD\n  Expenses:Rent -200 USD\n'
        )
        self.assertEqual(booked(), Decimal("0"))
        self.assertEqual(target - booked(), Decimal("300"))
        # Over-booked 400 -> draft -100 (direction reverses).
        ledger_with('2025-02-01 * "Accrual" \n  Expenses:Rent 400 USD\n  Liabilities:AccruedRent -400 USD\n')
        self.assertEqual(target - booked(), Decimal("-100"))

    def test_accrual_recognition_excludes_prepaid_funding_and_liability_settlement(self):
        fixture = SUITE / "beancount-accruals" / "evals" / "files" / "eval3_ledger.beancount"
        self.ledger.write_text(fixture.read_text(encoding="utf-8"))
        scope = {
            "<expense-account>": "Expenses:Insurance",
            "<accrual-account-re>": "^Assets:PrepaidInsurance$",
            "<scope-start>": "2025-01-01", "<as-of>": "2025-03-01",
        }
        rows = self.query_recipe("accrual-booked", **scope)
        self.assertEqual(Decimal(rows[0][0][0]["units"]["number"]), Decimal("100"))
        postings = self.query_recipe("accrual-postings", **scope)
        self.assertEqual([(row[0], row[3]["number"]) for row in postings], [("2025-01-31", "100.00")])

        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2025-01-01 open Assets:Checking USD\n"
            "2025-01-01 open Expenses:Rent USD\n"
            "2025-01-01 open Liabilities:AccruedRent USD\n"
            '2025-01-31 * "Rent recognized"\n  Expenses:Rent 200 USD\n  Liabilities:AccruedRent -200 USD\n'
            '2025-02-05 * "Accrual settled"\n  Liabilities:AccruedRent 200 USD\n  Assets:Checking -200 USD\n'
        )
        scope.update({"<expense-account>": "Expenses:Rent", "<accrual-account-re>": "^Liabilities:AccruedRent$"})
        rows = self.query_recipe("accrual-booked", **scope)
        self.assertEqual(Decimal(rows[0][0][0]["units"]["number"]), Decimal("200"))
        self.assertEqual(len(self.query_recipe("accrual-postings", **scope)), 1)

    def test_accrual_lists_expense_booked_through_other_accounts(self):
        fixture = SUITE / "beancount-accruals" / "evals" / "files" / "eval7_ledger.beancount"
        books = fixture.read_text(encoding="utf-8")
        scope = {
            "<expense-account>": "Expenses:Rent", "<accrual-account-re>": "^Liabilities:AccruedRent$",
            "<scope-start>": "2025-01-01", "<as-of>": "2025-03-01",
        }
        payable = "Liabilities:AccountsPayable"

        def elsewhere(extra=""):
            self.ledger.write_text(books + extra)
            return [
                (day, sorted(others), Decimal(amount["number"]), amount["currency"],
                 Decimal(weight["number"]), weight["currency"])
                for day, _, _, others, amount, weight in self.query_recipe("accrual-elsewhere", **scope)
            ]

        # The invoice alone: January's accrual is already in accrual-booked.
        invoice = ("2025-02-10", [payable], Decimal("100"), "USD", Decimal("100"), "USD")
        self.assertEqual(elsewhere(), [invoice])
        rows = self.query_recipe("accrual-booked", **scope)
        accrued = Decimal(rows[0][0][0]["units"]["number"])
        target = Decimal("1200") * 2 / 12
        self.assertEqual(target - (accrued + invoice[2]), 0)  # it belongs to the schedule
        self.assertEqual(target - accrued, Decimal("100"))  # it is unrelated

        # A payment from the bank, a credit note, a split invoice, and foreign
        # entries each show their own signed part, in their own currency.
        self.assertEqual(elsewhere(
            "2024-12-31 open Assets:Checking\n2024-12-31 open Expenses:Utilities\n"
            '2025-02-11 * "Landlord"\n  Expenses:Rent 10 USD\n  Assets:Checking\n'
            '2025-02-12 * "Landlord" "Credit note"\n  Liabilities:AccountsPayable 25 USD\n  Expenses:Rent\n'
            '2025-02-13 * "Landlord" "Split"\n  Expenses:Rent 70 USD\n  Expenses:Utilities 30 USD\n'
            "  Liabilities:AccountsPayable\n"
            '2025-02-14 * "Vermieter"\n  Expenses:Rent 90 EUR\n  Liabilities:AccountsPayable\n'
            '2025-02-15 * "Vermieter"\n  Expenses:Rent 90 EUR @ 1.10 USD\n  Liabilities:AccountsPayable\n'
            # On the cutoff, so it is the next period's.
            '2025-03-01 * "Landlord"\n  Expenses:Rent 100 USD\n  Liabilities:AccountsPayable\n'
        ), [
            invoice,
            ("2025-02-11", ["Assets:Checking"], Decimal("10"), "USD", Decimal("10"), "USD"),
            ("2025-02-12", [payable], Decimal("-25"), "USD", Decimal("-25"), "USD"),
            ("2025-02-13", ["Expenses:Utilities", payable], Decimal("70"), "USD", Decimal("70"), "USD"),
            ("2025-02-14", [payable], Decimal("90"), "EUR", Decimal("90"), "EUR"),
            ("2025-02-15", [payable], Decimal("90"), "EUR", Decimal("99"), "USD"),
        ])

    def test_variance_recipes_list_contributing_postings(self):
        fixture = SUITE / "beancount-ask" / "evals" / "files" / "eval1_ledger.beancount"
        self.ledger.write_text(fixture.read_text(encoding="utf-8"))
        account = {"<account-re>": "^Expenses:Home:Electronics"}

        def total(start, end):
            rows = self.query_recipe("variance-total", **account, **{"<start>": start, "<end>": end})
            return rows[0][0] if rows else None

        # Electronics: nothing in April (zero comparator), 500.00 in May.
        self.assertIsNone(total("2026-04-01", "2026-05-01"))
        drivers = self.query_recipe(
            "variance-drivers", **account, **{"<start>": "2026-05-01", "<end>": "2026-06-01"}
        )
        self.assertEqual(
            [(row[0], row[1], row[3]["number"]) for row in drivers],
            [("2026-05-28", "BEST BUY", "500.00")],
        )

    def test_variance_negative_comparator_keeps_refund_signs_and_period_bounds(self):
        fixture = SUITE / "beancount-ask" / "evals" / "files" / "eval17_ledger.beancount"
        self.ledger.write_text(
            fixture.read_text(encoding="utf-8")
            + '\n2026-04-30 * "Outside comparator"\n  Expenses:Supplies 999 USD\n  Assets:Checking -999 USD\n'
            + '\n2026-07-01 * "Outside current"\n  Expenses:Supplies 888 USD\n  Assets:Checking -888 USD\n'
        )
        before = self.ledger.read_bytes()
        account = {"<account-re>": "^Expenses:Supplies$"}
        for start, end, date, amount, narration in (
            ("2026-05-01", "2026-06-01", "2026-05-15", "-100.00", "Refund on returned supplies"),
            ("2026-06-01", "2026-07-01", "2026-06-15", "200.00", "New supplies purchase"),
        ):
            with self.subTest(start=start):
                bounds = {"<start>": start, "<end>": end}
                rows = self.query_recipe("variance-total", **account, **bounds)
                self.assertEqual(rows[0][0][0]["units"], {"number": amount, "currency": "USD"})
                drivers = self.query_recipe("variance-drivers", **account, **bounds)
                self.assertEqual(
                    [(row[0], row[2], row[3]["number"]) for row in drivers],
                    [(date, narration, amount)],
                )
        self.assertEqual(self.ledger.read_bytes(), before)

    def test_printed_drivers_add_up_to_their_total_and_top_payees_count_charges(self):
        cookbook = load("verify_bql_cookbook", "verify-bql-cookbook.py")
        page = cookbook.DEFAULT_COOKBOOK.read_text(encoding="utf-8")
        printed = {recipe.name: recipe.query for recipe in cookbook.parse_recipes(page)}
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Assets:Euro EUR\n"
            "2026-01-01 open Expenses:Travel\n"
            "2026-01-01 open Expenses:Subscriptions\n"
            "2026-01-01 open Expenses:SalesTax\n"
            + "".join(
                f'2026-{month}-05 * "Netflix"\n  Expenses:Subscriptions 15.49 USD\n'
                "  Expenses:SalesTax 1.36 USD\n  Assets:Checking -16.85 USD\n"
                for month in ("03", "04")
            )
            + '2026-03-14 * "Hotel Adler" "One night"\n  Expenses:Travel 100.00 EUR @ 1.10 USD\n  Assets:Checking -110.00 USD\n'
            '2026-04-10 * "Amtrak" "Return ticket"\n  Expenses:Travel 215.00 USD\n  Assets:Checking -215.00 USD\n'
            '2026-04-17 * "Hotel Adler" "Two nights"\n  Expenses:Travel 200.00 EUR @ 1.20 USD\n  Assets:Checking -240.00 USD\n'
            '2026-05-02 * "Amtrak" "Refund"\n  Expenses:Travel -15.00 USD\n  Assets:Checking 15.00 USD\n'
            '2026-05-03 * "Hotel Adler" "Bar, euro account"\n  Expenses:Travel 30.00 EUR\n  Assets:Euro -30.00 EUR\n'
        )

        def ask_page(name, start, end):
            return self.query_recipe(name, **{"<account-re>": "^Expenses:Travel", "<start>": start, "<end>": end})

        def cookbook_page(name, start, end):  # which prints its own account and dates
            query = printed[name].replace("^Expenses:Supplies", "^Expenses:Travel")
            return self.run_query(re.sub(r"date >= \S+ AND date < \S+", f"date >= {start} AND date < {end}", query))["rows"]

        # What each trip cost in the currency paid: the 200 EUR hotel took 240 USD off
        # the card, a refund is negative, and the euro account's charge stays in EUR.
        for start, end, expected in (
            ("2026-03-01", "2026-04-01", [("Hotel Adler", "110.00", "USD")]),
            ("2026-04-01", "2026-05-01", [("Amtrak", "215.00", "USD"), ("Hotel Adler", "240.00", "USD")]),
            ("2026-05-01", "2026-06-01", [("Amtrak", "-15.00", "USD"), ("Hotel Adler", "30.00", "EUR")]),
        ):
            for rows_of in (ask_page, cookbook_page):
                with self.subTest(start=start, page=rows_of.__name__):
                    drivers = [(payee, Decimal(amount["number"]), amount["currency"])
                               for _, payee, _, amount in rows_of("variance-drivers", start, end)]
                    self.assertEqual(drivers, [(payee, Decimal(number), code) for payee, number, code in expected])
                    ((total,),) = rows_of("variance-total", start, end)
                    added = Counter()
                    for _, number, code in drivers:
                        added[code] += number
                    self.assertEqual({lot["units"]["currency"]: Decimal(lot["units"]["number"]) for lot in total}, added)

        payees = self.run_query(printed["top-payees"])["rows"]
        # Netflix's tax line is no charge of its own; Amtrak's refund counts as one.
        self.assertEqual([tuple(row[:2]) for row in payees],
                         [("Hotel Adler", 1), ("Hotel Adler", 2), ("Amtrak", 2), ("Netflix", 2)])
        self.assertEqual([(Decimal(total), code) for _, _, total, code in payees],
                         [(Decimal(total), code) for total, code in
                          (("30", "EUR"), ("350", "USD"), ("200", "USD"), ("33.70", "USD"))])

    def test_every_ask_recipe_answers_the_same_for_a_split_and_partly_foreign_charge(self):
        # The cookbook's verifier asks its recipes the same (`split_charges`). A new recipe
        # that counts postings, or leaves a priced charge in its own currency, fails here.
        cookbook = load("verify_bql_cookbook", "verify-bql-cookbook.py")
        page = (SUITE / "beancount-ask/references/bql-recipes.md").read_text(encoding="utf-8")
        books = FIXTURE.read_text(encoding="utf-8")
        slots = {"<account-re>": "^Expenses:", "<start>": "2026-06-01", "<end>": "2026-07-01"}
        for name in RECIPE_MARK.findall(page):
            if name.startswith(("holdings-", "payroll-")):
                continue  # these books hold no lots and no payroll
            with self.subTest(recipe=name):
                query = " ".join(self.block(name, "sql").split())
                for slot, value in slots.items():
                    query = query.replace(slot, value)
                self.ledger.write_text(books)
                before = cookbook.figures(query, self.run_query(query))
                self.assertTrue(before, "no rows, so nothing was compared")
                self.ledger.write_text(cookbook.split_charges(books))
                self.assertEqual(cookbook.figures(query, self.run_query(query)), before)

    def test_variance_bridge_fixture_exposes_invoice_inputs_and_matching_totals(self):
        fixture = SUITE / "beancount-ask" / "evals" / "files" / "eval18_ledger.beancount"
        self.ledger.write_text(fixture.read_text(encoding="utf-8"))
        before = self.ledger.read_bytes()
        query = (
            "SELECT date, entry_meta('quantity'), entry_meta('unit-price'), number "
            "WHERE account = 'Expenses:Supplies' ORDER BY date"
        )
        result = subprocess.run(
            [*self.bea, "--file", str(self.ledger), "--json", "--no-input", "query", query],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)["data"]["rows"]
        self.assertEqual(
            [(row[0], *(Decimal(str(value)) for value in row[1:])) for row in rows],
            [("2026-05-15", Decimal("10"), Decimal("20.00"), Decimal("200.00")),
             ("2026-06-15", Decimal("12"), Decimal("25.00"), Decimal("300.00"))],
        )
        for start, end, amount in (
            ("2026-05-01", "2026-06-01", "200.00"),
            ("2026-06-01", "2026-07-01", "300.00"),
        ):
            totals = self.query_recipe(
                "variance-total", **{"<account-re>": "^Expenses:Supplies$", "<start>": start, "<end>": end}
            )
            self.assertEqual(totals[0][0][0]["units"], {"number": amount, "currency": "USD"})
        self.assertEqual(self.ledger.read_bytes(), before)

    def test_rollforward_ties_out_per_account_and_currency(self):
        fixture = SUITE / "beancount-roll-forward" / "evals" / "files" / "eval1_ledger.beancount"
        self.ledger.write_text(fixture.read_text(encoding="utf-8"))
        period = {"<start>": "2026-01-01", "<end>": "2026-02-01"}

        def balance(recipe, account):
            rows = self.query_recipe(recipe, **{"<account>": account}, **period)
            return [(lot["units"]["number"], lot["units"]["currency"]) for lot in rows[0][0]]

        def movements(account):
            rows = self.query_recipe("rollforward-movements", **{"<account>": account}, **period)
            return [(row[0], row[3]["number"]) for row in rows]

        # Prepaid: 1200 + 600 - 150 = 1650 by both routes.
        self.assertEqual(balance("rollforward-opening", "Assets:PrepaidInsurance"), [("1200.00", "USD")])
        self.assertEqual(
            movements("Assets:PrepaidInsurance"),
            [("2026-01-05", "600.00"), ("2026-01-10", "-150.00")],
        )
        self.assertEqual(balance("rollforward-closing", "Assets:PrepaidInsurance"), [("1650.00", "USD")])
        # Loan keeps its sign: -5000 + 400 = -4600 owed.
        self.assertEqual(balance("rollforward-closing", "Liabilities:Loan"), [("-4600.00", "USD")])
        # Brokerage cash: 2000 - 1000 + 25 = 1025; market route prices ACME at 110.
        self.assertEqual(balance("rollforward-closing", "Assets:BrokerCash"), [("1025.00", "USD")])
        self.assertEqual(balance("rollforward-value", "Assets:Brokerage"), [("1100.00", "USD")])
        # A movement omitted from the report leaves a residual that is
        # detected, never plugged: closing 1025 - (2000 - 1000) = 25.
        rows = self.query_recipe(
            "rollforward-movements", **{"<account>": "Assets:BrokerCash"},
            **{"<start>": "2026-01-01", "<end>": "2026-01-21"},
        )
        reported = sum(Decimal(row[3]["number"]) for row in rows)
        residual = Decimal("1025.00") - (Decimal("2000.00") + reported)
        self.assertEqual(residual, Decimal("25.00"))

    def test_account_balances_read_each_balance_sheet_account_at_book_value(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Assets:Brokerage\n"
            "2026-01-01 open Liabilities:Card USD\n"
            "2026-01-01 open Expenses:Food USD\n"
            "2026-01-01 open Equity:OpeningBalances USD\n"
            '2026-01-01 * "Opening"\n  Assets:Checking 3000.00 USD\n  Equity:OpeningBalances\n'
            '2026-02-10 * "Grocer"\n  Expenses:Food 185.75 USD\n  Liabilities:Card\n'
            '2026-03-05 * "Broker" "buy"\n  Assets:Brokerage 10 AAPL {150 USD}\n  Assets:Checking -1500 USD\n'
        )

        rows = self.query_recipe("account-balances")

        # The AAPL lot shows its units beside its cost; income, expense and equity accounts stay out.
        balances = [
            (account, currency, units, [(lot["units"]["number"], lot["units"]["currency"]) for lot in book_value])
            for account, currency, units, book_value in rows
        ]
        self.assertEqual(balances, [
            ("Assets:Brokerage", "AAPL", "10", [("1500", "USD")]),
            ("Assets:Checking", "USD", "1500.00", [("1500.00", "USD")]),
            ("Liabilities:Card", "USD", "-185.75", [("-185.75", "USD")]),
        ])

    def test_flag_sweep_counts_each_flagged_transaction_once(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Expenses:Food USD\n"
            '2026-06-21 ! "WHOLE FOODS" "groceries"\n  Expenses:Food 30 USD\n  Assets:Checking\n'
            '2026-06-21 ! "WHOLE FOODS" "groceries"\n  Expenses:Food 12 USD\n  Assets:Checking\n'
            '2026-06-22 ! "Split" "three legs"\n  Expenses:Food 5 USD\n  Expenses:Food 5 USD\n  Assets:Checking\n'
            '2026-06-23 * "Cleared"\n  Expenses:Food 1 USD\n  Assets:Checking\n'
        )

        # Two same-day charges at one merchant are two carried flags, and a
        # transaction with several postings is still one (w5/356).
        rows = self.query_recipe("flag-sweep", **{"<period-end+1>": "2026-07-01"})

        payees = [payee for row in rows for payee in row if payee in {"WHOLE FOODS", "Split", "Cleared"}]
        self.assertEqual(payees, ["WHOLE FOODS", "WHOLE FOODS", "Split"])

    def test_close_reports_run_at_book_value_beside_an_unpriced_foreign_charge(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Liabilities:Card USD\n"
            "2026-01-01 open Assets:Brokerage\n"
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Expenses:Travel\n"
            "2026-01-01 open Expenses:Food USD\n"
            '2026-06-10 * "Hotel Paris"\n  Liabilities:Card -330.00 USD\n  Expenses:Travel 300.00 EUR @ 1.10 USD\n'
            '2026-06-12 * "Lunch"\n  Liabilities:Card -20.00 USD\n  Expenses:Food 20.00 USD\n'
            '2026-06-15 * "BROKER" "buy"\n  Assets:Brokerage 10 AAPL {150 USD}\n  Assets:Checking -1500 USD\n'
        )
        self.values["month"] = "2026-06"

        # Market valuation stops on the missing EUR and AAPL prices; the
        # close's own recipes, at book value, complete (w5/551).
        income = self.recipe("close-income-statement")
        self.assertEqual(income["valuation"], "complete")
        self.assertEqual(income["expenses"]["balance_children"], {"USD": "20.00", "EUR": "300.00"})
        sheet = self.recipe("close-balance-sheet")
        self.assertEqual(sheet["valuation"], "complete")
        self.assertEqual(sheet["missing_prices"], [])
        # Spending in the currency paid is the `weight` recipe's answer.
        top = {account: Decimal(total[0]["units"]["number"]) for account, total in self.query_recipe("top-expenses")}
        self.assertEqual(top, {"Expenses:Travel": Decimal("330"), "Expenses:Food": Decimal("20")})

    def test_merchant_recipes_count_transactions_not_postings(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Liabilities:Card USD\n"
            "2026-01-01 open Expenses:Entertainment:Streaming USD\n"
            "2026-01-01 open Expenses:Taxes:Sales USD\n"
            "2026-01-01 open Expenses:Food USD\n"
            + "".join(
                f'2026-{month}-15 * "NETFLIX" "plan"\n  Liabilities:Card -16.89 USD\n'
                "  Expenses:Entertainment:Streaming 15.49 USD\n  Expenses:Taxes:Sales 1.40 USD\n"
                for month in ("04", "05", "06")
            )
            + '2026-05-28 * "BEST BUY" "Monitor + cable"\n  Liabilities:Card -260.00 USD\n'
            "  Expenses:Entertainment:Streaming 150.00 USD\n  Expenses:Food 110.00 USD\n"
        )

        def usd(inventory):
            self.assertEqual({lot["units"]["currency"] for lot in inventory}, {"USD"}, inventory)
            return sum(Decimal(lot["units"]["number"]) for lot in inventory)

        # A charge with a tax line is one charge, and a split purchase one
        # transaction over the threshold (w5/552).
        counts = {merchant: n for merchant, n, _ in self.query_recipe("recurring-candidates")}
        self.assertEqual(counts, {"NETFLIX": 3, "BEST BUY": 1})
        history = self.query_recipe("merchant-history")
        self.assertEqual([(day, usd(amount)) for day, amount in history],
                         [(f"2026-{m}-15", Decimal("16.89")) for m in ("04", "05", "06")])
        anomalies = self.query_recipe("anomalies")
        self.assertEqual([(row[0], row[1], usd(row[3])) for row in anomalies],
                         [("2026-05-28", "BEST BUY", Decimal("260.00"))])

    def test_spending_recipes_count_priced_foreign_charges_at_the_usd_paid(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Liabilities:Card USD\n"
            "2026-01-01 open Assets:Checking USD\n"
            "2026-01-01 open Assets:Brokerage\n"
            "2026-01-01 open Expenses:Travel\n"
            "2026-01-01 open Expenses:Food USD\n"
            '2026-05-30 * "TOKYO RAMEN" "lunch"\n  Expenses:Travel 1500 JPY @ 0.0070 USD\n  Liabilities:Card -10.50 USD\n'
            '2026-06-01 * "HOTEL PARIS" "room"\n  Expenses:Travel 300 EUR @ 1.10 USD\n  Liabilities:Card -330 USD\n'
            '2026-06-03 * "TOKYO RAMEN" "lunch"\n  Expenses:Travel 1500 JPY @@ 10.50 USD\n  Liabilities:Card -10.50 USD\n'
            '2026-06-04 * "MARKET" "groceries"\n  Expenses:Food 40 USD\n  Assets:Checking\n'
            '2026-06-05 * "BROKER" "buy"\n  Assets:Brokerage 10 AAPL {150 USD}\n  Assets:Checking -1500 USD\n'
        )

        def usd(inventory):
            self.assertEqual({lot["units"]["currency"] for lot in inventory}, {"USD"}, inventory)
            return sum(Decimal(lot["units"]["number"]) for lot in inventory)

        # A card charge with an `@`/`@@` price counts at the USD paid, not as
        # 300 EUR or 1500 JPY (w5/358).
        top = {account: usd(total) for account, total in self.query_recipe("top-expenses")}
        self.assertEqual(top, {"Expenses:Travel": Decimal("340.50"), "Expenses:Food": Decimal("40")})
        trend = self.query_recipe("category-trend", **{"'Expenses:Food:Groceries'": "'Expenses:Travel'"})
        self.assertEqual([(m, usd(total)) for _, m, total in trend], [(5, Decimal("10.50")), (6, Decimal("340.50"))])
        burn = {month: usd(spent) for _, month, spent in self.query_recipe("monthly-burn")}
        self.assertEqual(burn, {5: Decimal("10.50"), 6: Decimal("380.50")})
        candidates = {merchant: usd(total) for merchant, _, total in self.query_recipe("recurring-candidates")}
        self.assertEqual(candidates["TOKYO RAMEN"], Decimal("21.00"))
        grid = {(row[0], row[2]): usd(row[3]) for row in self.query_recipe("recurring-grid")}
        self.assertEqual(grid[("HOTEL PARIS", 6)], Decimal("330"))
        history = self.query_recipe("merchant-history", **{"'NETFLIX'": "'TOKYO RAMEN'"})
        self.assertEqual([usd(amount) for _, amount in history], [Decimal("10.50"), Decimal("10.50")])
        # Only the 330 USD hotel crosses the 200 threshold; 1500 JPY is $10.50.
        anomalies = self.query_recipe("anomalies")
        self.assertEqual([(row[1], usd(row[3])) for row in anomalies], [("HOTEL PARIS", Decimal("330"))])
        # Book value still reads the at-cost lot at cost.
        net_worth = self.query_recipe("net-worth")
        self.assertEqual(usd(net_worth[0][0]), Decimal("-391.00"))

    def test_value_reads_a_later_dated_price_until_today_bounds_it(self):
        # What the ask reference and the cookbook say of `value(position)` (w1/786).
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Brokerage\n"
            "2026-01-01 open Assets:Checking USD\n"
            '2026-02-02 * "Buy"\n  Assets:Brokerage 10 VTI {300.00 USD}\n  Assets:Checking -3000.00 USD\n'
            "2026-02-03 price VTI 350.00 USD\n"
            "9999-01-01 price VTI 999.00 USD\n"
        )
        ((latest, by_today),) = self.run_query(
            "SELECT sum(number(value(position))), sum(number(value(position, today()))) WHERE account = 'Assets:Brokerage'"
        )["rows"]
        self.assertEqual((Decimal(latest), Decimal(by_today)), (Decimal("9990"), Decimal("3500")))

    def test_holdings_recipes_value_priced_lots_and_name_unpriced_ones(self):
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2025-01-01 open Assets:Brokerage USD,VTI,ACME\n"
            "2025-01-01 open Assets:Crypto:Wallet BTC\n"
            "2025-01-01 open Equity:OpeningBalances\n"
            '2025-01-02 * "Cash in"\n  Assets:Brokerage 20000.00 USD\n  Equity:OpeningBalances\n'
            '2025-01-15 * "Buy VTI"\n  Assets:Brokerage 10 VTI {100.00 USD}\n  Assets:Brokerage -1000.00 USD\n'
            '2025-02-15 * "Buy VTI"\n  Assets:Brokerage 10 VTI {120.00 USD}\n  Assets:Brokerage -1200.00 USD\n'
            '2025-03-10 * "Buy ACME"\n  Assets:Brokerage 10 ACME {50.00 USD}\n  Assets:Brokerage -500.00 USD\n'
            '2025-01-10 * "Buy BTC"\n  Assets:Crypto:Wallet 0.500000 BTC {40000.00 USD}\n  Equity:OpeningBalances -20000.00 USD\n'
            '2026-03-01 * "Sell some VTI"\n  Assets:Brokerage -4 VTI {100.00 USD, 2025-01-15} @ 300.00 USD\n  Assets:Brokerage 1200.00 USD\n  Equity:OpeningBalances -800.00 USD\n'
            "2026-10-01 price VTI 300.00 USD\n"
            "2026-10-01 price BTC 60000.00 USD\n"
        )

        def dec(value):
            return Decimal(str(value))

        lots = {(row[0], row[1], row[3]): (dec(row[4]), dec(row[5])) for row in self.query_recipe("holdings-lots")}
        self.assertEqual(lots[("Assets:Brokerage", "VTI", "2025-01-15")], (Decimal("6"), Decimal("600.00")))
        self.assertEqual(lots[("Assets:Brokerage", "VTI", "2025-02-15")], (Decimal("10"), Decimal("1200.00")))
        self.assertEqual(lots[("Assets:Brokerage", "ACME", "2025-03-10")], (Decimal("10"), Decimal("500.00")))
        self.assertEqual(lots[("Assets:Crypto:Wallet", "BTC", "2025-01-10")][0], Decimal("0.500000"))
        # ACME has no price directive: it is named unpriced and never valued
        # as its raw unit count (10) by the market recipes.
        unpriced = [(row[0], row[1]) for row in self.query_recipe("holdings-unpriced")]
        self.assertEqual(unpriced, [("Assets:Brokerage", "ACME")])
        market = {(row[0], row[1], row[2]): (dec(row[5]), dec(row[6]), dec(row[7]))
                  for row in self.query_recipe("holdings-lots-market")}
        self.assertNotIn(("Assets:Brokerage", "ACME", "2025-03-10"), market)
        self.assertEqual(market[("Assets:Brokerage", "VTI", "2025-01-15")],
                         (Decimal("600.00"), Decimal("1800.00"), Decimal("1200.00")))
        self.assertEqual(market[("Assets:Crypto:Wallet", "BTC", "2025-01-10")][2], Decimal("10000"))
        prices = {(row[1]): row[0] for row in self.query_recipe("holdings-prices")}
        self.assertEqual(prices, {"VTI": "2026-10-01", "BTC": "2026-10-01"})
        total = self.query_recipe("holdings-market-total")
        self.assertEqual([(row[0], dec(row[1])) for row in total], [("USD", Decimal("34800.00"))])
        allocation = {row[0]: dec(row[3]) for row in self.query_recipe(
            "holdings-allocation", **{"<total_market>": "34800.00", "<cost_currency>": "USD"})}
        self.assertEqual(allocation["VTI"], Decimal("13.79310344827586206896551724"))
        self.assertEqual(sum(allocation.values()), Decimal("100.0000000000000000000000000"))

    def test_holdings_recipes_leave_out_a_lot_that_was_spent_or_earned(self):
        # A network fee paid in coin and a reward's income leg keep a lot under
        # Expenses and Income. `report holdings` lists neither (w1/734).
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2026-01-01 open Assets:Exchange BTC\n"
            "2026-01-01 open Assets:Wallet BTC,GAS\n"
            "2026-01-01 open Liabilities:Loan BTC\n"
            "2026-01-01 open Income:Rewards BTC\n"
            "2026-01-01 open Expenses:Fees BTC,GAS\n"
            "2026-01-01 open Equity:OpeningBalances\n"
            '2026-01-10 * "Opening"\n  Assets:Exchange 0.10 BTC {60000.00 USD}\n  Assets:Wallet 3 GAS {2.00 USD}\n'
            "  Equity:OpeningBalances -6006.00 USD\n"
            '2026-02-01 * "To the wallet"\n  Assets:Exchange -0.05 BTC {60000.00 USD, 2026-01-10}\n'
            "  Assets:Wallet 0.049 BTC {60000.00 USD, 2026-01-10}\n  Expenses:Fees 0.001 BTC {60000.00 USD, 2026-01-10}\n"
            '2026-02-02 * "All the gas"\n  Assets:Wallet -3 GAS {2.00 USD, 2026-01-10}\n  Expenses:Fees 3 GAS {2.00 USD, 2026-01-10}\n'
            '2026-03-01 * "Reward"\n  Assets:Wallet 0.02 BTC {70000.00 USD}\n  Income:Rewards -0.02 BTC {70000.00 USD}\n'
            '2026-04-01 * "Borrowed"\n  Assets:Wallet 0.01 BTC {80000.00 USD}\n  Liabilities:Loan -0.01 BTC {80000.00 USD}\n'
            "2026-04-02 price BTC 90000.00 USD\n"
        )
        held = {
            ("Assets:Exchange", "2026-01-10"): Decimal("0.05"),
            ("Assets:Wallet", "2026-01-10"): Decimal("0.049"),
            ("Assets:Wallet", "2026-03-01"): Decimal("0.02"),
            ("Assets:Wallet", "2026-04-01"): Decimal("0.01"),
            ("Liabilities:Loan", "2026-04-01"): Decimal("-0.01"),
        }
        lots = {(row[0], row[3]): Decimal(str(row[4])) for row in self.query_recipe("holdings-lots")}
        self.assertEqual(lots, held)
        market = {(row[0], row[2]): Decimal(str(row[4])) for row in self.query_recipe("holdings-lots-market")}
        self.assertEqual(market, held)
        # The gas is gone, so it needs no price.
        self.assertEqual(self.query_recipe("holdings-unpriced"), [])
        total = self.query_recipe("holdings-market-total")
        self.assertEqual([(row[0], Decimal(str(row[1]))) for row in total], [("USD", Decimal("10710.00"))])
        allocation = self.query_recipe(
            "holdings-allocation", **{"<total_market>": "10710.00", "<cost_currency>": "USD"})
        self.assertEqual([(row[0], Decimal(str(row[3]))) for row in allocation], [("BTC", Decimal(100))])

    def test_allocation_lists_only_the_lots_its_total_covers(self):
        self.mixed_currency_ledger(
            "Assets:Brokerage", "Equity:Other",
            body='2026-01-02 * "Buy"\n  Assets:Brokerage 10 VTI {250.00 USD}\n  Assets:Brokerage 5 SAP {200.00 EUR}\n'
                 "  Equity:Other -2500.00 USD\n  Equity:Other -1000.00 EUR\n"
                 "2026-02-01 price VTI 300.00 USD\n2026-02-01 price SAP 240.00 EUR\n",
        )
        totals = {row[0]: row[1] for row in self.query_recipe("holdings-market-total")}
        self.assertEqual({c: Decimal(t) for c, t in totals.items()}, {"USD": Decimal(3000), "EUR": Decimal(1200)})
        for currency, commodity in (("USD", "VTI"), ("EUR", "SAP")):
            rows = self.query_recipe(
                "holdings-allocation", **{"<total_market>": totals[currency], "<cost_currency>": currency})
            self.assertEqual([(r[0], r[1], Decimal(r[3])) for r in rows], [(commodity, currency, Decimal(100))])

    def test_price_status_and_refresh_recipes_answer_without_managed_sources(self):
        # A plain ledger has no managed price includes: both recipes answer
        # with empty sources and write nothing (the refresh path beancount-add
        # documents starts from exactly this read).
        before = self.ledger.read_bytes()
        expected_status = {"sources": []} if self.published else {"sources": [], "refused": []}
        self.assertEqual(self.recipe("price-status"), expected_status)
        self.assertEqual(self.recipe("price-refresh"), {"sources": [], "changed": []})
        self.assertEqual(self.ledger.read_bytes(), before)

    def test_trade_batch_books_a_named_lot_sell_and_rejects_wholesale(self):
        # beancount-trade's batch path: explicit-cost events in one batch
        # write (sell gains leg omits units so booking computes it), and one
        # bad row rejects the whole batch without --partial.
        self.ledger.write_text(
            'option "operating_currency" "USD"\n'
            "2025-01-01 open Assets:Brokerage USD,VTI\n"
            "2025-01-01 open Income:CapitalGains USD\n"
            "2025-01-01 open Equity:OpeningBalances\n"
            '2025-01-02 * "Cash in"\n  Assets:Brokerage 5000.00 USD\n  Equity:OpeningBalances\n'
            '2025-01-15 * "Buy VTI"\n  Assets:Brokerage 10 VTI {100.00 USD}\n  Assets:Brokerage -1000.00 USD\n'
            'include "transactions/2026.bean"\n'
        )
        batch_file = Path(self.values["batch"])
        batch_file.write_text(json.dumps([
            {"date": "2026-03-01", "payee": "Broker", "narration": "Buy VTI", "postings": [
                {"account": "Assets:Brokerage", "units": {"number": "5", "currency": "VTI"},
                 "cost": {"number": "250.00", "currency": "USD"}},
                {"account": "Assets:Brokerage", "units": {"number": "-1250.00", "currency": "USD"}}]},
            {"date": "2026-03-02", "payee": "Broker", "narration": "Sell VTI", "postings": [
                {"account": "Assets:Brokerage", "units": {"number": "-5", "currency": "VTI"},
                 "cost": {"number": "100.00", "currency": "USD", "date": "2025-01-15"},
                 "price": {"number": "300.00", "currency": "USD"}},
                {"account": "Assets:Brokerage", "units": {"number": "1500.00", "currency": "USD"}},
                {"account": "Income:CapitalGains"}]},
        ]))
        written = self.recipe("batch")
        self.assertEqual(written["written"], 2)
        rows = self.run_query_text(
            "SELECT -sum(number) AS booked WHERE account = 'Income:CapitalGains'")
        self.assertEqual(rows, [["1000.00"]])

        before = self.target.read_bytes()
        batch_file.write_text(json.dumps([
            {"date": "2026-03-03", "narration": "Good buy", "postings": [
                {"account": "Assets:Brokerage", "units": {"number": "1", "currency": "VTI"},
                 "cost": {"number": "250.00", "currency": "USD"}},
                {"account": "Assets:Brokerage", "units": {"number": "-250.00", "currency": "USD"}}]},
            {"date": "2026-03-04", "narration": "Sell unheld lot", "postings": [
                {"account": "Assets:Brokerage", "units": {"number": "-5", "currency": "VTI"},
                 "cost": {"number": "999.00", "currency": "USD", "date": "2024-01-01"},
                 "price": {"number": "300.00", "currency": "USD"}},
                {"account": "Assets:Brokerage", "units": {"number": "1500.00", "currency": "USD"}},
                {"account": "Income:CapitalGains"}]},
        ]))
        self.recipe("batch", succeeds=False)
        self.assertEqual(self.target.read_bytes(), before)

    def run_query_text(self, query: str):
        result = subprocess.run(
            [*self.bea, "--file", self.values["ledger"], "--json", "--no-input", "query", query],
            cwd=self.root, env=self.env, capture_output=True, text=True, timeout=90)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["data"]["rows"]


def load_tests(loader, tests, pattern):
    """Keep the focused journey and routing-runner checks in the existing skills CI entrypoint."""
    for name in ("test_verify_first_month", "test_verify_migration", "test_verify_importer_graduation", "test_verify_first_year_investor", "test_run_routing"):
        tests.addTests(loader.loadTestsFromModule(load(name, f"{name}.py")))
    return tests


INSTALLER_TESTS = (
    TestOldLayoutUpgrade, TestInstall, TestLinkFailures, TestVerify, TestUninstall, TestGitUpdatePath,
    TestWindowsPowerShellGuide,
)


def installer_tests() -> int:
    """Run the installer lifecycle only. A skip without a NOT_THIS_PLATFORM reason
    fails the run, so a missing tool cannot quietly drop coverage."""
    loader = unittest.defaultTestLoader
    suite = unittest.TestSuite(loader.loadTestsFromTestCase(case) for case in INSTALLER_TESTS)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    unexpected = [(test, reason) for test, reason in result.skipped if not reason.startswith(NOT_THIS_PLATFORM)]
    for test, reason in unexpected:
        print(f"FAIL {test.id()} was skipped: {reason}", file=sys.stderr)
    return 0 if result.wasSuccessful() and not unexpected else 1


if __name__ == "__main__":
    if sys.argv[1:] == ["--installer"]:
        sys.exit(installer_tests())
    unittest.main(verbosity=2)
