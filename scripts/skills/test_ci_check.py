#!/usr/bin/env python3
"""Unit tests for skill separation, validation, and `bea` preferences.

Stdlib unittest only (the skills CI has no pytest): run with
`python3 scripts/skills/test_ci_check.py` from the repository root.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path, PureWindowsPath
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent


def load_ci_check():
    spec = importlib.util.spec_from_file_location("ci_check", SCRIPTS_DIR / "ci-check.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ci_check = load_ci_check()

# The registry frontmatter every customer skill carries (license and metadata).
REGISTRY_FRONTMATTER = (
    "license: MIT-0\n"
    "metadata:\n"
    "  openclaw:\n"
    "    homepage: 'https://example.com/skills'\n"
    "    requires:\n"
    "      anyBins:\n"
    "        - bea\n"
    "        - bean-check\n"
    "    install:\n"
    "      - id: brew\n"
    "        kind: brew\n"
    "        formula: bex-co/tap/bea\n"
    "        bins:\n"
    "          - bea\n"
    "      - id: uv\n"
    "        kind: uv\n"
    "        package: beancount-io\n"
    "        bins:\n"
    "          - bea\n"
    "  hermes:\n"
    "    category: finance\n"
    "    tags:\n"
    "      - beancount\n"
)


class TestSkillTrees(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        self.customer = self.repo / "skills"
        self.development = self.repo / ".agents/skills"
        self.customer.mkdir(parents=True)
        self.development.mkdir(parents=True)
        (self.repo / "skills/AGENTS.md").write_text("Customer skill guidance\n")
        (self.repo / ".claude").mkdir()
        (self.repo / ".claude/skills").symlink_to("../.agents/skills")
        patches = mock.patch.multiple(
            ci_check,
            REPO_ROOT=self.repo,
            SKILLS_ROOT=self.repo / "skills",
            SKILLS_DIR=self.customer,
            DEV_SKILLS_DIR=self.development,
        )
        patches.start()
        self.addCleanup(patches.stop)
        self.write_skill(self.customer, "beancount-ask")
        self.write_skill(self.development, "land")

    def write_skill(self, directory: Path, name: str) -> Path:
        path = directory / name / "SKILL.md"
        path.parent.mkdir(parents=True)
        # A valid development fixture carries the internal flag, like the real tree.
        extra = 'metadata: {"internal": true}\n' if directory == self.development else REGISTRY_FRONTMATTER
        path.write_text(f"---\nname: {name}\ndescription: A fixture skill.\n{extra}---\n")
        return path

    def test_separate_trees_are_validated(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            ci_check.check_symlinks()
            ci_check.check_skill_md()
        # ci-check prints repository paths in the platform's own spelling.
        self.assertIn(f"OK frontmatter {Path('.agents/skills/land/SKILL.md')}\n", output.getvalue())
        self.assertIn(f"OK frontmatter {Path('skills/beancount-ask/SKILL.md')}\n", output.getvalue())

    def test_old_shared_customer_symlink_is_rejected(self):
        self.development.rename(self.development.with_name("old-skills"))
        self.development.symlink_to("../skills")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ci_check.check_symlinks()

    def test_claude_must_load_development_skills(self):
        link = self.repo / ".claude/skills"
        link.unlink()
        link.symlink_to("../skills")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ci_check.check_symlinks()

    def test_resurrected_claude_md_is_rejected(self):
        (self.repo / "skills/CLAUDE.md").write_text("Stale duplicate\n")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ci_check.check_symlinks()

    def test_skills_in_the_wrong_audience_tree_are_rejected(self):
        for directory, name in (
            (self.development, "beancount-import"),
            (self.customer, "mobile-release"),
        ):
            with self.subTest(name=name):
                path = self.write_skill(directory, name)
                error = io.StringIO()
                with (
                    contextlib.redirect_stdout(io.StringIO()),
                    contextlib.redirect_stderr(error),
                    self.assertRaises(SystemExit),
                ):
                    ci_check.check_skill_md()
                self.assertIn("belongs in", error.getvalue())
                path.unlink()
                path.parent.rmdir()

    def test_invalid_development_frontmatter_is_rejected(self):
        (self.development / "land/SKILL.md").write_text("---\nname: land\n---\n")
        error = io.StringIO()
        with contextlib.redirect_stderr(error), self.assertRaises(SystemExit):
            ci_check.check_skill_md()
        self.assertIn(f"FAIL: {Path('.agents/skills/land/SKILL.md')}: frontmatter missing 'description'", error.getvalue())

    def check_frontmatter(self, frontmatter: str) -> str:
        """Run the SKILL.md check on beancount-ask with FRONTMATTER; return stderr ('' when it passes)."""
        (self.customer / "beancount-ask/SKILL.md").write_text(f"---\n{frontmatter}---\n")
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            try:
                ci_check.check_skill_md()
            except SystemExit:
                pass
        return error.getvalue()

    def test_a_nested_name_cannot_stand_in_for_the_top_level_name(self):
        err = self.check_frontmatter('description: d\nmetadata:\n  name: beancount-ask\n')
        self.assertIn("frontmatter missing 'name'", err)

    def test_a_nested_name_does_not_overwrite_the_top_level_name(self):
        path = self.customer / "beancount-ask/SKILL.md"
        path.write_text("---\nname: beancount-ask\ndescription: d\nmetadata:\n  name: other\n  description: ''\n---\n")
        meta = ci_check.parse_frontmatter(path)
        self.assertEqual((meta["name"], meta["description"]), ("beancount-ask", "d"))

    def test_customer_metadata_must_be_a_block_yaml_mapping(self):
        block = f"name: beancount-ask\ndescription: d\n{REGISTRY_FRONTMATTER}"
        self.assertEqual(self.check_frontmatter(block), "")
        path = self.customer / "beancount-ask/SKILL.md"
        self.assertEqual(
            ci_check.parse_yaml_subset(path, ci_check.metadata_block(path)),
            {
                "openclaw": {
                    "homepage": "https://example.com/skills",
                    "requires": {"anyBins": ["bea", "bean-check"]},
                    "install": [
                        {"id": "brew", "kind": "brew", "formula": "bex-co/tap/bea", "bins": ["bea"]},
                        {"id": "uv", "kind": "uv", "package": "beancount-io", "bins": ["bea"]},
                    ],
                },
                "hermes": {"category": "finance", "tags": ["beancount"]},
            },
        )
        for metadata, why in (
            ('{"openclaw": {"requires": {"anyBins": ["bea"]}}}', "customer 'metadata' must be a block YAML mapping"),
            ("", "customer 'metadata' must be a block YAML mapping"),
        ):
            with self.subTest(metadata=metadata):
                err = self.check_frontmatter(f"name: beancount-ask\ndescription: d\nmetadata: {metadata}\n")
                self.assertIn(why, err)
        flow = self.check_frontmatter(
            "name: beancount-ask\ndescription: d\nmetadata:\n  openclaw: {requires: {}}\n"
        )
        self.assertIn("uses YAML this checker does not read", flow)

    def test_customer_skills_declare_the_suite_license(self):
        for line, why in (
            ("license: MIT-0\n", ""),
            ("", "must declare `license: MIT-0`"),
            ("license: MIT\n", "must declare `license: MIT-0`"),
        ):
            with self.subTest(line=line):
                registry = REGISTRY_FRONTMATTER.replace("license: MIT-0\n", line)
                frontmatter = f"name: beancount-ask\ndescription: d\n{registry}"
                err = self.check_frontmatter(frontmatter)
                if why:
                    self.assertIn(why, err)
                else:
                    self.assertEqual(err, "")

    def test_customer_skills_carry_openclaw_and_hermes_metadata(self):
        for old, new, why in (
            ("  hermes:\n    category: finance\n    tags:\n      - beancount\n", "", "metadata needs `openclaw`"),
            ("        - bea\n        - bean-check\n", "        - bean-check\n", "anyBins must list `bea`"),
            ("        - bean-check\n", "        - python3\n", "anyBins must list `bea`"),
            ("formula: bex-co/tap/bea", "formula: bea", "`kind: brew` entry with `formula: bex-co/tap/bea`"),
            ("package: beancount-io", "package: beancount", "`kind: uv` entry with `package: beancount-io`"),
            ("    tags:\n      - beancount\n", "", "metadata.hermes needs a `category`"),
            ("    category: finance\n", "", "metadata.hermes needs a `category`"),
        ):
            with self.subTest(new=new, why=why):
                registry = REGISTRY_FRONTMATTER.replace(old, new)
                self.assertNotEqual(registry, REGISTRY_FRONTMATTER)
                err = self.check_frontmatter(f"name: beancount-ask\ndescription: d\n{registry}")
                self.assertIn(why, err)
        without = "name: beancount-ask\ndescription: d\nlicense: MIT-0\n"
        self.assertIn("metadata needs `openclaw`", self.check_frontmatter(without))

    def test_inconsistent_metadata_indentation_is_rejected(self):
        err = self.check_frontmatter(
            "name: beancount-ask\ndescription: d\nmetadata:\n"
            "  openclaw:\n    homepage: 'https://example.com'\n   hermes:\n    category: finance\n"
        )
        self.assertIn("inconsistent indentation", err)

    def test_a_development_skill_without_the_internal_flag_is_rejected(self):
        for frontmatter in (
            "---\nname: land\ndescription: d\n---\n",
            '---\nname: land\ndescription: d\nmetadata: {"internal": "true"}\n---\n',
        ):
            with self.subTest(frontmatter=frontmatter):
                (self.development / "land/SKILL.md").write_text(frontmatter)
                error = io.StringIO()
                with (
                    contextlib.redirect_stdout(io.StringIO()),
                    contextlib.redirect_stderr(error),
                    self.assertRaises(SystemExit),
                ):
                    ci_check.check_skill_md()
                self.assertIn("a development skill must set metadata", error.getvalue())

    def test_a_customer_skill_with_the_internal_flag_is_rejected(self):
        err = self.check_frontmatter("name: beancount-ask\ndescription: d\nmetadata:\n  internal: true\n")
        self.assertIn("a customer skill must not set metadata internal", err)

    def test_development_eval_fixtures_are_checked(self):
        evals = self.development / "land/evals/evals.json"
        evals.parent.mkdir()
        evals.write_text(json.dumps({"evals": [{"id": 1, "files": ["missing.csv"]}]}))
        error = io.StringIO()
        with contextlib.redirect_stderr(error), self.assertRaises(SystemExit):
            ci_check.check_evals()
        self.assertIn("referenced file missing: missing.csv", error.getvalue())


class TestSkillLayout(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        self.write("skills/README.md", "Customer catalog\n")
        self.write("skills/AGENTS.md", "Customer guidance\n")
        self.license = self.write("skills/LICENSE", "Shared fixture license\n")
        self.write("skills/beancount-ask/SKILL.md", "---\nname: beancount-ask\ndescription: Fixture.\n---\n")
        self.write("scripts/skills/beancount-skills.py", "# Installer fixture\n")
        self.guide = self.write(
            "docs/skills/installation.md",
            'git -C "$SKILLS_SRC" sparse-checkout set skills scripts/skills docs/skills\n'
            'python3 "$SKILLS_SRC/scripts/skills/beancount-skills.py" install\n',
        )
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        subprocess.run(["git", "-C", str(self.repo), "add", "."], check=True)
        patches = mock.patch.multiple(
            ci_check,
            REPO_ROOT=self.repo,
            SKILLS_ROOT=self.repo / "skills",
            SKILLS_DIR=self.repo / "skills",
            CUSTOMER_DOCS=self.repo / "docs/skills",
        )
        patches.start()
        self.addCleanup(patches.stop)

    def write(self, relative, text):
        path = self.repo / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def assert_rejected(self, check, *path_parts):
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            with self.assertRaises(SystemExit) as raised:
                check()
        self.assertEqual(raised.exception.code, 1)
        for part in path_parts:
            self.assertIn(part, error.getvalue())

    def test_canonical_layout_and_shared_license_pass(self):
        before = self.license.read_bytes()
        with contextlib.redirect_stdout(io.StringIO()):
            ci_check.check_layout()
            ci_check.check_checkout_paths()
        self.assertEqual(self.license.read_bytes(), before)

    def test_old_claude_tree_is_rejected(self):
        for old in ("skills/.claude/skills/beancount-ask/SKILL.md", "skills/.claude/SKILL.md"):
            with self.subTest(old):
                path = self.write(old, "---\nname: beancount-ask\ndescription: Fixture.\n---\n")
                subprocess.run(["git", "-C", str(self.repo), "add", old], check=True)
                self.assert_rejected(ci_check.check_layout, f"{old}: skills/ must not hold a .claude/ folder")
                subprocess.run(["git", "-C", str(self.repo), "rm", "-q", "--cached", old], check=True)
                path.unlink()

    def test_old_claude_symlink_is_rejected(self):
        (self.repo / "skills/.claude").symlink_to("beancount-ask", target_is_directory=True)
        self.assert_rejected(ci_check.check_layout, "skills/.claude: skills/ must not hold a .claude/ folder")

    def test_leftovers_git_does_not_carry_pass(self):
        leftover = self.repo / "skills/.claude/skills/beancount-ask/__pycache__"
        leftover.mkdir(parents=True)
        with contextlib.redirect_stdout(io.StringIO()):
            ci_check.check_layout()
        self.write(".gitignore", "__pycache__/\n")
        (leftover / "importer.cpython-314.pyc").write_bytes(b"")
        with contextlib.redirect_stdout(io.StringIO()):
            ci_check.check_layout()

    def test_stray_tracked_file_is_named(self):
        self.write("skills/tool.py", "# Stray tooling\n")
        subprocess.run(["git", "-C", str(self.repo), "add", "skills/tool.py"], check=True)
        self.assert_rejected(ci_check.check_layout, "skills/tool.py")

    def test_tracked_folder_without_skill_is_named(self):
        self.write("skills/references/guide.md", "Misplaced guide\n")
        subprocess.run(["git", "-C", str(self.repo), "add", "skills/references"], check=True)
        self.assert_rejected(ci_check.check_layout, "skills/references/")

    def test_empty_customer_folder_without_skill_is_named(self):
        (self.repo / "skills/beancount-empty").mkdir()
        self.assert_rejected(ci_check.check_layout, "skills/beancount-empty/")

    def test_cited_path_must_exist_in_the_real_checkout(self):
        with self.guide.open("a") as guide:
            guide.write("See $SKILLS_SRC/docs/skills/missing.md.\n")
        self.assert_rejected(
            ci_check.check_checkout_paths,
            str(self.guide.relative_to(self.repo)),
            "$SKILLS_SRC/docs/skills/missing.md",
        )

    def test_missing_guide_directory_is_not_skipped(self):
        self.guide.unlink()
        self.guide.parent.rmdir()
        with self.assertRaises(FileNotFoundError) as raised:
            ci_check.check_checkout_paths()
        self.assertEqual(Path(raised.exception.filename), self.guide)


class TestCheckoutPaths(unittest.TestCase):
    """check_checkout_paths: guide paths under $SKILLS_SRC must be in the sparse checkout."""

    FILES = ["scripts/skills/beancount-skills.py", "skills/beancount-ask/references/bea-cli.md", "skills/README.md"]

    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        docs = self.repo / "docs" / "skills"
        docs.mkdir(parents=True)
        (self.repo / "skills").mkdir()
        (self.repo / "skills/README.md").write_text("")
        (self.repo / "skills/AGENTS.md").write_text("")
        self.guide = docs / "installation.md"
        patches = mock.patch.multiple(
            ci_check,
            REPO_ROOT=self.repo,
            SKILLS_ROOT=self.repo / "skills",
            CUSTOMER_DOCS=docs,
            # `git ls-files` output: `/`-separated on every platform.
            repo_files=mock.Mock(return_value=self.FILES),
        )
        patches.start()
        self.addCleanup(patches.stop)

    def check(self, cited: str, path_type=Path) -> tuple[bool, str]:
        """Run the check on a guide citing CITED with ci-check's Path set to PATH_TYPE: (passed, output)."""
        self.guide.write_text(
            'git -C "$SKILLS_SRC" sparse-checkout set skills scripts/skills docs/skills\n'
            f'python3 "$SKILLS_SRC/scripts/skills/beancount-skills.py" install\nSee $SKILLS_SRC/{cited}.\n'
        )
        output = io.StringIO()
        with (
            mock.patch.object(ci_check, "Path", path_type),
            contextlib.redirect_stdout(output),
            contextlib.redirect_stderr(output),
        ):
            try:
                ci_check.check_checkout_paths()
            except SystemExit:
                return False, output.getvalue()
        return True, output.getvalue()

    def test_a_cited_directory_passes_under_windows_path_separators(self):
        # A directory exists only as a parent of fetched files; on Windows its
        # parents spell `\`, which must still match the guide's `/`.
        for path_type in (Path, PureWindowsPath):
            with self.subTest(path_type=path_type.__name__):
                passed, output = self.check("skills/beancount-ask/references", path_type)
                self.assertTrue(passed, output)
                self.assertIn("OK checkout paths in customer guides", output)

    def test_a_path_outside_the_checkout_fails_under_either_separator(self):
        for path_type in (Path, PureWindowsPath):
            with self.subTest(path_type=path_type.__name__):
                passed, output = self.check("skills/beancount-gone", path_type)
                self.assertFalse(passed)
                self.assertIn(
                    f"{Path('docs/skills/installation.md')}:3: $SKILLS_SRC/skills/beancount-gone is not in the customer's checkout",
                    output,
                )


class TestPluginManifests(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.skills = self.root / "skills"
        for name in ("beancount-add", "beancount-ask"):
            skill = self.skills / name / "SKILL.md"
            skill.parent.mkdir(parents=True)
            skill.write_text("x")
        (self.root / ".claude-plugin").mkdir()
        (self.root / ".agents/plugins").mkdir(parents=True)
        self.entry = {
            "name": "beancount-io",
            "source": "./skills",
            "description": "Ledger skills.",
            "version": "0.1.0",
            "license": "MIT-0",
            "skills": ["./beancount-add", "./beancount-ask"],
        }
        for patch in (
            unittest.mock.patch.object(ci_check, "REPO_ROOT", self.root),
            unittest.mock.patch.object(ci_check, "SKILLS_DIR", self.skills),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.write_manifests()

    def write_manifests(self, entry=None, plugin=None, codex=None):
        entry = dict(self.entry, **(entry or {}))
        plugin = dict(
            {"name": "beancount-io", "version": "0.1.0", "description": "Ledger skills.", "license": "MIT-0"},
            **(plugin or {}),
        )
        (self.root / ".claude-plugin/marketplace.json").write_text(
            json.dumps({"name": "beancount-io", "plugins": [entry]})
        )
        (self.root / "plugin.json").write_text(json.dumps(plugin))
        (self.root / ".agents/plugins/marketplace.json").write_text(
            json.dumps(codex or {"name": "beancount-io", "plugins": [{"name": "beancount-io", "source": {"source": "local", "path": "./"}}]})
        )

    def check(self):
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            try:
                ci_check.check_plugin_manifests()
            except SystemExit:
                pass
        return error.getvalue()

    def test_agreeing_manifests_pass(self):
        self.assertEqual(self.check(), "")

    def test_version_disagreement_is_rejected(self):
        self.write_manifests(plugin={"version": "0.1.1"})
        self.assertIn("plugin manifests disagree on version", self.check())

    def test_stale_skill_list_is_rejected(self):
        for skills in (["./beancount-add"], ["./beancount-add", "./beancount-ask", "../.agents/skills/land"]):
            with self.subTest(skills=skills):
                self.write_manifests(entry={"skills": skills})
                self.assertIn("skills must list every customer skill on disk", self.check())

    def test_non_semver_is_rejected(self):
        self.write_manifests(entry={"version": "1.0"}, plugin={"version": "1.0"})
        self.assertIn("is not semver", self.check())

    def test_every_manifest_is_required_and_must_parse(self):
        for name in ("plugin.json", ".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"):
            path = self.root / name
            original = path.read_text()
            with self.subTest(name=name, case="missing"):
                path.unlink()
                self.assertIn(f"{name}: plugin manifest is missing", self.check())
            with self.subTest(name=name, case="invalid JSON"):
                path.write_text("{")
                self.assertIn(f"{name}: invalid JSON", self.check())
            path.write_text(original)

    def test_shared_identity_fields_cannot_disagree(self):
        for field in ("name", "description", "license"):
            with self.subTest(field=field):
                self.write_manifests(plugin={field: "different"})
                self.assertIn(f"plugin manifests disagree on {field}", self.check())

    def test_the_suite_license_is_mit_0_on_both_hosts(self):
        self.write_manifests(entry={"license": "MIT"}, plugin={"license": "MIT"})
        self.assertIn("license must be 'MIT-0'", self.check())

    def test_claude_source_cannot_reach_development_skills(self):
        self.write_manifests(entry={"source": "./.agents/skills"})
        self.assertIn('source "./skills"', self.check())

    def test_plugin_cannot_be_renamed_on_both_hosts(self):
        self.write_manifests(entry={"name": "different"}, plugin={"name": "different"})
        self.assertIn("entry must be beancount-io", self.check())

    def test_codex_source_must_be_the_local_repository_root(self):
        for source in ({"source": "local", "path": "./.agents/skills"}, {"source": "git", "path": "./"}):
            with self.subTest(source=source):
                self.write_manifests(codex={"name": "beancount-io", "plugins": [{"name": "beancount-io", "source": source}]})
                self.assertIn("expected one beancount-io entry", self.check())

    def test_non_object_manifests_fail_with_a_diagnostic(self):
        for name in ("plugin.json", ".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"):
            path = self.root / name
            original = path.read_text()
            with self.subTest(name=name):
                path.write_text("[]")
                self.assertIn(f"{name}: expected a JSON object", self.check())
            path.write_text(original)


class TestPluginVersionBump(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.skill = self.root / "skills/beancount-ask/SKILL.md"
        self.skill.parent.mkdir(parents=True)
        self.skill.write_text("Original guide\n")
        self.manifest = self.root / "plugin.json"
        self.manifest.write_text(json.dumps({"version": "0.4.28"}))
        self.git("init", "-q")
        self.git("config", "user.name", "Skills test")
        self.git("config", "user.email", "skills@example.invalid")
        self.git("add", ".")
        self.git("commit", "-qm", "base")
        self.base = self.git("rev-parse", "HEAD").strip()
        patch = mock.patch.object(ci_check, "REPO_ROOT", self.root)
        patch.start()
        self.addCleanup(patch.stop)

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, check=True, text=True, capture_output=True).stdout

    def check(self, base=None):
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            try:
                ci_check.check_plugin_version_bump(self.base if base is None else base)
            except SystemExit:
                pass
        return error.getvalue()

    def test_skill_edit_requires_a_version_increase(self):
        self.skill.write_text("Changed guide\n")
        self.assertIn("customer skill files changed", self.check())
        self.manifest.write_text(json.dumps({"version": "0.4.100"}))
        self.assertEqual(self.check(), "")

    def test_deletion_and_added_runtime_files_also_require_a_bump(self):
        self.skill.unlink()
        self.assertIn("customer skill files changed", self.check())
        self.git("restore", ".")
        reference = self.skill.parent / "references/new.md"
        reference.parent.mkdir()
        reference.write_text("New shared contract\n")
        self.git("add", ".")
        self.assertIn("customer skill files changed", self.check())

    def test_decreasing_version_does_not_satisfy_a_bump(self):
        self.skill.write_text("Changed guide\n")
        self.manifest.write_text(json.dumps({"version": "0.4.27"}))
        self.assertIn("must increase", self.check())

    def test_documentation_only_and_absent_base_need_no_bump(self):
        (self.root / "skills/README.md").write_text("Catalog correction\n")
        self.git("add", ".")
        self.assertEqual(self.check(), "")
        self.assertEqual(self.check(""), "")
        self.assertEqual(self.check("0" * 40), "")

    def test_missing_base_is_an_error_not_a_skipped_gate(self):
        self.assertIn("cannot resolve skills base revision", self.check("not-a-real-ref"))

    def test_ci_entrypoint_applies_the_supplied_base(self):
        self.skill.write_text("Changed guide\n")
        error = io.StringIO()
        with contextlib.ExitStack() as stack:
            # Only the version check is under test; unrelated ledger/model
            # checks must not run against this minimal synthetic Git repo.
            for name in vars(ci_check):
                if name.startswith("check_") and name != "check_plugin_version_bump":
                    stack.enter_context(mock.patch.object(ci_check, name))
            stack.enter_context(mock.patch.dict(os.environ, {"SKILLS_BASE_REF": self.base}))
            stack.enter_context(contextlib.redirect_stderr(error))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            with self.assertRaises(SystemExit):
                ci_check.main()
        self.assertIn("customer skill files changed", error.getvalue())


class TestCatalogGroups(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.customer = self.root / "skills"
        self.development = self.root / ".agents/skills"
        for base, name in [(self.customer, "beancount-ask"), (self.development, "land")]:
            skill = base / name / "SKILL.md"
            skill.parent.mkdir(parents=True)
            skill.write_text("x")
        self.config = {
            "notGrouped": "bottom",
            "groupings": [
                {"title": "Beancount.io suite", "skills": ["beancount-ask"]},
                {"title": "Repository development", "skills": ["land"]},
            ],
        }
        patch = mock.patch.multiple(
            ci_check, REPO_ROOT=self.root, SKILLS_DIR=self.customer, DEV_SKILLS_DIR=self.development
        )
        patch.start()
        self.addCleanup(patch.stop)

    def check(self):
        (self.root / "skills.sh.json").write_text(json.dumps(self.config))
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            try:
                ci_check.check_catalog_groups()
            except SystemExit:
                pass
        return error.getvalue()

    def test_separate_complete_audiences_pass(self):
        self.assertEqual(self.check(), "")

    def test_new_customer_skill_cannot_silently_miss_the_suite_group(self):
        skill = self.customer / "beancount-close/SKILL.md"
        skill.parent.mkdir()
        skill.write_text("x")
        self.assertIn("Beancount.io suite must contain exactly", self.check())

    def test_contributor_skill_cannot_enter_the_customer_suite(self):
        self.config["groupings"][0]["skills"].append("land")
        self.assertIn("Beancount.io suite must contain exactly", self.check())

    def test_contributor_inventory_cannot_go_stale(self):
        self.config["groupings"][1]["skills"] = []
        self.assertIn("Repository development must contain exactly", self.check())

    def test_ungrouped_skills_cannot_displace_the_suite(self):
        self.config["notGrouped"] = "top"
        self.assertIn("curated suite must precede", self.check())


class TestRoutingSet(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        self.customer = self.repo / "skills"
        for name in ("beancount-ask", "beancount-close"):
            (self.customer / name).mkdir(parents=True)
            (self.customer / name / "SKILL.md").write_text(f"---\nname: {name}\ndescription: d\n---\n")
        patches = mock.patch.multiple(
            ci_check,
            REPO_ROOT=self.repo,
            SKILLS_ROOT=self.repo / "skills",
            SKILLS_DIR=self.customer,
            ROUTING_SET=self.repo / "scripts/skills/routing.json",
        )
        patches.start()
        self.addCleanup(patches.stop)
        self.entries = [
            self.entry("ask-spend", "What did I spend last month?", "beancount-ask", ["beancount-close"]),
            self.entry("close-june", "Close the books for June.", "beancount-close", []),
            self.entry("none-close-card", "Close my old card account.", "none", ["beancount-close", "beancount-ask"]),
        ]

    @staticmethod
    def entry(name, prompt, expected, confusable):
        return {"id": name, "prompt": prompt, "expected": expected, "confusable": confusable, "why": "w"}

    def check(self, entries) -> str:
        path = self.repo / "scripts/skills/routing.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"entries": entries}))
        error = io.StringIO()
        with contextlib.redirect_stderr(error), contextlib.redirect_stdout(io.StringIO()):
            try:
                ci_check.check_routing()
            except SystemExit:
                pass
        return error.getvalue()

    def test_a_consistent_set_passes(self):
        self.assertEqual(self.check(self.entries), "")

    def test_a_label_left_behind_by_a_rename_fails(self):
        (self.customer / "beancount-close").rename(self.customer / "beancount-close-month")
        err = self.check(self.entries)
        self.assertIn("'beancount-close', which is not a customer skill", err)

    def test_an_expected_skill_that_does_not_exist_fails(self):
        self.entries[1]["expected"] = "beancount-close-month"
        err = self.check(self.entries)
        self.assertIn("'close-june' expects 'beancount-close-month', which is not a customer skill", err)

    def test_an_unknown_confusable_skill_fails(self):
        self.entries[0]["confusable"] = ["beancount-closing"]
        self.assertIn("lists confusable 'beancount-closing'", self.check(self.entries))

    def test_a_repeated_prompt_fails_after_whitespace_and_case(self):
        self.entries.append(self.entry("dupe", "  what did I   spend last MONTH?", "beancount-ask", []))
        self.assertIn("'dupe' repeats the prompt of 'ask-spend'", self.check(self.entries))

    def test_a_skill_without_positives_fails(self):
        self.entries[1]["expected"] = "none"
        self.assertIn("no entry expects beancount-close", self.check(self.entries))

    def test_a_skill_without_near_misses_fails(self):
        self.entries[2]["confusable"] = ["beancount-close"]
        self.assertIn("no near-miss entry lists beancount-ask as confusable", self.check(self.entries))

    def test_an_entry_cannot_be_a_near_miss_for_itself(self):
        self.entries[1]["confusable"] = ["beancount-close"]
        self.assertIn("lists its own expected skill as confusable", self.check(self.entries))

    def test_missing_fields_fail(self):
        del self.entries[0]["why"]
        self.assertIn("every entry needs id, prompt, expected, confusable, why", self.check(self.entries))


class TestBeaMinimum(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.repo = Path(temporary.name)
        skills = self.repo / "skills"
        docs = self.repo / "docs/skills"
        self.contract = skills / "beancount-init/references/bea-cli.md"
        self.catalog = skills / "README.md"
        self.guide = docs / "installation.md"
        self.contract.parent.mkdir(parents=True)
        docs.mkdir(parents=True)
        self.contract.write_text("This suite needs `bea` 0.3.1 or later.\n\n**Minimum 0.3.1.**\n")
        self.catalog.write_text("Install **`bea`** 0.3.1 or later.\n")
        self.guide.write_text("- [`bea`](../../cli/README.md) 0.3.1 or later.\n")
        patches = mock.patch.multiple(
            ci_check, REPO_ROOT=self.repo, SKILLS_ROOT=skills, SKILLS_DIR=skills, CUSTOMER_DOCS=docs
        )
        patches.start()
        self.addCleanup(patches.stop)

    def assert_rejected(self, path):
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            with self.assertRaises(SystemExit) as raised:
                ci_check.check_bea_minimum()
        self.assertEqual(raised.exception.code, 1)
        self.assertIn(str(path.relative_to(self.repo)), error.getvalue())
        return error.getvalue()

    def test_consistent_minimum_accepts_catalog_and_link_markup(self):
        with contextlib.redirect_stdout(io.StringIO()):
            ci_check.check_bea_minimum()
        self.assertEqual(ci_check.bea_minimum()[2], "0.3.1")

    def test_each_conflicting_surface_is_named(self):
        for path in (self.contract, self.catalog, self.guide):
            with self.subTest(path=path.relative_to(self.repo)):
                original = path.read_text()
                if path == self.contract:
                    changed = original.replace("**Minimum 0.3.1.**", "**Minimum 0.3.2.**")
                else:
                    changed = original.replace("0.3.1", "0.3.2")
                path.write_text(changed)
                try:
                    self.assertIn("0.3.2", self.assert_rejected(path))
                finally:
                    path.write_text(original)

    def test_missing_contract_declaration_is_rejected(self):
        self.contract.write_text("**Minimum 0.3.1.**\n")
        self.assert_rejected(self.contract)

    def test_ambiguous_contract_declarations_are_rejected(self):
        with self.contract.open("a") as contract:
            contract.write("This suite needs `bea` 0.3.2 or later.\n")
        self.assert_rejected(self.contract)


class TestFindBea(unittest.TestCase):
    def test_resolves_to_a_working_bea(self):
        found = ci_check.find_bea()
        assert found, "find_bea returned an empty command"
        result = subprocess.run([*found, "--version"], capture_output=True, text=True)
        assert result.returncode == 0, result.stderr

    def test_missing_bea_fails_loudly(self):
        with tempfile.TemporaryDirectory() as empty:
            with mock.patch.dict(os.environ, {"PATH": empty}):
                with self.assertRaises(SystemExit) as ctx:
                    ci_check.find_bea()
                assert ctx.exception.code == 1


class TestOracleAndIsolation(unittest.TestCase):
    def test_oracle_uses_cli_project_not_path_bean_check(self):
        oracle = ci_check.find_bean_check_oracle()
        self.assertEqual(oracle[:3], ["uv", "run", "--project"])
        self.assertTrue(oracle[-1] == "bean-check" or oracle[-1].endswith("bean-check"))

    def test_path_scrub_drops_bean_check_dirs(self):
        with tempfile.TemporaryDirectory() as tmp:
            decoy = Path(tmp) / "decoy"
            decoy.mkdir()
            (decoy / "bean-check").write_text("#!/bin/sh\nexit 0\n")
            (decoy / "bean-check").chmod(0o755)
            keep = Path(tmp) / "keep"
            keep.mkdir()
            (keep / "bea").write_text("#!/bin/sh\nexit 0\n")
            (keep / "bea").chmod(0o755)
            with mock.patch.dict(
                os.environ,
                {"PATH": f"{decoy}{os.pathsep}{keep}"},
                clear=False,
            ):
                env = ci_check.env_without_global_bean_tools()
            self.assertFalse(ci_check.path_has_bean_check(env))
            self.assertIn(str(keep), env["PATH"])
            self.assertNotIn(str(decoy), env["PATH"])

    def test_pip_install_beancount_instruction_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            skills_dir = repo / "skills"
            skill = skills_dir / "beancount-ask" / "SKILL.md"
            skill.parent.mkdir(parents=True)
            skill.write_text(
                "---\nname: beancount-ask\ndescription: x\n---\n"
                "If missing, pip install beancount.\n"
            )
            with mock.patch.multiple(
                ci_check,
                REPO_ROOT=repo,
                SKILLS_DIR=skills_dir,
            ):
                with self.assertRaises(SystemExit):
                    ci_check.check_no_redundant_installs()

    def test_redundant_install_in_a_supporting_reference_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            skills_dir = repo / "skills"
            reference = skills_dir / "beancount-init/references/compatibility.md"
            reference.parent.mkdir(parents=True)
            reference.write_text("If missing, pip install beanquery.\n")
            with mock.patch.multiple(ci_check, REPO_ROOT=repo, SKILLS_DIR=skills_dir):
                with self.assertRaises(SystemExit):
                    ci_check.check_no_redundant_installs()

    def test_libmagic_requirement_claim_is_rejected(self):
        for text in (
            "enable with `bea engine enable beangulp`\n(requires system libmagic), then\n",
            "Beangulp also needs the system\nlibmagic library.\n",
        ):
            with self.subTest(text=text), tempfile.TemporaryDirectory() as tmp:
                repo = Path(tmp)
                skills_dir = repo / "skills"
                docs = repo / "docs/skills"
                (docs / "guide.md").parent.mkdir(parents=True)
                (docs / "guide.md").write_text(text)
                skills_dir.mkdir(parents=True, exist_ok=True)
                with mock.patch.multiple(
                    ci_check, REPO_ROOT=repo, SKILLS_ROOT=repo / "skills", SKILLS_DIR=skills_dir, CUSTOMER_DOCS=docs
                ):
                    with self.assertRaises(SystemExit):
                        ci_check.check_no_redundant_installs()

    def test_optional_libmagic_wording_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            skills_dir = repo / "skills"
            docs = repo / "docs/skills"
            (docs / "guide.md").parent.mkdir(parents=True)
            (docs / "guide.md").write_text(
                "The system libmagic library is optional: only importers that call\n"
                "python-magic themselves need it.\n"
            )
            skills_dir.mkdir(parents=True, exist_ok=True)
            with mock.patch.multiple(
                ci_check, REPO_ROOT=repo, SKILLS_ROOT=repo / "skills", SKILLS_DIR=skills_dir, CUSTOMER_DOCS=docs
            ), contextlib.redirect_stdout(io.StringIO()):
                ci_check.check_no_redundant_installs()


class TestSuiteCounts(unittest.TestCase):
    """w1/238: current-state passages state today's suite count and version."""

    def setUp(self):
        scratch = SCRIPTS_DIR / "tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        skills = self.root / "skills"
        for name in ("beancount-add", "beancount-ask"):
            (skills / name).mkdir(parents=True)
            (skills / name / "SKILL.md").write_text("---\nname: x\n---\n")
        (self.root / "plugin.json").write_text(json.dumps({"version": "0.2.0"}))
        for rel in ci_check.CURRENT_STATE_DOCS:
            path = self.root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("# Doc\n\nThe two `beancount-*` ledger skills run on `bea`.\n")
        patches = mock.patch.multiple(ci_check, REPO_ROOT=self.root, SKILLS_DIR=skills)
        patches.start()
        self.addCleanup(patches.stop)

    def write(self, rel: str, text: str) -> None:
        (self.root / rel).write_text(text)

    def check(self) -> str:
        error = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(error):
            try:
                ci_check.check_suite_counts()
            except SystemExit:
                pass
        return error.getvalue()

    def test_todays_count_passes(self):
        self.assertEqual(self.check(), "")

    def test_a_stale_count_fails_naming_the_file_and_line(self):
        self.write("cli/README.md", "# CLI\n\nSome intro.\n\nThe eight\n`beancount-*` ledger skills run here.\n")
        self.assertIn("cli/README.md:5: 'eight `beancount-*` ledger skills'", self.check())
        self.assertIn("which has 2 skills", self.check())

    def test_a_new_skill_makes_every_old_count_stale(self):
        (self.root / "skills/beancount-close").mkdir()
        (self.root / "skills/beancount-close/SKILL.md").write_text("---\nname: x\n---\n")
        self.assertIn("README.md:3: 'two `beancount-*` ledger skills'", self.check())

    def test_numerals_and_qualifiers_count_too(self):
        for phrase in ("3 skills", "**3** customer workflows", "three Beancount.io workflows"):
            with self.subTest(phrase=phrase):
                self.write("README.md", f"# R\n\nIt has {phrase}.\n")
                self.assertIn("README.md:3:", self.check())

    def test_dated_sections_and_named_releases_are_evidence(self):
        self.write(
            "docs/skills/suite-distribution.md",
            "# Distribution\n\n## Release status — 2026-10-22 UTC\n\nAll thirteen skills passed.\n\n"
            "### Follow-up\n\nStill thirteen workflows here.\n\n"
            "## Hosts\n\nThe ClawHub release 0.4.0 carries thirteen workflows.\n\n"
            "Hermes **v0.22.4** checked the complete suite:\n\n- it reports all thirteen skills' metadata.\n",
        )
        self.assertEqual(self.check(), "")

    def test_an_undated_section_after_a_dated_one_is_checked(self):
        self.write(
            "docs/skills/suite-distribution.md",
            "# D\n\n## Status — 2026-10-22\n\nthirteen skills.\n\n## Today\n\nThe suite has thirteen skills.\n",
        )
        self.assertIn("suite-distribution.md:9:", self.check())

    def test_code_fences_are_not_prose(self):
        self.write("skills/README.md", "# S\n\n```text\nnine skills installed\n```\n")
        self.assertEqual(self.check(), "")

    def test_a_stated_suite_version_must_match_plugin_json(self):
        self.write("docs/skills/installation.md", "# I\n\nIt lags the Claude Code/Codex suite\n(**0.1.9**): it is older.\n")
        self.assertIn("installation.md:3: states suite version 0.1.9, but plugin.json is 0.2.0", self.check())
        self.write("docs/skills/installation.md", "# I\n\nThe Claude Code/Codex suite (**0.2.0**) is current.\n")
        self.assertEqual(self.check(), "")

    def test_a_missing_current_state_doc_is_named(self):
        (self.root / "skills/README.md").unlink()
        self.assertIn("skills/README.md: current-state suite document is missing", self.check())


class TestCurrencySums(unittest.TestCase):
    def test_bare_numbers_added_across_currencies_are_named(self):
        for query, sums in {
            # The queries this shape was fixed in, as they were published.
            "SELECT payee, sum(number(weight)) AS paid_usd, sum(number(cost(position))) AS cost_number "
            "WHERE account = 'Expenses:Food' GROUP BY payee ORDER BY paid_usd DESC":
                ["sum(number(weight))", "sum(number(cost(position)))"],
            "SELECT year(date) AS year, -sum(number(weight)) AS net_saved WHERE account ~ '^Income:' GROUP BY year":
                ["sum(number(weight))"],
            # A key for another figure's currency is no key.
            "SELECT currency, sum(number(weight)) GROUP BY currency": ["sum(number(weight))"],
            "SELECT currency, sum(number * cost_number) GROUP BY currency": ["sum(number * cost_number)"],
            # Neither an unlike comparison nor one side of an OR leaves one currency.
            "SELECT sum(number) WHERE currency != 'USD'": ["sum(number)"],
            "SELECT sum(number) WHERE account = 'A' OR currency = 'USD'": ["sum(number)"],
            "SELECT account WHERE number > 0 GROUP BY account HAVING sum(number) != 0": ["sum(number)"],
            "SELECT a FROM (SELECT account AS a, sum(number) AS n GROUP BY account)": ["sum(number)"],
        }.items():
            with self.subTest(query=query):
                self.assertEqual(ci_check.mixed_currency_sums(query), sums)

    def test_sums_kept_within_one_currency_pass(self):
        for query in (
            "SELECT account, sum(weight) AS total GROUP BY account",
            "SELECT sum(number) WHERE account ~ '^(Income|Expenses):' AND currency = '$currency'",
            "SELECT sum(number) WHERE (account = 'A' OR account = 'B') AND currency = 'USD'",
            "SELECT account, currency AS commodity, sum(number) GROUP BY account, commodity",
            "SELECT currency, sum(number) GROUP BY 1",
            "SELECT currency(weight) AS currency, sum(number(weight)) GROUP BY currency",
            "SELECT cost_currency, sum(number(value(position))) - sum(number * cost_number) "
            "WHERE currency(value(position)) = cost_currency GROUP BY cost_currency",
            "SELECT cost_currency, sum(-number * number(price) - -number * cost_number) GROUP BY cost_currency",
        ):
            with self.subTest(query=query):
                self.assertEqual(ci_check.mixed_currency_sums(query), [])

    def test_every_published_form_of_a_query_is_checked(self):
        bad = "SELECT sum(number) WHERE account = 'A'"
        for form in (f"```sql\n{bad}\n```", f'```sh\nbea query "{bad}"\n```', f"Run `{bad}`."):
            for folder in ("skills/beancount-x/references", "docs/skills"):
                with self.subTest(form=form, folder=folder), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    (root / folder).mkdir(parents=True)
                    (root / folder / "page.md").write_text(f"# Page\n\n{form}\n", encoding="utf-8")
                    stderr = io.StringIO()
                    with mock.patch.multiple(
                        ci_check, REPO_ROOT=root, SKILLS_DIR=root / "skills", CUSTOMER_DOCS=root / "docs/skills",
                    ), contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stderr):
                        with self.assertRaises(SystemExit):
                            ci_check.check_currency_sums()
                    self.assertIn(f"{folder}/page.md:", stderr.getvalue())


class TestRawAppendMatcher(unittest.TestCase):
    def flagged(self, line: str) -> bool:
        return bool(
            ci_check.RAW_APPEND.search(line) and not ci_check.APPEND_EXCUSED.search(line)
        )

    def test_raw_append_to_a_file_is_flagged(self):
        assert self.flagged("Append these transactions to ./ledger.beancount after staging.")
        assert self.flagged(
            "append the missing entries plus an assertion to the ledger file, then verify"
        )

    def test_review_prompts_and_scope_prose_pass(self):
        assert not self.flagged("Append these 7 transactions to ./transactions/2026.beancount? (yes/no)")
        assert not self.flagged("**append** missing transactions and one period-end `balance` assertion")
        assert not self.flagged("appends only what that skill's confirm-gated flow appends")

    def test_bea_writes_are_not_raw_appends(self):
        assert not self.flagged(
            "write the confirmed batch with `bea add transactions --from -` instead of appending text."
        )
        assert not self.flagged("verify afterward with `bea check`.")


if __name__ == "__main__":
    runner = unittest.TextTestRunner(verbosity=2)
    result = runner.run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
    sys.exit(0 if result.wasSuccessful() else 1)
