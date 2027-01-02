#!/usr/bin/env python3
"""Tests for scripts/test-changed.py and scripts/ci-full-needed.py: what a change selects, and when everything runs."""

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
from pathlib import Path
from unittest import mock


def load(name: str):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), Path(__file__).with_name(f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


changed = load("test-changed")
full_needed = load("ci-full-needed")

ADD = "cli/tests/test_add_open.py"
ENGINE = "cli/tests/test_lots.py"
PAST = "cli/tests/test_rounding.py"
OTHER = "cli/tests/test_report.py"
RELEASE = "cli/tests/test_release.py"
TESTS = {
    ADD: "run('add')",
    ENGINE: "from bea_engine.ledger import text, adding\n",
    PAST: "run('add')",
    OTHER: "run('report')",
    **{f"cli/tests/test_filler{n}.py": "from cli.main import app\n" for n in range(16)},
}


class CliSelectionTest(unittest.TestCase):
    def select(self, *paths: str, related: dict | None = None) -> set[str] | None:
        return changed.select_cli(list(paths), TESTS, related or {})[0]

    def test_a_module_selects_tests_named_after_it_importing_it_or_changed_with_it(self) -> None:
        self.assertEqual(self.select("cli/src/cli/commands/add.py"), {ADD})
        self.assertEqual(self.select("cli/src/bea_engine/ledger/adding.py"), {ENGINE})
        past = {"cli/src/bea_engine/ledger/adding.py": {PAST, "cli/tests/test_deleted_since.py"}}
        self.assertEqual(self.select("cli/src/bea_engine/ledger/adding.py", related=past), {ENGINE, PAST})

    def test_a_changed_test_runs_and_a_deleted_one_does_not(self) -> None:
        self.assertEqual(self.select(OTHER, "cli/tests/test_gone.py"), {OTHER})

    def test_the_app_every_test_imports_selects_by_history_only(self) -> None:
        self.assertEqual(self.select("cli/src/cli/main.py", related={"cli/src/cli/main.py": {PAST}}), {PAST})

    def test_shared_and_unmapped_files_run_everything(self) -> None:
        for path in ("cli/uv.lock", "cli/pyproject.toml", "cli/tests/conftest.py", "cli/tests/fixtures/a.csv", "cli/src/cli/brand_new.py"):
            with self.subTest(path):
                self.assertIsNone(self.select(ADD, path))

    def test_documents_and_other_packages_files_select_the_tests_that_name_them(self) -> None:
        reads = {**TESTS, OTHER: 'open("USAGE.md"); open("csv-validator.ts")'}
        for path in ("cli/docs/USAGE.md", "dashboard/src/csv-validator.ts"):
            with self.subTest(path):
                self.assertEqual(changed.select_cli([path], reads, {path: {PAST}})[0], {OTHER})
        self.assertEqual(self.select("cli/README.md", "mobile/app.ts"), set())

    def test_a_script_selects_the_tests_that_name_it_or_its_shell_suite(self) -> None:
        tests = {**TESTS, RELEASE: (changed.ROOT / RELEASE).read_text()}
        for name in ("release-check.sh", "render-formula.sh", "render-formula.test.sh", "smoke-installed.py"):
            path = f"cli/scripts/{name}"
            with self.subTest(path):
                self.assertTrue((changed.ROOT / path).exists())
                self.assertEqual(changed.select_cli([path], tests, {})[0], {RELEASE})
                self.assertEqual(changed.select_cli([path], tests, {path: {PAST}})[0], {RELEASE, PAST})
                self.assertEqual(changed.direct_cli([path], tests), {RELEASE})

    def test_a_script_no_test_names_runs_everything_whatever_its_history(self) -> None:
        path = "cli/scripts/unnamed.sh"
        self.assertIsNone(self.select(path))
        self.assertIsNone(self.select(path, OTHER, related={path: {PAST}}))

    def test_a_generated_client_file_selects_the_tests_that_reach_the_client(self) -> None:
        client = "cli/src/cli/api/rest_client/"
        self.assertTrue((changed.ROOT / client / "client.py").exists())
        operation = f"{client}api/ledger_v_1/parse_file.py"
        reaching = {
            "cli/tests/test_twins.py": 'GENERATED = {"rest_client"}',
            "cli/tests/test_sign_in.py": "from cli.api.client import make_client\n",
            "cli/tests/test_pages.py": 'run("cloud", "ledger", "list")',
        }
        tests = {**TESTS, **reaching}
        self.assertEqual(changed.select_cli([operation], tests, {})[0], reaching.keys())
        self.assertEqual(changed.select_cli([operation], tests, {operation: {PAST}})[0], {*reaching, PAST})
        self.assertEqual(changed.direct_cli([operation], tests), reaching.keys())
        for uncovered in ("cli/src/cli/brand_new.py", "cli/src/cli/api/brand_new.py"):
            with self.subTest(uncovered):
                self.assertIsNone(changed.select_cli([operation, uncovered], tests, {})[0])

    def test_a_generated_client_file_no_test_reaches_runs_everything(self) -> None:
        self.assertIsNone(self.select("cli/src/cli/api/rest_client/api/ledger_v_1/parse_file.py"))

    def test_direct_tests_leave_out_the_ones_only_history_relates(self) -> None:
        source = "cli/src/bea_engine/ledger/adding.py"
        self.assertEqual(self.select(source, OTHER, related={source: {PAST}}), {ENGINE, PAST, OTHER})
        self.assertEqual(changed.direct_cli([source, OTHER], TESTS), {ENGINE, OTHER})
        self.assertEqual(changed.direct_cli(["cli/src/cli/main.py"], TESTS), set())


class ShardTest(unittest.TestCase):
    SLOW = {"usual": 10.0, "t0": 100.0, "t1": 90.0}

    def test_shards_cover_every_file_once(self) -> None:
        files = [f"t{n}" for n in range(10)]
        for slow in ({}, self.SLOW):
            parts = [changed.shard(files, f"{n}/4", slow) for n in range(1, 5)]
            self.assertEqual(sorted(sum(parts, [])), sorted(files))
        with self.assertRaises(ValueError):
            changed.shard(files, "5/4")

    def test_slow_files_are_spread_out(self) -> None:
        files = [f"t{n}" for n in range(10)]
        parts = [changed.shard(files, f"{n}/2", self.SLOW) for n in (1, 2)]
        self.assertEqual([changed.cost(part, self.SLOW) for part in parts], [140.0, 130.0])

    def test_timings_keep_the_slowest_files_and_the_usual_time_of_the_rest(self) -> None:
        log = "2.50s call     tests/test_a.py::test_x[1::2]\n0.50s setup    tests/test_a.py::test_x\n1.00s call     tests/test_b.py::T::test_y\n"
        with mock.patch.object(changed, "SLOW_FILES", 1):
            self.assertEqual(changed.timings(log), {"usual": 1.0, "cli/tests/test_a.py": 3.0})

    def test_the_matrix_follows_the_work_and_has_no_empty_job(self) -> None:
        slow = {"usual": changed.SHARD_SECONDS / 10}
        self.assertTrue(changed.TIMINGS.exists())
        jobs = changed.matrix({"direct": ["a"], "history": [f"t{n}" for n in range(25)], "none": []}, slow)
        self.assertEqual(
            [(job["stage"], job["shard"]) for job in jobs],
            [("direct", "1/1"), ("history", "1/3"), ("history", "2/3"), ("history", "3/3")],
        )
        self.assertEqual(changed.matrix({"direct": [], "history": []}, slow), [])
        many = changed.matrix({"direct": [f"d{n}" for n in range(500)], "history": [f"h{n}" for n in range(900)]}, slow)
        self.assertLessEqual(len(many), changed.MAX_SHARDS)

    def test_zero_cost_timings_still_give_every_stage_a_job(self) -> None:
        # A durations log naming fewer files than SLOW_FILES leaves no "rest"
        # to average, so the rewritten timings record a usual cost of zero.
        # Timings only balance jobs, so they must never cost a stage its job.
        log = "2.50s call     tests/test_a.py::test_x\n"
        slow = changed.timings(log)
        self.assertEqual(slow["usual"], 0.0)
        jobs = changed.matrix({"direct": ["cli/tests/test_other.py"], "history": []}, slow)
        self.assertEqual([(job["stage"], job["shard"]) for job in jobs], [("direct", "1/1")])


class JsSelectionTest(unittest.TestCase):
    SOURCE = "dashboard/src/router.tsx"

    def select(self, *paths: str) -> set[str] | None:
        return changed.select_js("dashboard", list(paths), {"dashboard/src/test/scan.test.ts"})[0]

    def test_sources_join_the_tests_that_read_files(self) -> None:
        self.assertEqual(self.select(self.SOURCE, "cli/x.py"), {self.SOURCE, "dashboard/src/test/scan.test.ts"})

    def test_the_schema_snapshot_only_codegen_reads_runs_no_extra_tests(self) -> None:
        self.assertEqual(self.select("dashboard/api-gateway.graphql"), {"dashboard/src/test/scan.test.ts"})
        readers = changed.git("grep", "-l", "api-gateway[.]graphql", "--", "dashboard/*.ts", "dashboard/*.tsx").split()
        # A test that reads it with readFile is in the file-reading set, which every change runs.
        seen = {p for p in readers if changed.JS_TEST.search(p) and changed.UNSEEN_INPUT.search((changed.ROOT / p).read_text())}
        self.assertEqual(sorted(set(readers) - seen), ["dashboard/codegen.ts"])

    def test_config_and_deleted_sources_run_everything(self) -> None:
        for path in ("dashboard/package.json", "dashboard/yarn.lock", "dashboard/vitest.config.ts", "dashboard/src/gone.ts"):
            with self.subTest(path):
                self.assertIsNone(self.select(path))

    def test_the_example_source_exists(self) -> None:
        self.assertTrue((changed.ROOT / self.SOURCE).exists())


class SplitRouteTest(unittest.TestCase):
    """`vitest related` ends at a route file, whose page the router plugin splits off."""

    # Only the Files pages render the tree, and only their route files import those pages.
    PAGE_PART = "dashboard/src/features/ledger-editor/shared/components/file-tree.tsx"
    ROUTE = "dashboard/src/routes/ledger.$ledgerOwner.$ledgerName.files.tree.$branch.$.tsx"
    ROUTE_TEST = "dashboard/src/routes/__tests__/files-missing-draft.test.tsx"

    def test_a_part_of_a_page_selects_the_tests_that_render_its_route(self) -> None:
        inputs = changed.select_js("dashboard", [self.PAGE_PART], set())[0]
        self.assertIn(self.ROUTE, inputs)
        # The rest of the way is plain imports, which `vitest related` follows from the route: routeTree.gen.ts
        # imports every file that declares a route, and the test imports that. Git ignores the tree, so a fresh
        # checkout has none to read here; the router plugin writes it whenever vitest starts.
        self.assertIn("createFileRoute(", (changed.ROOT / self.ROUTE).read_text())
        self.assertIn("@/routeTree.gen", changed.JS_IMPORT.findall((changed.ROOT / self.ROUTE_TEST).read_text()))
        self.assertRegex((changed.ROOT / "dashboard/vitest.config.ts").read_text(), r"(?m)^ +tanstackRouter\(")

    def test_the_routes_are_those_that_reach_the_change(self) -> None:
        page, part, route = "dashboard/src/features/a/page.tsx", "dashboard/src/features/a/part.tsx", "dashboard/src/routes/a.tsx"
        importers = {
            part: {page, "dashboard/src/features/a/__tests__/part.test.tsx"},
            page: {route, part},
            route: {"dashboard/src/routeTree.gen.ts", "dashboard/src/routes/__tests__/a.test.tsx"},
            "dashboard/src/features/b/page.tsx": {"dashboard/src/routes/b.tsx"},
        }
        self.assertEqual(changed.split_routes({part}, importers), {route})
        self.assertEqual(changed.split_routes({"dashboard/src/unused.ts"}, importers), set())

    def test_imports_are_read_from_the_text(self) -> None:
        sources = {
            "routes/a.tsx": 'import {\n  Page,\n} from "@/features/page";\nimport type { T } from "../types";\n',
            "features/page/index.ts": 'export { Page } from "./page";\n',
            "features/page/page.tsx": 'import "../../setup";\nconst Lazy = lazy(() => import("./lazy.tsx?part"));\nimport React from "react";\n',
            "features/page/lazy.tsx": "",
            "setup.ts": "",
            "types.ts": "",
        }
        with tempfile.TemporaryDirectory() as root, mock.patch.object(changed, "ROOT", Path(root)):
            for name, text in sources.items():
                file = Path(root) / "dashboard/src" / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(text)
            importers = changed.dashboard_importers()
        self.assertEqual(
            {name.removeprefix("dashboard/src/"): {p.removeprefix("dashboard/src/") for p in by} for name, by in importers.items()},
            {
                "features/page/index.ts": {"routes/a.tsx"},
                "features/page/page.tsx": {"features/page/index.ts"},
                "features/page/lazy.tsx": {"features/page/page.tsx"},
                "setup.ts": {"features/page/page.tsx"},
            },
        )

    def test_a_test_that_imports_a_file_as_text_always_runs(self) -> None:
        # Its path carries a query too, and the file is no source the graph is asked about.
        self.assertTrue(changed.UNSEEN_INPUT.search('import n26 from "./fixtures/n26.csv?raw";'))


class StylesheetTest(unittest.TestCase):
    """Most tests of the dashboard's styles read them through a helper, so their own text shows no read."""

    HELPERS = {
        "dashboard/src/test/contrast.ts": "dashboard/src/common/components/ui/__tests__/alert-contrast.test.tsx",
        "dashboard/src/test/tailwind.ts": "dashboard/src/common/components/ui/__tests__/alert-dialog.test.tsx",
    }
    PRINT = "common/components/ledger-layout/ledger-print.css"

    def test_a_stylesheet_selects_the_tests_that_read_it_through_a_helper(self) -> None:
        for path in ("dashboard/src/style.css", f"dashboard/src/{self.PRINT}"):
            with self.subTest(path):
                self.assertTrue((changed.ROOT / path).exists())
                self.assertEqual(changed.select_js("dashboard", [path], set())[0], self.HELPERS.keys())
        # `vitest related` follows the rest of the way, and the helper compiles what style.css imports.
        importers = changed.dashboard_importers()
        for helper, test in self.HELPERS.items():
            self.assertIn(test, importers[helper])
            self.assertFalse(changed.UNSEEN_INPUT.search((changed.ROOT / test).read_text()))
        self.assertIn(f'@import "./{self.PRINT}";', (changed.ROOT / "dashboard/src/style.css").read_text())

    def test_another_file_that_is_no_source_selects_no_helper(self) -> None:
        self.assertEqual(changed.select_js("dashboard", ["dashboard/src/assets/.gitkeep"], set())[0], set())


class ClientDocumentTest(unittest.TestCase):
    DOCUMENT = "mobile/src/common/graphql/queries/planOffer.graphql"
    DASHBOARD_DOCUMENT = "dashboard/src/graphql/query/temp-asset-download.graphql"
    SOURCE = "dashboard/src/router.tsx"
    TESTS = {
        "backend-cluster/backend-v2/src/metrics/__tests__/first-party-operations.test.ts",
        "backend-cluster/backend-v2/src/server/graphql/__tests__/first-party-documents.test.ts",
    }

    def select(self, package: str, *paths: str) -> list[str]:
        with mock.patch.object(changed, "changed_files", return_value=("", list(paths))):
            return changed.document_tests(package, "HEAD")

    def test_a_changed_client_document_runs_the_backend_tests_that_read_them_all(self) -> None:
        self.assertEqual(set(self.select("mobile", self.SOURCE, self.DOCUMENT)), self.TESTS)
        self.assertEqual(set(self.select("dashboard", self.DASHBOARD_DOCUMENT)), self.TESTS)

    def test_a_source_with_an_inline_document_holds_one(self) -> None:
        # Written here: a client source that has one today may move it to a .graphql file tomorrow.
        sources = {"inline.ts": "gql`query A { a }`", "inline.tsx": "gql`query B { b }`", "plain.ts": "export const a = 1;"}
        with tempfile.TemporaryDirectory() as root, mock.patch.object(changed, "ROOT", Path(root)):
            for name, text in sources.items():
                (Path(root) / name).write_text(text)
            held = {name for name in (*sources, "gone.ts") if changed.holds_document(name)}
        self.assertEqual(held, {"inline.ts", "inline.tsx"})

    def test_other_changes_run_none(self) -> None:
        self.assertEqual(self.select("dashboard", self.SOURCE, self.DOCUMENT, "dashboard/src/gone.ts"), [])
        self.assertEqual(self.select("backend-v2", self.DOCUMENT), [])

    def test_an_unknown_base_runs_them(self) -> None:
        self.assertEqual(set(changed.document_tests("mobile", "0" * 40)), self.TESTS)

    def test_the_backends_own_selection_holds_them(self) -> None:
        with mock.patch.dict(os.environ, {"TEST_SELECTION": ""}):
            self.assertLessEqual(self.TESTS, set(changed.plan("backend-v2", "HEAD")[0] or self.TESTS))

    def test_the_example_files_exist(self) -> None:
        for path in (self.DOCUMENT, self.DASHBOARD_DOCUMENT, self.SOURCE, *self.TESTS):
            with self.subTest(path):
                self.assertTrue((changed.ROOT / path).exists())


class PackageNameTest(unittest.TestCase):
    def test_a_package_is_named_or_given_by_its_path(self) -> None:
        for name, home in changed.PACKAGES.items():
            for given in (name, home, f"{home}/"):
                with self.subTest(given):
                    self.assertEqual(changed.package_name(given), name)

    def test_anything_else_is_left_for_the_parser_to_refuse(self) -> None:
        for given in ("backend-cluster", "backend-cluster/idl", ""):
            with self.subTest(given):
                self.assertNotIn(changed.package_name(given), changed.PACKAGES)


class PlanTest(unittest.TestCase):
    def test_an_unknown_base_and_the_switch_run_everything(self) -> None:
        with mock.patch.dict(os.environ, {"TEST_SELECTION": ""}):
            self.assertIsNone(changed.plan("cli", "0" * 40)[0])
        with mock.patch.dict(os.environ, {"TEST_SELECTION": "full"}):
            self.assertEqual(changed.plan("cli", "HEAD"), (None, "TEST_SELECTION=full"))


def full_run(package: str, version: str, code: int) -> tuple[int, list[str]]:
    """What a full run of PACKAGE returns and the lines it prints, on Node VERSION, when its tests exit CODE."""
    real = subprocess.run

    def run(command, **options):
        if command[0] == "node":
            return subprocess.CompletedProcess(command, 0, f"{version}\n", "")
        if command[0] == "yarn":
            return subprocess.CompletedProcess(command, code)
        return real(command, **options)

    printed = io.StringIO()
    with (
        mock.patch.object(subprocess, "run", run),
        mock.patch.dict(os.environ, {"CI": "1"}),
        mock.patch.object(sys, "argv", ["test-changed.py", package, "--full"]),
        contextlib.redirect_stdout(printed),
    ):
        returned = changed.main()
    return returned, printed.getvalue().splitlines()


class NodeNoteTest(unittest.TestCase):
    def outcome(self, package: str, version: str, code: int) -> tuple[int, str]:
        returned, lines = full_run(package, version, code)
        return returned, lines[-1]

    def test_a_failure_on_a_node_outside_engines_ends_with_the_reason(self) -> None:
        for package, version, wanted in (
            ("backend-v2", "v22.17.1", "^22.23.4"),
            ("ledger", "v22.17.1", "^22.23.4"),
            ("mobile", "v20.19.3", ">=20.19.4"),
        ):
            with self.subTest(package):
                code, last = self.outcome(package, version, 1)
                self.assertEqual(code, 1)
                self.assertIn(f"runs Node {version}", last)
                self.assertIn(wanted, last)

    def test_a_pass_a_supported_node_and_a_package_without_engines_say_nothing(self) -> None:
        for package, version, code in (
            ("backend-v2", "v22.17.1", 0),
            ("backend-v2", "v22.24.0", 1),
            ("mobile", "v22.17.1", 1),
            ("dashboard", "v22.17.1", 1),
        ):
            with self.subTest((package, version, code)):
                returned, last = self.outcome(package, version, code)
                self.assertEqual(returned, code)
                self.assertNotIn("runs Node", last)

    def test_the_edges_of_a_range(self) -> None:
        wanted = "^22.23.4 || ^24.22.1 || >=26.12.1"
        for version in ("v22.23.4", "v22.24.0", "v24.22.1", "v26.12.1", "v27.0.0"):
            self.assertTrue(changed.satisfies(version, wanted), version)
        for version in ("v20.19.4", "v22.17.1", "v22.23.3", "v23.9.0", "v24.22.0", "v25.9.0", "v26.12.0"):
            self.assertFalse(changed.satisfies(version, wanted), version)

    def test_every_package_writes_a_range_this_reads(self) -> None:
        for home in changed.PACKAGES.values():
            manifest = changed.ROOT / home / "package.json"
            wanted = json.loads(manifest.read_text()).get("engines", {}).get("node") if manifest.exists() else None
            if wanted:
                self.assertFalse(changed.satisfies("v1.0.0", wanted), f"{home}: {wanted}")


YARN_1 = """\
# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@codemirror/view@^6.0.0", "@codemirror/view@^6.43.0":
  version "6.43.13"
  resolved "https://registry.yarnpkg.com/@codemirror/view/-/view-6.43.13.tgz#0"
  dependencies:
    style-mod "^4.1.0"

codemirror@^6.0.2:
  version "6.0.2"

fsevents@^2.3.3:
  version "2.3.3"

"string-width-cjs@npm:string-width@^4.2.0":
  name string-width-cjs
  version "4.2.3"

string-width@^4.1.0:
  version "4.2.3"

string-width@^5.0.1, string-width@^5.1.2:
  version "5.1.2"

style-mod@^4.1.0:
  version "4.1.3"
"""
YARN_4 = """\
# This file is generated by running "yarn install" inside your project.
# Manual changes might be lost - proceed with caution!

__metadata:
  version: 10
  cacheKey: 10c0

"@codemirror/view@npm:^6.0.0, @codemirror/view@npm:^6.43.0":
  version: 6.43.13
  resolution: "@codemirror/view@npm:6.43.13"
  dependencies:
    style-mod: "npm:^4.1.0"
  languageName: node
  linkType: hard

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  languageName: unknown
  linkType: soft

"codemirror@npm:^6.0.2":
  version: 6.0.2
  resolution: "codemirror@npm:6.0.2"

"fsevents@npm:^2.3.3":
  version: 2.3.3
  resolution: "fsevents@npm:2.3.3"
  conditions: os=darwin

"shared@workspace:*, shared@workspace:shared":
  version: 0.0.0-use.local
  resolution: "shared@workspace:shared"

"string-width-cjs@npm:string-width@^4.2.0, string-width@npm:^4.1.0":
  version: 4.2.3
  resolution: "string-width@npm:4.2.3"

"string-width@npm:^5.0.1, string-width@npm:^5.1.2":
  version: 5.1.2
  resolution: "string-width@npm:5.1.2"

"style-mod@npm:^4.1.0":
  version: 4.1.3
  resolution: "style-mod@npm:4.1.3"

"typescript@patch:typescript@npm%3A~5.9.3#optional!builtin<compat/typescript>":
  version: 5.9.3
  resolution: "typescript@patch:typescript@npm%3A5.9.3#optional!builtin<compat/typescript>::version=5.9.3&hash=5786d5"
"""


class InstallNoteTest(unittest.TestCase):
    LOCKS = {"mobile": YARN_1, "ledger": YARN_4}
    INSTALLS = {
        "mobile": "cd mobile && yarn install --frozen-lockfile",
        "ledger": "cd backend-cluster/ledger && yarn install --immutable",
    }
    # As locked: an alias, a name with two locked versions, a patched and a workspace package, and a
    # leftover of a removed package. `fsevents` is for macOS only, so it may be absent.
    CURRENT = {
        "@codemirror/view": "6.43.13",
        "codemirror": "6.0.2",
        "left-over": "1.0.0",
        "shared": "3.0.0",
        "string-width": "5.1.2",
        "string-width-cjs": "4.2.3",
        "style-mod": "4.1.3",
        "typescript": "5.9.3",
    }

    def notes(
        self, package: str, installed: dict[str, str] | None, code: int = 1, engines: str = ">=20.0.0"
    ) -> list[str]:
        """What a full run of PACKAGE prints after its tests exit CODE, with INSTALLED in its node_modules."""
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder) / changed.PACKAGES[package]
            home.mkdir(parents=True)
            direct = {"dependencies": {"codemirror": "^6.0.2"}, "devDependencies": {"string-width": "^5.0.1"}}
            (home / "package.json").write_text(json.dumps({"engines": {"node": engines}, **direct}))
            (home / "yarn.lock").write_text(self.LOCKS[package])
            for name, version in (installed or {}).items():
                at = home / "node_modules" / name
                at.mkdir(parents=True)
                (at / "package.json").write_text(json.dumps({"version": version}))
            with mock.patch.object(changed, "ROOT", Path(folder)):
                returned, lines = full_run(package, "v22.17.1", code)
        self.assertEqual(returned, code)
        return lines[1:]

    def test_a_failure_on_a_stale_install_ends_with_the_package_and_the_command(self) -> None:
        for package, install in self.INSTALLS.items():
            with self.subTest(package):
                (note,) = self.notes(package, {**self.CURRENT, "@codemirror/view": "6.43.6"})
                self.assertIn(": @codemirror/view 6.43.6 (locked: 6.43.13). ", note)
                self.assertIn(f"`{install}`", note)

    def test_a_pass_a_current_install_and_no_install_say_nothing(self) -> None:
        for package in self.LOCKS:
            for installed, code in (({"codemirror": "5.0.0"}, 0), (self.CURRENT, 1), (None, 1)):
                with self.subTest((package, installed, code)):
                    self.assertEqual(self.notes(package, installed, code), [])

    def test_a_missing_direct_dependency_counts_and_three_are_named(self) -> None:
        stale = {**self.CURRENT, "string-width": "4.0.0", "string-width-cjs": "4.0.0", "style-mod": "4.0.0"}
        del stale["codemirror"]
        for package in self.LOCKS:
            with self.subTest(package):
                (note,) = self.notes(package, {**self.CURRENT, "string-width": "4.0.0"})
                self.assertIn(": string-width 4.0.0 (locked: 4.2.3 or 5.1.2). ", note)
                (note,) = self.notes(package, {n: v for n, v in self.CURRENT.items() if n != "codemirror"})
                self.assertIn(": codemirror (not installed). ", note)
                (note,) = self.notes(package, stale)
                self.assertEqual(note.count("4.0.0"), 3)
                self.assertNotIn("not installed", note)
                self.assertIn(" and 1 more. ", note)

    def test_the_node_note_prints_as_well(self) -> None:
        install, node = self.notes("ledger", {**self.CURRENT, "codemirror": "6.0.1"}, engines="^22.23.4")
        self.assertIn("codemirror 6.0.1", install)
        self.assertIn("runs Node v22.17.1", node)

    def test_every_lockfile_is_in_a_format_this_reads(self) -> None:
        for home in changed.PACKAGES.values():
            lockfile = changed.ROOT / home / "yarn.lock"
            if lockfile.exists():
                manifest = json.loads((lockfile.parent / "package.json").read_text())
                direct = {**manifest["dependencies"], **manifest["devDependencies"]}
                self.assertEqual(direct.keys() - changed.locked_versions(lockfile.read_text()).keys(), set(), home)


class MakefileTest(unittest.TestCase):
    def test_the_whole_cli_suite_runs_through_here_and_so_under_the_lock(self) -> None:
        for target in ("test", "check-all"):
            with self.subTest(target):
                done = subprocess.run(["make", "-n", "-C", "cli", target], cwd=changed.ROOT, capture_output=True, text=True)
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertIn("scripts/test-changed.py cli --full", done.stdout)
                self.assertNotIn("pytest", done.stdout)


class FullNeededTest(unittest.TestCase):
    def needed(self, sha: str, code: int = 0, **env: str) -> bool:
        real = subprocess.run

        def run(argv, **kwargs):
            return subprocess.CompletedProcess(argv, code, sha + "\n", "") if argv[0] == "gh" else real(argv, **kwargs)

        with mock.patch.object(subprocess, "run", run), mock.patch.dict(os.environ, {"GITHUB_EVENT_NAME": "schedule", **env}):
            return full_needed.needed("ci-cli-full.yml", ["cli"])

    def test_only_an_unchanged_tree_since_the_last_pass_is_skipped(self) -> None:
        self.assertFalse(self.needed("HEAD"))
        self.assertTrue(self.needed(""))
        self.assertTrue(self.needed("0" * 40))
        self.assertTrue(self.needed("HEAD", code=1))
        self.assertTrue(self.needed("HEAD", GITHUB_EVENT_NAME="workflow_dispatch"))


if __name__ == "__main__":
    unittest.main()
