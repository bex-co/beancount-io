#!/usr/bin/env python3
"""Tests for scripts/check-repo-rules.py: every rule passes a clean tree and bites on a violation."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("check_repo_rules", Path(__file__).with_name("check-repo-rules.py"))
rules = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rules)

ADR_README = """# ADRs

Status as of **2026-01-01**. Of the 2 ADRs, **1 are Done, 1 are Proposed, 0 are Draft, and 0 are Rejected**.

| ADR | Status | Evidence |
| --- | --- | --- |
| [001 · One](./ADR001-cli-one.md) | Done | x |
| [002 · Two](./ADR002-dashboard-two.md) | Proposed | y |
"""

SHA = "0123456789abcdef0123456789abcdef01234567"
WORKFLOW = f"""name: CI
on: push

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      # A comment may say uses: actions/checkout@v4, npx eas-cli@16 or yarn install.
      - uses: actions/checkout@{SHA} # v4.4.0
        with:
          persist-credentials: false
      - uses: actions/setup-node@{SHA} # v7.2.0
        with:
          cache: yarn
      - run: yarn install --frozen-lockfile
      - run: npm test
      - name: Tool
        run: |
          curl -sSfL -o tool.tar.gz "https://example.com/tool.tar.gz"
          echo "$TOOL_SHA256  tool.tar.gz" | sha256sum --check
          tar -xzf tool.tar.gz
      - run: npx eas-cli@16.32.0 build
  reuse:
    uses: ./.github/workflows/other.yml
  tag:
    needs: build
    permissions:
      contents: write
    steps:
      - run: gh release create v1
"""
WORKFLOW_PATH = ".github/workflows/ci.yml"
DOCKERFILE = """FROM node:22-alpine
RUN apk add --no-cache git yarn
COPY package.json yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile && \\
    yarn cache clean
CMD ["yarn", "start"]
"""
DOCKERFILE_PATH = "backend-cluster/backend-v2/Dockerfile"
CLAWHUB_PATH = ".github/workflows/publish-clawhub.yml"
CLAWHUB = """name: Publish
on: workflow_dispatch

permissions:
  contents: read

jobs:
  publish:
    steps:
      - name: Install the ClawHub CLI from its lockfile
        working-directory: scripts/skills/clawhub
        run: |
          npm ci --ignore-scripts
          echo "$PWD/node_modules/.bin" >> "$GITHUB_PATH"
"""

CLEAN = {
    WORKFLOW_PATH: WORKFLOW,
    "cli/action/action.yml": f"runs:\n  steps:\n    - uses: astral-sh/setup-uv@{SHA} # v9.0.0\n",
    "mobile/deploy.sh": "npx eas-cli@16.32.0 update\n",
    "dashboard/src/a.ts": "import { b } from './b';\nimport x from '@/thing';\n",
    "dashboard/src/b.ts": "export const b = 1;\n",
    "dashboard/tsconfig.json": '{\n  // comment\n  "compilerOptions": {"paths": {"@/*": ["./src/*"]}},\n  "include": ["src"],\n}\n',
    "backend-cluster/ledger/package.json": json.dumps({"dependencies": {"@rustledger/wasm": "1.0.0"}}),
    "backend-cluster/ledger/yarn.lock": "",
    "backend-cluster/ledger/src/engine.ts": "import wasm from '@rustledger/wasm';\n",
    "backend-cluster/backend-v2/package.json": json.dumps({"dependencies": {"express": "5"}}),
    "backend-cluster/backend-v2/yarn.lock": "",
    "dashboard/.yarnrc.yml": "# enableScripts: true\nenableStrictSsl: true\napprovedGitRepositories:\n  - https://github.com/a/b.git\nsupportedArchitectures:\n  os: ['*']\n",
    DOCKERFILE_PATH: DOCKERFILE,
    "backend-cluster/idl/gitea-cli/package.json": json.dumps({"dependencies": {"commander": "12"}}),
    CLAWHUB_PATH: CLAWHUB,
    "scripts/skills/clawhub/package.json": json.dumps({"dependencies": {"clawhub": "0.23.3"}}),
    "scripts/skills/clawhub/package-lock.json": "{}",
    ".mcp.json": json.dumps({"mcpServers": {"web": {"command": "npx", "args": ["-y", "@scope/tool@1.2.3", "--flag"]}}}),
    ".codex/config.toml": '[mcp_servers.web]\ncommand = "npx"\nargs = [\n  "-y",\n  "@scope/tool@1.2.3",\n]\n',
    "docs/guide.md": "See [the doc](./other.md) and `.internal/qa-2026/` for scratch.\n",
    "docs/adrs/README.md": ADR_README,
    "docs/adrs/ADR001-cli-one.md": "# One\n\n- Status: Done\n- Status notes: shipped\n",
    "docs/adrs/ADR002-dashboard-two.md": "# Two\n\n- Status: Proposed\n",
}


class RepoRulesTest(unittest.TestCase):
    def repo(self, files: dict[str, str]) -> Path:
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for path, text in files.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_text(text)
        subprocess.run(["git", "init", "-q"], cwd=root, check=True)
        return root

    def assertFails(self, errors: list[str], fragment: str) -> None:
        self.assertTrue(any(fragment in e for e in errors), f"expected {fragment!r} in {errors}")

    def test_clean_tree_passes(self) -> None:
        self.assertEqual(rules.run(self.repo(CLEAN)), [])

    def test_cross_package_import_fails(self) -> None:
        files = dict(CLEAN, **{"dashboard/src/c.ts": "import { x } from '../../mobile/src/x';\n"})
        self.assertFails(rules.run(self.repo(files)), "into mobile")

    def test_require_outside_repo_fails(self) -> None:
        files = dict(CLEAN, **{"cli/scripts/x.js": "const y = require('../../../elsewhere');\n"})
        self.assertFails(rules.run(self.repo(files)), "outside the repository")

    def test_tsconfig_path_into_another_package_fails(self) -> None:
        files = dict(CLEAN, **{"dashboard/tsconfig.json": '{"compilerOptions": {"paths": {"@be/*": ["../backend-cluster/backend-v2/src/*"]}}}'})
        self.assertFails(rules.run(self.repo(files)), "tsconfig stays inside its package")

    def test_gpl_dependency_outside_ledger_fails(self) -> None:
        files = dict(CLEAN, **{"backend-cluster/backend-v2/package.json": json.dumps({"devDependencies": {"@rustledger/wasm": "1"}})})
        self.assertFails(rules.run(self.repo(files)), "lists @rustledger/wasm in devDependencies")

    def test_gpl_import_outside_ledger_fails(self) -> None:
        files = dict(CLEAN, **{"dashboard/src/engine.ts": "const m = await import('@rustledger/wasm/pkg');\n"})
        self.assertFails(rules.run(self.repo(files)), "imports @rustledger/wasm")

    def test_tracked_wasm_fails(self) -> None:
        files = dict(CLEAN, **{"backend-cluster/ledger/vendor/engine.wasm": "\0asm"})
        self.assertFails(rules.run(self.repo(files)), "tracked rustledger/WASM")

    def test_tracked_scratch_fails(self) -> None:
        root = self.repo(CLEAN)
        (root / ".internal").mkdir()
        (root / ".internal/run.log").write_text("x")
        subprocess.run(["git", "add", "-f", ".internal/run.log"], cwd=root, check=True)
        self.assertFails(rules.run(root), "scratch is tracked")

    def test_link_into_internal_fails(self) -> None:
        files = dict(CLEAN, **{"cli/docs/RELEASE.md": "Evidence: [log](../../.internal/release-2026/log.txt)\n"})
        self.assertFails(rules.run(self.repo(files)), "links to '../../.internal/release-2026/log.txt'")

    def test_adr_name_fails(self) -> None:
        files = dict(CLEAN, **{"docs/adrs/ADR3-thing.md": "- Status: Draft\n"})
        self.assertFails(rules.run(self.repo(files)), "ADR<NNN>-<package>-<slug>.md")

    def test_adr_duplicate_number_fails(self) -> None:
        files = dict(CLEAN, **{"docs/adrs/ADR002-cli-again.md": "- Status: Draft\n"})
        self.assertFails(rules.run(self.repo(files)), "ADR number 002 is already used")

    def test_adr_bad_status_fails(self) -> None:
        files = dict(CLEAN, **{"docs/adrs/ADR002-dashboard-two.md": "- Status: Accepted (2026-01-02)\n"})
        self.assertFails(rules.run(self.repo(files)), "exactly one '- Status:")

    def test_adr_missing_index_row_fails(self) -> None:
        files = dict(CLEAN, **{"docs/adrs/ADR003-mobile-three.md": "- Status: Draft\n"})
        errors = rules.run(self.repo(files))
        self.assertFails(errors, "no index row for ADR003-mobile-three.md")
        self.assertFails(errors, "the status summary says")

    def test_adr_index_status_mismatch_fails(self) -> None:
        files = dict(CLEAN, **{"docs/adrs/ADR001-cli-one.md": "- Status: Rejected\n"})
        self.assertFails(rules.run(self.repo(files)), "is 'Rejected' in the record but 'Done' in the index")

    def assertWorkflowFails(self, old: str, new: str, fragment: str) -> None:
        self.assertEqual(WORKFLOW.count(old), 1)
        errors = rules.run(self.repo(dict(CLEAN, **{WORKFLOW_PATH: WORKFLOW.replace(old, new)})))
        self.assertFails(errors, fragment)
        self.assertEqual(len(errors), 1, errors)

    def test_tag_pinned_action_fails(self) -> None:
        for ref in ("v4", "main", SHA[:12]):
            self.assertWorkflowFails(f"checkout@{SHA} # v4.4.0", f"checkout@{ref}", f"'actions/checkout@{ref}' is not pinned")

    def test_tag_pinned_action_in_composite_action_fails(self) -> None:
        files = dict(CLEAN, **{"cli/action/action.yml": "runs:\n  steps:\n    - uses: astral-sh/setup-uv@v9\n"})
        self.assertFails(rules.run(self.repo(files)), "cli/action/action.yml: 'astral-sh/setup-uv@v9' is not pinned")

    def test_missing_permissions_fails(self) -> None:
        # The tag job's own block does not stand in for the workflow's.
        self.assertWorkflowFails("\npermissions:\n  contents: read\n", "", "needs a top-level 'permissions:' block")
        self.assertWorkflowFails("\npermissions:\n  contents: read\n", "\n# permissions: {}\n", "needs a top-level")

    def test_write_token_with_npm_code_fails(self) -> None:
        self.assertWorkflowFails("gh release create v1", "npx release-tool", "job 'tag' runs npx with a write token")
        self.assertWorkflowFails(
            "\npermissions:\n  contents: read\n", "\npermissions:\n  contents: write\n", "job 'build' runs yarn with a write token"
        )

    def test_unverified_download_fails(self) -> None:
        check = '          echo "$TOOL_SHA256  tool.tar.gz" | sha256sum --check\n'
        unpack = "          tar -xzf tool.tar.gz\n"
        self.assertWorkflowFails(check, "", "job 'build' unpacks a download it has not verified")
        self.assertWorkflowFails(check + unpack, unpack + check, "has not verified")
        self.assertWorkflowFails(check + unpack, "          curl -sSfL https://example.com/x.tgz | tar -xz\n", "has not verified")

    def test_floating_eas_cli_fails(self) -> None:
        self.assertWorkflowFails("npx eas-cli@16.32.0", "npx eas-cli@16", "eas-cli@16 floats")
        files = dict(CLEAN, **{"mobile/deploy.sh": 'EAS_CLI="eas-cli@latest"\n'})
        self.assertFails(rules.run(self.repo(files)), "mobile/deploy.sh: eas-cli@latest floats")

    def test_checkout_that_keeps_its_token_fails(self) -> None:
        kept = "leaves the job's token in .git/config"
        self.assertWorkflowFails("          persist-credentials: false\n", "          fetch-depth: 0\n", f"{WORKFLOW_PATH}:12: this checkout {kept}")
        self.assertWorkflowFails("persist-credentials: false", "persist-credentials: true", kept)
        # The next step's setting is not this one's, and a name may come first.
        named = f"- name: Code\n        uses: actions/checkout@{SHA}\n      - uses: actions/checkout@{SHA}"
        self.assertWorkflowFails(f"- uses: actions/checkout@{SHA}", named, f"{WORKFLOW_PATH}:13: this checkout {kept}")

    def test_loosened_yarn_settings_fail(self) -> None:
        path = "dashboard/.yarnrc.yml"
        for setting in ("enableScripts: true", "npmMinimalAgeGate: 0", "npmMinimalAgeGate: '0d'", 'approvedGitRepositories: ["**"]',
                        'approvedGitRepositories:\n  - https://github.com/a/b.git\n  - "**"', "approvedGitRepositories:\n- 'https://*/**'"):
            with self.subTest(setting=setting):
                errors = rules.run(self.repo(dict(CLEAN, **{path: f"nodeLinker: node-modules\n{setting}\nhttpTimeout: 1\n"})))
                self.assertFails(errors, f"{path}: '{' '.join(setting.split())}' drops a supply-chain limit")
                self.assertEqual(len(errors), 1, errors)

    def test_floating_agent_tool_fails(self) -> None:
        for path in (".mcp.json", ".codex/config.toml"):
            for floating in ("@scope/tool@latest", "@scope/tool@1", "@scope/tool"):
                with self.subTest(path=path, floating=floating):
                    files = dict(CLEAN, **{path: CLEAN[path].replace("@scope/tool@1.2.3", floating)})
                    self.assertFails(rules.run(self.repo(files)), f"{path}: server 'web' runs '{floating}', which floats")
        remote = json.dumps({"mcpServers": {"api": {"type": "http", "url": "https://example.com/mcp"}}})
        self.assertEqual(rules.run(self.repo(dict(CLEAN, **{".mcp.json": remote}))), [])
        self.assertFails(rules.run(self.repo(dict(CLEAN, **{".mcp.json": "{"}))), ".mcp.json: cannot be read")

    def test_hidden_character_fails(self) -> None:
        for code in (0x202E, 0x2066, 0x200B, 0x200C, 0x200D, 0xFEFF, 0xAD, 0x3164, 0xFE0F, 0xE000, 0xE0041, 0xE0101, 0x1B, 0):
            for path in ("dashboard/src/c.ts", "docs/AGENTS.md", ".github/workflows/ci.yml"):
                with self.subTest(code=hex(code), path=path):
                    files = dict(CLEAN, **{path: CLEAN.get(path, "") + f"# one\n# is{chr(code)}admin\n"})
                    self.assertFails(rules.run(self.repo(files)), f"holds 1 invisible character(s) (U+{code:04X})")
        files = dict(CLEAN, **{"dashboard/src/c.ts": "one\n\u2067two\u2069\n"})
        self.assertFails(rules.run(self.repo(files)), "dashboard/src/c.ts:2: holds 2 invisible character(s) (U+2067, U+2069)")

    def test_spelling_is_not_hidden(self) -> None:
        persian, family, warning = "\u062e\u0627\u0646\u0647\u200c\u0647\u0627", "\U0001f469\u200d\U0001f4bb", "\u26a0\ufe0f"
        heart = "\u2764\ufe0f\u200d\U0001f525"
        text = f"'{persian}' '{family}' '{warning} no' '{heart}' '1\ufe0f\u20e3' '\\u202e' \t\r\n"
        self.assertEqual(rules.run(self.repo(dict(CLEAN, **{"mobile/src/fa.ts": text}))), [])

    def test_hidden_payload_fails_even_where_one_may_be_quoted(self) -> None:
        for path in ("mobile/src/__tests__/a.ts", "cli/tests/test_a.py", "dashboard/src/a.test.ts", ".pm/w1/001.md"):
            with self.subTest(path=path):
                self.assertEqual(rules.run(self.repo(dict(CLEAN, **{path: "x\u2066\u2068\u2069y\n"}))), [])
                errors = rules.run(self.repo(dict(CLEAN, **{path: "x" + "\ufe01\U000e0120" * 2 + "y\n"})))
                self.assertFails(errors, f"{path}:1: holds 4 invisible character(s)")

    def test_package_without_lockfile_fails(self) -> None:
        files = {k: v for k, v in CLEAN.items() if k != "backend-cluster/backend-v2/yarn.lock"}
        errors = rules.run(self.repo(files))
        self.assertFails(errors, "backend-cluster/backend-v2/package.json: has no lockfile beside it")
        self.assertEqual(len(errors), 1, errors)
        files = dict(CLEAN, **{"backend-cluster/idl/new-cli/package.json": "{}"})
        self.assertFails(rules.run(self.repo(files)), "idl/new-cli/package.json: has no lockfile")

    def test_unfrozen_install_fails(self) -> None:
        frozen = "yarn install --frozen-lockfile"
        for command in ("yarn install", "yarn", "yarn --silent", "yarn add left-pad --frozen-lockfile", "yarn global add x",
                        "npm install", "npm i --no-audit", "npm install --global tool@1", "npm i -g tool@1", "pnpm install", "bun i",
                        "cd sub && CI=1 npx yarn install --prefer-offline"):
            self.assertWorkflowFails(frozen, command, "installs without holding to a lockfile")
        for command in ("yarn install --immutable", "npm ci", "pnpm install --frozen-lockfile", "yarn test", "npx tsc"):
            errors = rules.run(self.repo(dict(CLEAN, **{WORKFLOW_PATH: WORKFLOW.replace(frozen, command)})))
            self.assertEqual(errors, [], command)

    def test_unfrozen_install_in_dockerfile_fails(self) -> None:
        # A continued line is one command: the flag after the break still counts.
        for old, new in (("yarn install --frozen-lockfile", "yarn install"), (" --frozen-lockfile", " \\\n    --network-timeout 1")):
            files = dict(CLEAN, **{DOCKERFILE_PATH: DOCKERFILE.replace(old, new)})
            self.assertFails(rules.run(self.repo(files)), f"{DOCKERFILE_PATH}: 'yarn install")
        continued = DOCKERFILE.replace(" --frozen-lockfile", " \\\n    --frozen-lockfile")
        self.assertEqual(rules.run(self.repo(dict(CLEAN, **{DOCKERFILE_PATH: continued}))), [])

    def test_global_install_fails_in_every_workflow(self) -> None:
        # No workflow is exempt: the ClawHub publisher installs from its own lockfile too.
        for command in ('npm install --global "clawhub@0.23.3"', "npm i -g clawhub@0.23.3", "npm -g install clawhub"):
            errors = rules.run(self.repo(dict(CLEAN, **{CLAWHUB_PATH: CLAWHUB.replace("npm ci --ignore-scripts", command)})))
            self.assertFails(errors, f"{CLAWHUB_PATH}: '{command}' installs without holding to a lockfile")
            self.assertEqual(len(errors), 1, errors)

    def heading_errors(self, files: dict[str, str]) -> list[str]:
        return rules.run(self.repo(dict(CLEAN, **files)))

    def test_renamed_heading_fails(self) -> None:
        files = {
            "cli/docs/USE.md": "# Use\n\nSee [licenses](../../docs/other.md#old-name).\n",
            "docs/other.md": "# Other\n\n## Old name\n",
        }
        self.assertEqual(self.heading_errors(files), [])
        files["docs/other.md"] = "# Other\n\n## New name\n"
        errors = self.heading_errors(files)
        self.assertEqual(len(errors), 1, errors)
        self.assertFails(errors, "cli/docs/USE.md:3: links to '../../docs/other.md#old-name', but docs/other.md has no")

    def test_same_file_heading_link(self) -> None:
        page = "---\nname: x\n---\n# Page\n\n[a](#the-end-w1004)\n\n## The end (w1/004)\n"
        self.assertEqual(self.heading_errors({"docs/page.md": page}), [])
        errors = self.heading_errors({"docs/page.md": page.replace("(w1/004)", "(w1-x/004)")})
        self.assertFails(errors, "docs/page.md:6: links to '#the-end-w1004'")

    def test_every_link_form_is_checked(self) -> None:
        for link in (
            "[a](<other.md#gone>)",
            '[a](other.md#gone "title")',
            "[a]: ./other.md#gone",
            '<a href="other.md#gone">a</a>',
            "[a](/docs/other.md#gone)",
            "[a](https://github.com/bex-co/beancount-io/blob/main/docs/other.md#gone)",
        ):
            with self.subTest(link):
                files = {"docs/page.md": link + "\n", "docs/other.md": "# Other\n"}
                self.assertFails(self.heading_errors(files), "but docs/other.md has no such heading")
                files["docs/other.md"] = "# Gone\n"
                self.assertEqual(self.heading_errors(files), [])

    def test_other_sites_and_code_are_not_heading_links(self) -> None:
        page = "[a](https://example.com/x.md#gone) `[b](#gone)`\n\n```md\n[c](#gone)\n```\n\n<!-- [d](#gone) -->\n"
        self.assertEqual(self.heading_errors({"docs/page.md": page}), [])

    def test_duplicate_headings_are_numbered(self) -> None:
        page = "# Fix\n\n# Fix\n\n# Fix\n\n[a](#fix) [b](#fix-1) [c](#fix-2)\n"
        self.assertEqual(self.heading_errors({"docs/page.md": page}), [])
        errors = self.heading_errors({"docs/page.md": page + "[d](#fix-3)\n"})
        self.assertEqual(len(errors), 1, errors)
        self.assertFails(errors, "'#fix-3'")

    def test_heading_slugs(self) -> None:
        for heading, slug in {
            "## The `bea add_price --no-cache` command": "the-bea-add_price---no-cache-command",
            "## `__init__` and `<path>`": "__init__-and-path",
            "## snake_case, _emphasis_ and __strong__": "snake_case-emphasis-and-strong",
            "## A [link](https://example.com/x) & **bold** ##": "a-link--bold",
            "## \U0001f680 Launch": "-launch",
            "## Launch \U0001f680": "launch-",
            "## 2026-11-15 \u2014 Caf\u00e9": "2026-11-15--caf\u00e9",
            "## \u8bb0\u8d26 101": "\u8bb0\u8d26-101",
            "Setext\n------": "setext",
        }.items():
            with self.subTest(heading):
                self.assertEqual(rules.markdown_anchors(heading), {slug})

    def test_explicit_ids_are_anchors(self) -> None:
        page = '<a id="old-name"></a>\n\n## New name\n\n[a](#old-name)\n'
        self.assertEqual(self.heading_errors({"docs/page.md": page}), [])
        in_code = page.replace('<a id="old-name"></a>', '`<a id="old-name"></a>`')
        self.assertFails(self.heading_errors({"docs/page.md": in_code}), "'#old-name'")

    def test_heading_inside_a_code_fence_is_no_anchor(self) -> None:
        for fenced in ("```sh\n# Install\n```", "~~~\n```\n# Install\n~~~", "````md\n```\n# Install\n```\n````"):
            with self.subTest(fenced):
                page = f"[a](#install)\n\n{fenced}\n"
                self.assertFails(self.heading_errors({"docs/page.md": page}), "'#install'")
                self.assertEqual(self.heading_errors({"docs/page.md": page + "\n# Install\n"}), [])

    def test_board_is_exempt_from_heading_links(self) -> None:
        self.assertEqual(self.heading_errors({".pm/w1/001.md": "[a](#gone) [b](../../docs/guide.md#gone)\n"}), [])
        # A link into the board is still checked.
        files = {".pm/README.md": "# Board\n", "docs/page.md": "[a](../.pm/README.md#gone)\n"}
        self.assertFails(self.heading_errors(files), "but .pm/README.md has no such heading")


if __name__ == "__main__":
    unittest.main(verbosity=1)
