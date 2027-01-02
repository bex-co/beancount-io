#!/usr/bin/env python3
"""Tests for audit-dependencies.py: each audit's output is read right, and one that failed is no pass.

    python3 scripts/test_audit_dependencies.py
"""

from __future__ import annotations

import importlib.util
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parent / "audit-dependencies.py"
spec = importlib.util.spec_from_file_location("audit_dependencies", SCRIPT)
assert spec and spec.loader
audit = importlib.util.module_from_spec(spec)
sys.modules["audit_dependencies"] = audit
spec.loader.exec_module(audit)

URL = "https://github.com/advisories/GHSA-aaaa-bbbb-cccc"


def lines(*rows: dict) -> str:
    return "\n".join(map(json.dumps, rows))


def berry(severity: str) -> str:
    return lines({"value": "left", "children": {"URL": URL, "Severity": severity, "Issue": "Bad"}})


def classic(severity: str) -> str:
    advisory = {"github_advisory_id": "GHSA-aaaa-bbbb-cccc", "module_name": "left", "severity": severity, "title": "Bad"}
    return lines({"type": "auditAdvisory", "data": {"advisory": advisory}}, {"type": "auditSummary", "data": {}})


def npm(severity: str) -> str:
    via = {"url": URL, "name": "left", "severity": severity, "title": "Bad"}
    return json.dumps({"vulnerabilities": {"left": {"via": [via]}, "right": {"via": ["left"]}}})


def pypi(*ids: str) -> str:
    return json.dumps({"dependencies": [{"name": "left", "vulns": [{"id": i, "description": "Bad"} for i in ids]}]})


class AuditTest(unittest.TestCase):
    def check(self, lockfile: str, content: str, output: str, accepted: dict[str, str] | None = None) -> list[str]:
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / lockfile
            path.write_text(content)
            with mock.patch.object(audit, "run", return_value=output):
                return audit.check(path, accepted or {})

    def test_reports_a_severe_advisory_of_each_package_manager(self) -> None:
        for lockfile, content, output in (
            ("yarn.lock", "#\n\n__metadata:\n", berry),
            ("yarn.lock", "# yarn lockfile v1\n", classic),
            ("package-lock.json", "{}", npm),
        ):
            for severity in ("high", "critical"):
                with self.subTest(output.__name__, severity=severity):
                    self.assertEqual(
                        self.check(lockfile, content, output(severity)), [f"{severity} left: Bad (GHSA-aaaa-bbbb-cccc)"]
                    )
            with self.subTest(output.__name__, severity="moderate"):
                self.assertEqual(self.check(lockfile, content, output("moderate")), [])

    def test_reports_any_python_advisory(self) -> None:
        self.assertEqual(self.check("uv.lock", "", pypi("PYSEC-1")), ["high left: Bad (PYSEC-1)"])
        self.assertEqual(self.check("uv.lock", "", pypi()), [])

    def test_an_accepted_advisory_passes_until_it_no_longer_applies(self) -> None:
        accepted = {"GHSA-aaaa-bbbb-cccc": "why"}
        self.assertEqual(self.check("package-lock.json", "", npm("high"), accepted), [])
        self.assertEqual(
            self.check("package-lock.json", "", '{"vulnerabilities": {}}', accepted),
            ["GHSA-aaaa-bbbb-cccc no longer applies: remove it from accepted-advisories.json"],
        )

    def test_an_audit_that_did_not_run_is_a_failure(self) -> None:
        for lockfile, content, output in (
            ("yarn.lock", "#\n\n__metadata:\n", lines({"type": "error", "data": "offline"})),
            ("yarn.lock", "#\n\n__metadata:\n", "RequestError"),
            ("yarn.lock", "# yarn lockfile v1\n", lines({"type": "error", "data": "offline"})),
            ("package-lock.json", "{}", json.dumps({"error": {"code": "ENOTFOUND"}})),
            ("uv.lock", "", "{}"),
        ):
            with self.subTest(lockfile, output=output):
                (problem,) = self.check(lockfile, content, output)
                self.assertIn("the audit failed", problem)

    def test_a_command_that_says_nothing_and_fails_is_a_failure(self) -> None:
        with self.assertRaises(audit.AuditFailed):
            audit.run([sys.executable, "-c", "raise SystemExit('offline')"], SCRIPT.parent)
        self.assertEqual(audit.run([sys.executable, "-c", "pass"], SCRIPT.parent), "")

    def test_the_accepted_list_names_packages_that_have_a_lockfile(self) -> None:
        accepted = json.loads(audit.ACCEPTED.read_text())
        self.assertLessEqual(accepted.keys(), audit.lockfiles().keys())


if __name__ == "__main__":
    unittest.main()
