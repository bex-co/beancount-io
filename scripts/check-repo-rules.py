#!/usr/bin/env python3
"""Repo-wide rules that used to live only as prose in the root AGENTS.md.

Each failure message states the rule and the fix, so the message is the
instruction. Run from anywhere: `python3 scripts/check-repo-rules.py`.

1. Packages are independent: no JS/TS import or tsconfig path reaches into
   another package or outside the repository.
2. GPL containment: only backend-cluster/ledger may depend on or import
   `@rustledger/wasm`, and no rustledger bytes (`.wasm`, Rust source,
   `node_modules`) are tracked.
3. Scratch stays local: nothing is tracked under `.internal/` or `.tmp/`, and no
   tracked file links into `.internal/` (run evidence is never committed or cited).
4. ADR records: `docs/adrs/ADR<NNN>-<package>-<slug>.md`, numbers unique, one
   `- Status:` line holding Draft, Proposed, Done or Rejected, and the README
   index lists every record with the same status (and its counts add up).
5. CI inputs are fixed: actions are pinned to commit SHAs, every workflow
   declares its default token permissions, a checkout leaves no token behind, a
   downloaded archive is verified before it is unpacked, no job holding a write
   token runs npm code, and eas-cli is called by exact version.
6. Heading links resolve: a Markdown link to `#heading`, in the same file or
   another tracked one, names an anchor GitHub generates or an explicit `id`.
   The `.pm/` board is exempt: its closed items describe the tree of their day.
7. Installs are locked: every package.json has a lockfile beside it, and every
   yarn, npm, pnpm or bun install in a workflow, composite action or Dockerfile
   is frozen to it (`--frozen-lockfile`, `--immutable` or `npm ci`), global
   installs included. The only exceptions are the UNLOCKED_PACKAGES. No
   .yarnrc.yml turns off Yarn's own limits on what an install may run or fetch.
8. Agent tools are fixed: an MCP server that .mcp.json or .codex/config.toml
   starts from a package registry names an exact version.
9. Nothing in a file is invisible: a character that draws nothing or reorders the
   text around it (zero-width, bidi control, tag, variation selector, private
   use, control) is written as an escape, so review shows what runs. Spelling
   stays raw: ZWNJ inside a Persian word, and the joiners of an emoji. Tests and
   the `.pm/` boards may quote one, but never the long runs that hide a payload.
"""

from __future__ import annotations

import html
import json
import os
import re
import subprocess
import sys
import tomllib
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import unquote

REPO_ROOT = Path(__file__).resolve().parents[1]

PACKAGES = (
    "backend-cluster/backend-v2",
    "backend-cluster/ledger",
    "backend-cluster/idl",
    "dashboard",
    "mobile",
    "cli",
    "skills",
    "deploy",
)
JS_SUFFIXES = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
IMPORT_SPEC = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"\n]+)['"]""",
    re.MULTILINE,
)
GPL_PACKAGE = "@rustledger/wasm"
GPL_HOME = "backend-cluster/ledger"
ADR_DIR = "docs/adrs"
ADR_NAME = re.compile(r"^ADR(\d{3})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$")
ADR_PACKAGES = ("backend-cluster", "backend-v2", "cli", "dashboard", "deploy", "idl", "ledger", "mobile", "skills")
ADR_STATUSES = ("Draft", "Proposed", "Done", "Rejected")
WORKFLOW = re.compile(r"^\.github/workflows/[^/]+\.ya?ml$")
ACTION_REF = re.compile(r"\buses:\s*['\"]?([^\s'\"]+)")
PINNED_REF = re.compile(r"@[0-9a-f]{40}$|^docker://.+@sha256:[0-9a-f]{64}$")
CHECKOUT = re.compile(r"\buses:\s*['\"]?actions/checkout@")
STEP = re.compile(r"^\s*- ", re.MULTILINE)
NO_TOKEN_LEFT = re.compile(r"\bpersist-credentials:\s*['\"]?false\b")
JOB_KEY = re.compile(r"^  ([\w-]+):[ \t]*$", re.MULTILINE)
TOP_PERMISSIONS = re.compile(r"^permissions:(.*\n(?:[ \t]+.*\n)*)", re.MULTILINE)
JOB_PERMISSIONS = re.compile(r"^    permissions:(.*\n(?: {5,}.*\n)*)", re.MULTILINE)
WRITE_GRANT = re.compile(r":\s*write\b|\bwrite-all\b")
NPM_COMMAND = re.compile(r"(?<![\w./-])(npm|npx|yarn|pnpm|pnpx|bunx?|corepack)\s")
DOWNLOAD = re.compile(r"(?<![\w./-])(?:curl|wget)\s")
UNPACK = re.compile(r"(?<![\w./-])(?:tar|unzip)\s")
VERIFY = re.compile(r"\bsha256sum\s+(?:-c|--check)\b|\bshasum\s+-a\s*256\s+(?:-c|--check)\b|\bcosign\s+verify-blob\b")
EAS_CLI = re.compile(r"\beas-cli@([^\s'\"]+)")
LOCKFILES = ("yarn.lock", "package-lock.json", "pnpm-lock.yaml", "bun.lock", "bun.lockb")
# The idl CLIs are generated clients a developer runs from a checkout; no
# workflow or image installs them.
UNLOCKED_PACKAGES = (
    "backend-cluster/idl/backend-v2-admin-cli",
    "backend-cluster/idl/beancount-ledger-cli",
    "backend-cluster/idl/gitea-cli",
)
# The MCP servers a checkout starts for an agent, by the key that lists them.
AGENT_CONFIGS = {".mcp.json": "mcpServers", ".codex/config.toml": "mcp_servers"}
PACKAGE_RUNNERS = ("npx", "pnpx", "bunx", "uvx")
EXACT_PACKAGE = re.compile(r".(?:@|==)\d+\.\d+\.\d+(?:[-+.\w]*)$")
DOCKERFILE = re.compile(r"(?:^|/)(?:Dockerfile(?:\.[^/]+)?|[^/]+\.[Dd]ockerfile)$")
COMMAND_BREAK = re.compile(r"\n|&&|\|\||[;|]")
# A package manager in command position: a line, a 'run:' value or a RUN
# instruction, after any VAR=value, sudo, corepack or npx.
PACKAGE_MANAGER = re.compile(
    r"^\s*(?:-\s+)?(?:run:\s*(?:[|>][-+]?\s*)?|RUN\s+)?(?:\w+=\S*\s+|sudo\s+|corepack\s+|npx\s+)*"
    r"((?:npm|yarn|pnpm|bun)(?![\w.-]).*)"
)
FROZEN = ("--frozen-lockfile", "--immutable")
# What a .yarnrc.yml must not say, with what Yarn 4 does when it says nothing.
YARN_LOOSENED = (
    (re.compile(r"^enableScripts:\s*['\"]?true\b.*", re.MULTILINE), "runs no dependency's install scripts"),
    (re.compile(r"^npmMinimalAgeGate:\s*['\"]?0.*", re.MULTILINE), "waits a day before it takes a new release"),
    (re.compile(r"^approvedGitRepositories:[^*\n]*(?:\n[\s-][^*\n]*)*\*.*", re.MULTILINE), "fetches from no Git repository"),
)
HIDDEN = (
    "[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f-\\x9f\\xad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f"
    "\\u2028-\\u202e\\u2060-\\u206f\\u2800\\u3164\\ue000-\\uf8ff\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffb"
    "\\U0001bca0-\\U0001bca3\\U0001d173-\\U0001d17a\\U000e0000-\\U000e0fff\\U000f0000-\\U0010ffff]"
)
HIDDEN_CHARACTER = re.compile(HIDDEN)
HIDDEN_RUN = re.compile(HIDDEN + "{4,}")
EMOJI = "[\\u2190-\\u2bff\\U0001f000-\\U0001faff]"
# ZWNJ between two Arabic-script letters, ZWJ between two emoji (the first may
# carry its colour selector), and one such selector after a symbol or digit.
SPELLING = re.compile(
    "(?<=[\\u0600-\\u06ff])\\u200c(?=[\\u0600-\\u06ff])"
    f"|(?:(?<={EMOJI})|(?<={EMOJI}\\ufe0f))\\u200d(?={EMOJI})"
    f"|(?<=[^\\sa-zA-Z])(?<!{HIDDEN})\\ufe0f"
)
QUOTES_HIDDEN = re.compile(r"(?:^|/)(?:__tests__|tests|fixtures|\.pm)/|\.test\.[^/]+$")
BINARY = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".ttf", ".otf", ".woff", ".woff2", ".mp4", ".gz", ".zip")
LINK_TARGET = re.compile(r"\]\(\s*<?([^)\s>]+)")
MARKDOWN = (".md", ".mdx")
REPO_URL = re.compile(r"https://github\.com/bex-co/beancount-io(?:/blob/main/([^#]+))?/?(?=#)")
FRONT_MATTER = re.compile(r"\A---\n.*?\n---(?=\n|\Z)", re.DOTALL)
HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
FENCE = re.compile(r"^(?:[ \t>]|[-*+] |\d+[.)] )*(`{3,}|~{3,})(.*)$")
CODE_SPAN = re.compile(r"(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)")
ATX_HEADING = re.compile(r"^(?:[ >]{0,6}|[-*+] )#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
SETEXT_UNDERLINE = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
NOT_SETEXT_TEXT = re.compile(r"^\s*(?:$|[#>|]|[-*+] |\d+[.)] )")
EXPLICIT_ID = re.compile(r"<[a-zA-Z][^>]*?\s(?:id|name)=[\"']([^\"']+)")
# An inline link, a reference definition, or an HTML href that carries a #fragment.
HEADING_LINK = re.compile(
    r"\]\(\s*<?([^)\s>]*#[^)\s>]+)|^ {0,3}\[[^\]]+\]:\s*<?([^\s>]*#[^\s>]+)|\bhref=[\"']([^\"']*#[^\"']+)",
    re.MULTILINE,
)


def tracked_files(root: Path) -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=root,
        check=True,
        capture_output=True,
    ).stdout
    return sorted({os.fsdecode(p) for p in out.split(b"\0") if p})


def package_of(path: str) -> str | None:
    for package in sorted(PACKAGES, key=len, reverse=True):
        if path == package or path.startswith(package + "/"):
            return package
    return None


def strip_jsonc(text: str) -> str:
    """JSON with comments and trailing commas, as tsconfig allows, made strict."""
    out, i, n, in_str = [], 0, len(text), False
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
            out.append(c)
        elif text.startswith("//", i):
            while i < n and text[i] != "\n":
                i += 1
            continue
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        else:
            out.append(c)
        i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def escapes(source: str, target: str, own: str) -> str | None:
    """Where TARGET (relative to SOURCE's folder) lands, if outside package OWN."""
    landed = os.path.normpath(os.path.join(os.path.dirname(source), target))
    if landed == ".." or landed.startswith("../"):
        return "outside the repository"
    if package_of(landed) != own:
        return f"into {package_of(landed) or landed}"
    return None


def check_package_boundaries(root: Path, files: list[str], errors: list[str]) -> None:
    for path in files:
        own = package_of(path)
        if own is None or "/node_modules/" in path:
            continue
        name = os.path.basename(path)
        if path.endswith(JS_SUFFIXES):
            try:
                text = (root / path).read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for spec in IMPORT_SPEC.findall(text):
                if spec.startswith(".") and (where := escapes(path, spec, own)):
                    errors.append(
                        f"{path}: imports '{spec}' {where}. Packages are independent: copy what you need "
                        "into this package or go through the other package's published API (HTTP/OpenAPI client)."
                    )
        elif name.startswith(("tsconfig", "jsconfig")) and name.endswith(".json"):
            try:
                config = json.loads(strip_jsonc((root / path).read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
            targets: list[str] = []
            if isinstance(config.get("extends"), str):
                targets.append(config["extends"])
            targets += [r.get("path", "") for r in config.get("references", []) if isinstance(r, dict)]
            targets += [t for t in config.get("include", []) if isinstance(t, str)]
            for values in (config.get("compilerOptions", {}).get("paths") or {}).values():
                targets += [t for t in values if isinstance(t, str)]
            for target in targets:
                if target.startswith(".") and (where := escapes(path, target, own)):
                    errors.append(f"{path}: '{target}' reaches {where}. A package's tsconfig stays inside its package.")


def check_gpl_containment(root: Path, files: list[str], errors: list[str]) -> None:
    rule = (
        f"{GPL_PACKAGE} is GPL-3.0-only: only {GPL_HOME} (a private service image) may use it, "
        "and rustledger's bytes are never committed."
    )
    for path in files:
        if path.endswith(".wasm") or "/node_modules/" in f"/{path}" or (
            path.endswith(".rs") and "rustledger" in path.lower()
        ):
            errors.append(f"{path}: tracked rustledger/WASM/node_modules bytes. {rule}")
            continue
        if path.startswith(GPL_HOME + "/"):
            continue
        if os.path.basename(path) == "package.json":
            try:
                manifest = json.loads((root / path).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
                if GPL_PACKAGE in (manifest.get(section) or {}):
                    errors.append(f"{path}: lists {GPL_PACKAGE} in {section}. {rule}")
        elif path.endswith(JS_SUFFIXES):
            try:
                text = (root / path).read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            if any(spec == GPL_PACKAGE or spec.startswith(GPL_PACKAGE + "/") for spec in IMPORT_SPEC.findall(text)):
                errors.append(f"{path}: imports {GPL_PACKAGE}. {rule}")


def check_scratch(root: Path, files: list[str], errors: list[str]) -> None:
    for path in files:
        if path.startswith((".internal/", ".tmp/")):
            errors.append(
                f"{path}: scratch is tracked. Temporary files and run evidence live in the gitignored "
                ".internal/<job>/ and are never committed; record the few facts that matter in the task text."
            )
            continue
        if not path.endswith((".md", ".mdx", ".mdc")):
            continue
        try:
            text = (root / path).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for target in LINK_TARGET.findall(text):
            if ".internal/" in target:
                errors.append(
                    f"{path}: links to '{target}'. .internal/ is local scratch that no clone has; "
                    "write the facts (versions, date, result, how to reproduce) into the text instead."
                )


def check_adrs(root: Path, files: list[str], errors: list[str]) -> None:
    folder = root / ADR_DIR
    readme = folder / "README.md"
    if not any(path.startswith(ADR_DIR + "/") for path in files):
        return
    numbers: dict[str, str] = {}
    statuses: dict[str, str] = {}
    for path in files:
        if not path.startswith(ADR_DIR + "/") or path == f"{ADR_DIR}/README.md" or not path.endswith(".md"):
            continue
        name = os.path.basename(path)
        match = ADR_NAME.match(name)
        if not match or not match.group(2).startswith(ADR_PACKAGES):
            errors.append(
                f"{path}: ADR files are named ADR<NNN>-<package>-<slug>.md with <package> one of "
                f"{', '.join(ADR_PACKAGES)}."
            )
            continue
        number = match.group(1)
        if number in numbers:
            errors.append(
                f"{path}: ADR number {number} is already used by {numbers[number]}. Numbers are unique across "
                "packages; a new record takes the next number after the highest in docs/adrs/README.md."
            )
        numbers[number] = name
        lines = [line for line in (root / path).read_text(encoding="utf-8").splitlines() if line.startswith("- Status:")]
        value = lines[0].removeprefix("- Status:").strip() if lines else ""
        if len(lines) != 1 or value not in ADR_STATUSES:
            errors.append(
                f"{path}: needs exactly one '- Status: <{'|'.join(ADR_STATUSES)}>' line holding the value alone "
                "(dates and history go on a '- Status notes:' line). New records start as Draft."
            )
        statuses[name] = value
    if not readme.is_file():
        errors.append(f"{ADR_DIR}/README.md is missing; it indexes every ADR.")
        return
    index_text = readme.read_text(encoding="utf-8")
    rows = {
        m.group(1): m.group(2)
        for m in re.finditer(r"^\|\s*\[[^\]]*\]\(\./(ADR[^)#]+\.md)\)\s*\|\s*([A-Za-z]+)\s*\|", index_text, re.M)
    }
    for name, status in sorted(statuses.items()):
        if name not in rows:
            errors.append(f"{ADR_DIR}/README.md: no index row for {name}; add one with its status.")
        elif status and rows[name] != status:
            errors.append(f"{ADR_DIR}/README.md: {name} is '{status}' in the record but '{rows[name]}' in the index.")
    for name in sorted(set(rows) - set(statuses)):
        errors.append(f"{ADR_DIR}/README.md: index row points at {name}, which does not exist.")
    summary = re.search(
        r"Of the (\d+) ADRs, \*\*(\d+) are Done, (\d+) are Proposed, (\d+) are Draft, and (\d+) are Rejected\*\*",
        index_text,
    )
    if summary:
        counted = Counter(statuses.values())
        want = (len(statuses), counted["Done"], counted["Proposed"], counted["Draft"], counted["Rejected"])
        if tuple(int(g) for g in summary.groups()) != want:
            errors.append(
                f"{ADR_DIR}/README.md: the status summary says {summary.group(0)!r}; the records give "
                f"{want[0]} ADRs, {want[1]} Done, {want[2]} Proposed, {want[3]} Draft, {want[4]} Rejected."
            )


def workflow_jobs(text: str) -> dict[str, str]:
    """Each job's block of a workflow, by name."""
    _, _, body = text.partition("\njobs:")
    keys = list(JOB_KEY.finditer(body))
    ends = [key.start() for key in keys[1:]] + [len(body)]
    return {key.group(1): body[key.end() : end] for key, end in zip(keys, ends)}


def check_ci_inputs(root: Path, files: list[str], errors: list[str]) -> None:
    for path in files:
        is_workflow = bool(WORKFLOW.match(path))
        is_action = os.path.basename(path) in ("action.yml", "action.yaml")
        if not (is_workflow or is_action or path.endswith(".sh") or os.path.basename(path) == "package.json"):
            continue
        try:
            text = (root / path).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        # Drop comments, so prose neither triggers nor satisfies a rule.
        text = re.sub(r"(?:^|(?<=\s))#.*", "", text, flags=re.MULTILINE)
        for version in EAS_CLI.findall(text):
            if not re.fullmatch(r"\d+\.\d+\.\d+", version):
                errors.append(f"{path}: eas-cli@{version} floats. Call an exact version (eas-cli@16.32.0).")
        if is_workflow or is_action:
            for ref in ACTION_REF.findall(text):
                if not ref.startswith("./") and not PINNED_REF.search(ref):
                    errors.append(
                        f"{path}: '{ref}' is not pinned. Use the full commit SHA with the version in a comment "
                        "(owner/action@<40-hex sha> # v1.2.3); Dependabot moves both together."
                    )
            steps = [step.start() for step in STEP.finditer(text)] + [len(text)]
            for start, end in zip(steps, steps[1:]):
                if CHECKOUT.search(text, start, end) and not NO_TOKEN_LEFT.search(text, start, end):
                    line = text.count("\n", 0, CHECKOUT.search(text, start, end).start()) + 1
                    errors.append(
                        f"{path}:{line}: this checkout leaves the job's token in .git/config, where any later step can "
                        "read it. Add 'persist-credentials: false' under its 'with:'; a step that pushes brings its own."
                    )
        if not is_workflow:
            continue
        top = TOP_PERMISSIONS.search(text)
        if not top or "write-all" in top.group(1):
            errors.append(
                f"{path}: needs a top-level 'permissions:' block ('contents: read' unless it needs less). "
                "A job that must write declares that itself."
            )
        for job, block in workflow_jobs(text).items():
            granted = JOB_PERMISSIONS.search(block) or top
            npm = NPM_COMMAND.search(block)
            if npm and granted and WRITE_GRANT.search(granted.group(1)):
                errors.append(
                    f"{path}: job '{job}' runs {npm.group(1)} with a write token. Move the step that writes "
                    "to its own job, which runs no npm code."
                )
            for unpack in UNPACK.finditer(block):
                downloads = list(DOWNLOAD.finditer(block, 0, unpack.start()))
                if downloads and not VERIFY.search(block, downloads[-1].end(), unpack.start()):
                    errors.append(
                        f"{path}: job '{job}' unpacks a download it has not verified. Save it to a file and run "
                        "'sha256sum --check' (macOS: 'shasum -a 256 --check') against a pinned SHA-256 first."
                    )


def unfrozen_install(command: str) -> bool:
    """Whether one shell command installs packages without holding to a lockfile."""
    tool, _, rest = command.partition(" ")
    args = rest.split()
    subcommand = next((a for a in args if not a.startswith("-")), None)
    if tool == "npm":
        return subcommand in ("install", "i", "add")
    if subcommand in ("add", "global"):
        return True
    if subcommand in ("install", "i") or (tool == "yarn" and subcommand is None):
        return not any(a in FROZEN for a in args)
    return False


def check_locked_installs(root: Path, files: list[str], errors: list[str]) -> None:
    present = set(files)
    for path in files:
        if os.path.basename(path) != "package.json" or "node_modules/" in path:
            continue
        package = os.path.dirname(path)
        if package in UNLOCKED_PACKAGES or any(os.path.join(package, lock) in present for lock in LOCKFILES):
            continue
        errors.append(
            f"{path}: has no lockfile beside it, so every install resolves whatever versions are newest. "
            "Run the package's install and commit the lockfile it writes (yarn.lock for Yarn)."
        )
    for path in files:
        if os.path.basename(path) != ".yarnrc.yml":
            continue
        try:
            text = re.sub(r"(?:^|(?<=\s))#.*", "", (root / path).read_text(encoding="utf-8"), flags=re.MULTILINE)
        except OSError:
            continue
        for setting, default in YARN_LOOSENED:
            if found := setting.search(text):
                errors.append(
                    f"{path}: '{' '.join(found.group(0).split())}' drops a supply-chain limit: by default Yarn {default}. "
                    "Delete it, and allow the one package or repository that needs it instead (dependenciesMeta.<name>.built, "
                    "npmPreapprovedPackages, or its exact URL)."
                )
    for path in files:
        if not (WORKFLOW.match(path) or os.path.basename(path) in ("action.yml", "action.yaml") or DOCKERFILE.search(path)):
            continue
        try:
            text = (root / path).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        # Drop comments, then join continued lines so a command is one piece.
        text = re.sub(r"(?:^|(?<=\s))#.*", "", text, flags=re.MULTILINE).replace("\\\n", " ")
        for piece in COMMAND_BREAK.split(text):
            found = PACKAGE_MANAGER.search(piece)
            if not found:
                continue
            command = " ".join(found.group(1).split())
            if unfrozen_install(command):
                errors.append(
                    f"{path}: '{command}' installs without holding to a lockfile, so it resolves whatever versions "
                    "are newest. Install from the committed lockfile: 'yarn install --frozen-lockfile' (Yarn 1), "
                    "'yarn install --immutable' (Yarn 2+) or 'npm ci'."
                )


def check_agent_tools(root: Path, files: list[str], errors: list[str]) -> None:
    for path, key in AGENT_CONFIGS.items():
        if path not in files:
            continue
        try:
            text = (root / path).read_text(encoding="utf-8")
            config = tomllib.loads(text) if path.endswith(".toml") else json.loads(text)
        except (OSError, ValueError) as error:
            errors.append(f"{path}: cannot be read ({error}), so its servers' versions are unchecked.")
            continue
        for name, server in config.get(key, {}).items():
            if os.path.basename(server.get("command", "")) not in PACKAGE_RUNNERS:
                continue
            package = next((arg for arg in server.get("args", []) if not arg.startswith("-")), "")
            if not EXACT_PACKAGE.search(package):
                errors.append(
                    f"{path}: server '{name}' runs '{package}', which floats: every session downloads and runs "
                    "whatever was published last, with the developer's own access. Name an exact version (pkg@1.2.3)."
                )


def check_hidden_characters(root: Path, files: list[str], errors: list[str]) -> None:
    for path in files:
        if path.lower().endswith(BINARY):
            continue
        try:
            data = (root / path).read_bytes()
        except OSError:  # A deleted file or a link to a directory.
            continue
        text = data.decode("utf-8", errors="ignore")
        # Almost no file holds one, and the set of its characters is quick to search.
        if not HIDDEN_CHARACTER.search("".join(set(text))):
            continue
        for number, line in enumerate(text.split("\n"), 1):
            if QUOTES_HIDDEN.search(path):
                found = "".join(HIDDEN_RUN.findall(line))
            else:
                found = "".join(HIDDEN_CHARACTER.findall(SPELLING.sub("", line)))
            if found:
                names = ", ".join(f"U+{ord(c):04X}" for c in sorted(set(found))[:5])
                errors.append(
                    f"{path}:{number}: holds {len(found)} invisible character(s) ({names}), so a reviewer cannot see what "
                    "the line does. Write each as an escape (\\u2066), name it in prose (U+2066), or delete it."
                )


def blank(match: re.Match[str]) -> str:
    """The match as spaces, so line numbers after it still hold."""
    return re.sub(r"[^\n]", " ", match.group(0))


def markdown_prose(text: str) -> str:
    """Markdown with front matter, fenced code and comments blanked, line for line."""
    lines: list[str] = []
    fence = ""
    for line in FRONT_MATTER.sub(blank, text).split("\n"):
        mark = FENCE.match(line)
        if fence:
            if mark and mark.group(1).startswith(fence) and not mark.group(2).strip():
                fence = ""
            lines.append("")
        elif mark and not (mark.group(1)[0] == "`" and "`" in mark.group(2)):
            fence = mark.group(1)
            lines.append("")
        else:
            lines.append(line)
    return HTML_COMMENT.sub(blank, "\n".join(lines))


def rendered(text: str) -> str:
    """What a heading's Markdown displays, outside code spans. (Slugs drop `*` and `~` anyway.)"""
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"(?<![\w\\])(_{1,3})(?=\S)(.+?)(?<=[^\s\\])\1(?!\w)", r"\2", text)
    return html.unescape(text)


def heading_slug(heading: str) -> str:
    """GitHub's anchor for a heading: lower case, spaces to hyphens, punctuation and emoji dropped."""
    text, end = "", 0
    for span in CODE_SPAN.finditer(heading):
        text += rendered(heading[end : span.start()]) + span.group(2)
        end = span.end()
    text += rendered(heading[end:])
    return "".join(
        "-" if c == " " else c
        for c in text.strip().lower()
        if c in " -" or unicodedata.category(c)[0] in "LMN" or unicodedata.category(c) == "Pc"
    )


def markdown_anchors(prose: str) -> set[str]:
    """Every fragment a link may name: heading slugs, numbered when repeated, and explicit ids."""
    anchors: set[str] = set()
    repeats: Counter[str] = Counter()
    previous = ""
    for line in prose.split("\n"):
        heading = None
        if atx := ATX_HEADING.match(line):
            heading = atx.group(1)
        elif SETEXT_UNDERLINE.match(line) and not NOT_SETEXT_TEXT.match(previous):
            heading = previous
        if heading is not None:
            slug = anchor = heading_slug(heading)
            while anchor in anchors:
                repeats[slug] += 1
                anchor = f"{slug}-{repeats[slug]}"
            anchors.add(anchor)
        previous = line
    return anchors | {value.lower() for value in EXPLICIT_ID.findall(CODE_SPAN.sub(blank, prose))}


def check_heading_links(root: Path, files: list[str], errors: list[str]) -> None:
    prose: dict[str, str] = {}
    for path in files:
        if path.endswith(MARKDOWN):
            try:
                prose[path] = markdown_prose((root / path).read_text(encoding="utf-8", errors="ignore"))
            except OSError:
                continue
    anchors: dict[str, set[str]] = {}
    for path, text in prose.items():
        if path.startswith(".pm/"):
            continue
        text = CODE_SPAN.sub(blank, text)
        for match in HEADING_LINK.finditer(text):
            link = match.group(1) or match.group(2) or match.group(3)
            target, _, fragment = REPO_URL.sub(lambda m: "/" + (m.group(1) or "README.md"), link).partition("#")
            if re.match(r"[a-zA-Z][a-zA-Z0-9+.-]*:|//", target):
                continue
            target = unquote(target)
            if target.startswith("/"):
                target = os.path.normpath(target.lstrip("/"))
            elif target:
                target = os.path.normpath(os.path.join(os.path.dirname(path), target))
            else:
                target = path
            if target not in prose:  # Not Markdown, or a missing file, which the packages' path checks report.
                continue
            if target not in anchors:
                anchors[target] = markdown_anchors(prose[target])
            if unquote(fragment).lower() not in anchors[target] | {"top"}:
                line = text.count("\n", 0, match.start()) + 1
                errors.append(
                    f"{path}:{line}: links to '{link}', but {target} has no such heading or id. "
                    "Retarget the link to the heading's current anchor, or to where the content moved."
                )


CHECKS = (
    check_package_boundaries,
    check_gpl_containment,
    check_scratch,
    check_adrs,
    check_ci_inputs,
    check_heading_links,
    check_locked_installs,
    check_agent_tools,
    check_hidden_characters,
)


def run(root: Path = REPO_ROOT) -> list[str]:
    files = tracked_files(root)
    errors: list[str] = []
    for check in CHECKS:
        check(root, files, errors)
    return errors


def main() -> int:
    errors = run()
    for error in errors:
        print(f"FAIL: {error}", file=sys.stderr)
    if errors:
        return 1
    print(
        "OK: package boundaries, GPL containment, scratch, ADR index, CI inputs, heading links, locked installs, "
        "agent tools, hidden characters"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
