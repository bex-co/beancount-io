"""Every documented `bea` invocation runs in CI with its expected outcome.

A fenced block tagged ```bash is runnable in order within its document; a
block tagged ```bash norun is illustrative and must carry a `#` comment
saying why (needs credentials, a browser, or network). Each runnable fence
runs as a Bash script (`-e -o pipefail`, so a failing `bea` before `| jq`
still fails) in a temporary directory with `bea` on PATH. Lines that are not
commands (expected output, transcripts) are skipped; results the docs state
("leaves 987.50 USD in checking") are asserted in each plan's `expect`, and a
`$ `-prompted transcript must have its shown output asserted there too. A plan
names a fence by text only that fence holds, so adding or removing an example
leaves every other one's expectations where they were.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import NamedTemporaryFile

import pytest

CLI_DIR = Path(__file__).resolve().parents[1]
DOCS = {
    "README.md": CLI_DIR / "README.md",
    "USAGE.md": CLI_DIR / "docs" / "USAGE.md",
    "IMPORTING.md": CLI_DIR / "docs" / "IMPORTING.md",
    "TUTORIAL.md": CLI_DIR / "docs" / "TUTORIAL.md",
}

# First tokens a runnable fence may execute. Anything else is expected output
# or a transcript and is skipped; a runnable fence that keeps no command fails.
COMMANDS = frozenset({"bea", "cd", "cat", "export", "unset", "mkdir", "touch", "cp", "mv", "printf", "echo"})

HEREDOC = re.compile(r"<<-?\s*'?(?P<tag>[A-Za-z0-9_]+)'?")


@dataclass
class Fence:
    doc: str
    index: int
    line: int
    runnable: bool
    body: str


@dataclass
class DocPlan:
    mode: str = "sequential"  # or "isolated": fresh directory and setup per fence
    setup: list[str] = field(default_factory=list)
    # The rest name a fence by text that no other runnable fence of the document holds.
    setup_skip: frozenset[str] = frozenset()
    # Isolated mode: a fence whose prose describes another ledger gets that one.
    fence_setup: dict[str, list[str]] = field(default_factory=dict)
    expect: dict[str, tuple[int, list[str]]] = field(default_factory=dict)

    def skips_setup(self, fence: Fence) -> bool:
        return any(text in fence.body for text in self.setup_skip)

    def setup_for(self, fence: Fence, default: list[str]) -> list[str]:
        return next((lines for text, lines in self.fence_setup.items() if text in fence.body), default)

    def expected(self, fence: Fence) -> tuple[int, list[str]]:
        return next((outcome for text, outcome in self.expect.items() if text in fence.body), (0, []))


USAGE_SETUP = [
    "bea --no-input init books --currency USD --date 2026-01-01 "
    '--opening-balance "Assets:Checking 1000" --opening-balance "Assets:Cash 1000"',
    "cd books",
    "bea add open --date 2026-01-01 --account Expenses:Food -c USD",
    "bea add open --date 2026-01-01 --account Assets:Brokerage -c AAPL",
    "bea add open --date 2026-01-01 --account Assets:Euro -c EUR",
    "bea add open --date 2026-01-01 --account Assets:OldAccount -c USD",
    'bea add price --date 2026-01-01 --currency EUR --amount "1.08 USD"',
    "printf 'include \"2026.bean\"\\n' >> main.bean",
    "touch 2026.bean",
    "mkdir -p receipts",
    "touch receipts/april.pdf",
    "cat > transactions.json <<'EOF'",
    '[{"date": "2026-08-04", "narration": "Groceries", "postings": '
    '[{"account": "Expenses:Groceries", "amount": "45.00 USD"}, {"account": "Assets:Checking"}]}]',
    "EOF",
]

# The README quick start verbatim, up to its first `check`: the ledger the
# USAGE JSON transcript says it reads (w5/304).
QUICK_START = [
    'bea --no-input init books --currency USD --date 2026-08-01 --opening-balance "Assets:Checking 1000"',
    "cd books",
    'bea add transaction "Coffee" --date 2026-08-02 --posting "Expenses:Dining 12.50" --posting "Assets:Checking"',
]

# The sale of a wrong lot that USAGE's batch puts right (w1/733), between two balances that hold (w1/805).
SOLD_A_WRONG_LOT = [
    *USAGE_SETUP,
    "bea add open --date 2026-01-01 --account Assets:Coinbase",
    "bea add open --date 2026-01-01 --account Income:Gains",
    "bea add transaction Buy --date 2026-01-10 -p 'Assets:Coinbase 0.10 BTC {60000.00 USD}' -p Assets:Checking",
    "bea add transaction Buy --date 2026-02-10 -p 'Assets:Coinbase 0.10 BTC {70000.00 USD}' -p Assets:Checking",
    "bea add balance --date 2026-08-01 --account Assets:Checking --amount '-12000.00 USD'",
    "bea add transaction Sell --date 2026-08-01 -p 'Assets:Checking 2400.00 USD' -p Income:Gains "
    "-p 'Assets:Coinbase -0.03 BTC {60000.00 USD, 2026-01-10} @ 80000.00 USD'",
    "bea add balance --date 2026-09-01 --account Assets:Checking --amount '-9600.00 USD'",
]

# The vest before the one USAGE records with shares withheld for tax (w1/762).
VESTED_BEFORE = [
    *USAGE_SETUP,
    "bea add open --date 2026-01-01 --account Income:Stock-Awards -c USD",
    "bea add open --date 2026-01-01 --account Expenses:Taxes -c USD",
    "bea add transaction Vest --date 2026-02-15 -p 'Assets:Brokerage 63 AAPL {150.00 USD}' -p Income:Stock-Awards",
]

PLANS = {
    # Quick start builds books/; the command map reuses it.
    "README.md": DocPlan(expect={"bea report balance-sheet": (0, ["987.50"])}),
    # Example gallery: every fence starts from the same seeded ledger, except
    # the two init fences, which create their own. The check fence ends on the bare
    # `bea query`, which needs a terminal and exits 2 without one; its message
    # proves the fence ran to that last line rather than stopping earlier.
    "USAGE.md": DocPlan(
        mode="isolated",
        setup=USAGE_SETUP,
        setup_skip=frozenset({"init books --currency EUR", "init books --preset personal@1"}),
        fence_setup={
            '"Shares withheld"': VESTED_BEFORE,
            '"Undo: wrong lot"': SOLD_A_WRONG_LOT,
            "$ bea --json check": QUICK_START,
        },
        expect={
            # `init --existing` on the seeded ledger (w1/m42).
            "bea init --existing .": (0, ["AGENTS.md already exists; left unchanged"]),
            "bea format . --check": (2, ["A query is required"]),
            # The new year's file opens with last year's balances (w1/718).
            "PRINT FROM OPEN ON 2027-01-01": (0, ["Opening-Balances", "1,000 USD"]),
            # The next vest, in an account that holds an earlier one's shares (w1/762).
            '"Shares withheld"': (0, ["Added"]),
            '"Review selection"': (0, ["Preview only.", "Updated 1 of 1 transactions"]),
            '"Undo: wrong lot"': (
                0,
                ["Added 2", "-0.03 BTC", "-600.00 USD", "One year or less:    300.00 USD", "takes an undone sale back"],
            ),
            # The JSON automation transcript: the values agents copy (w1/127).
            "$ bea --json check": (
                0,
                [
                    '"valid": true',
                    '"number": "12.50"',
                    '[{"name":"account","type":"str"},{"name":"total","type":"Inventory"}]',
                    '{"USD":"-12.50"}',
                ],
            ),
        },
    ),
    # Narratives share one directory; the examples/ copy serves the --config,
    # --rules, and CSV paths the walkthroughs reference.
    "IMPORTING.md": DocPlan(setup=["mkdir -p docs", "cp -r _EXAMPLES_ docs/examples"]),
    "TUTORIAL.md": DocPlan(setup=["mkdir -p docs", "cp -r _EXAMPLES_ docs/examples"]),
}


def collect(doc: str, path: Path) -> list[Fence]:
    fences: list[Fence] = []
    lines = path.read_text().splitlines()
    index = 0
    i = 0
    while i < len(lines):
        match = re.match(r"^```bash(?P<tag>.*)$", lines[i])
        if match:
            start = i + 1
            j = i + 1
            while j < len(lines) and lines[j] != "```":
                j += 1
            fences.append(Fence(doc, index, start, match.group("tag").strip() != "norun", "\n".join(lines[i + 1 : j])))
            index += 1
            i = j
        i += 1
    return fences


def stripped(line: str) -> str:
    """A fence line without its transcript `$ ` prompt, if any."""
    return line[2:] if line.startswith("$ ") else line


def script_for(body: str) -> str | None:
    """The executable lines of a fence, or None when it runs nothing."""
    kept: list[str] = []
    lines = body.splitlines()
    i = 0
    while i < len(lines):
        line = stripped(lines[i])
        words = line.strip().split(maxsplit=1)
        heredoc_match = HEREDOC.search(line)
        if heredoc_match and words and words[0] in COMMANDS:
            kept.append(line)
            tag = heredoc_match.group("tag")
            i += 1
            while i < len(lines) and lines[i] != tag:
                kept.append(lines[i])
                i += 1
            if i < len(lines):
                kept.append(lines[i])
        elif not line.strip() or line.strip().startswith("#") or (words and words[0] in COMMANDS):
            kept.append(line)
            # A trailing backslash continues the logical line; its
            # continuation lines run with it regardless of first token.
            while line.rstrip().endswith("\\") and i + 1 < len(lines):
                i += 1
                line = lines[i]
                kept.append(line)
        i += 1
    # A fence of only comments still runs (as a no-op); a fence that keeps
    # nothing executable has no business tagged runnable.
    if not any(ln.strip() and not ln.strip().startswith("#") for ln in kept):
        return None
    return "\n".join(kept)


# Prepended to every fence; reports the (1-based, trap line included) line of
# the command that ended the fence, so an expected failure can be pinned to it.
FAILED_LINE_TRAP = "trap 'echo \"__bea_doc_failed_line=$LINENO\" >&2' ERR\n"


def last_command_line(script: str) -> int:
    """The 1-based line of the last command in a fence script."""
    lines = script.splitlines()
    return max(i for i, ln in enumerate(lines, 1) if ln.strip() and not ln.strip().startswith("#"))


def run_script(script: str, cwd: Path, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    # A script file gives every Bash version the same one-based LINENO and
    # prevents Bash 3.2's `-c` tail exec from bypassing the final ERR trap.
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=cwd, prefix=".bea-doc-", suffix=".sh") as script_file:
        script_file.write(script)
        script_file.flush()
        return subprocess.run(
            ["bash", "-e", "-o", "pipefail", script_file.name],
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            text=True,
            capture_output=True,
            timeout=120,
        )


def apply_cd(line: str, cwd: Path, root: Path) -> Path:
    match = re.match(r"^cd\s+(\S+)\s*$", line)
    if not match:
        return cwd
    target = (cwd / match.group(1)).resolve()
    assert root in target.parents or target == root, f"cd escapes the temporary directory: {line}"
    return target


@pytest.fixture
def runner_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    # The `bea` under test is the one beside this interpreter. Without `uv run`, PATH may name another
    # installed bea, or none.
    scripts = Path(sys.executable).parent
    assert (scripts / "bea").exists(), f"no bea in {scripts}; run `uv sync --all-groups`, then pytest through `uv run`"
    assert shutil.which("jq"), "jq is required to run the documented JSON examples"
    env = {k: v for k, v in os.environ.items() if k not in ("BEA_FILE", "BEA_TOKEN")}
    env["BEA_NO_UPDATE_NOTIFIER"] = "1"
    env["PATH"] = os.pathsep.join([str(scripts), env["PATH"]])
    return env


def check_plan(doc: str, fences: list[Fence], plan: DocPlan) -> None:
    """A plan entry whose example is gone, `norun` or no longer unique would check the wrong fence, or none."""
    for name, texts in (("setup_skip", plan.setup_skip), ("fence_setup", plan.fence_setup), ("expect", plan.expect)):
        named: dict[int, str] = {}
        for text in texts:
            lines = [fence.line for fence in fences if fence.runnable and text in fence.body]
            assert len(lines) == 1, f"{doc} {name}: {text!r} must be in one runnable fence; it is at lines {lines}"
            other = named.setdefault(lines[0], text)
            assert other == text, f"{doc} {name}: {other!r} and {text!r} name the same fence, at line {lines[0]}"


def run_doc(doc: str, path: Path, plan: DocPlan, tmp_path: Path, env: dict[str, str], only: int | None = None) -> None:
    """Run one document's fences, or its fence ONLY; failures name the document and fence line."""
    fences = collect(doc, path)
    assert fences, f"{doc} has no bash fences"
    root = tmp_path / "work"
    root.mkdir()
    cfg = tmp_path / "cfg"
    cfg.mkdir()
    env["BEA_CONFIG_DIR"] = str(cfg)
    setup = [line.replace("_EXAMPLES_", str(CLI_DIR / "docs" / "examples")) for line in plan.setup]
    if plan.mode == "sequential":
        cwd = root
        if setup:
            result = run_script("\n".join(setup), cwd, env)
            assert result.returncode == 0, f"{doc} setup failed:\n{result.stderr[-2000:]}"
            for line in setup:
                cwd = apply_cd(line, cwd, root)
    for fence in fences:
        if not fence.runnable:
            first = next((ln for ln in fence.body.splitlines() if ln.strip()), "")
            assert first.startswith("#"), f"{doc} fence {fence.index} (line {fence.line}) is norun without a reason"
            continue
        if only not in (None, fence.index):
            continue
        script = script_for(fence.body)
        assert script is not None, f"{doc} fence {fence.index} (line {fence.line}) runs nothing"
        if any(line.startswith("$ ") for line in fence.body.splitlines()):
            # A transcript shows output readers copy; skipping its output
            # lines must not leave that output unchecked (w1/128).
            shown = plan.expected(fence)[1]
            assert shown, f"{doc} fence {fence.index} (line {fence.line}) shows a transcript with no expected output"
            for fragment in shown:
                assert fragment in fence.body, (
                    f"{doc} fence {fence.index} (line {fence.line}): expected {fragment!r} is not in its transcript"
                )
        if plan.mode == "isolated":
            # Every fence starts from a pristine directory so examples stay
            # independent of each other; the setup seeds the ledger they assume.
            fence_root = root / f"fence-{fence.index}"
            fence_root.mkdir()
            cwd = fence_root
            fence_setup = plan.setup_for(fence, setup)
            if fence_setup and not plan.skips_setup(fence):
                result = run_script("\n".join(fence_setup), cwd, env)
                assert result.returncode == 0, (
                    f"{doc} setup failed before fence {fence.index}:\n{result.stderr[-2000:]}"
                )
                for line in fence_setup:
                    cwd = apply_cd(line, cwd, fence_root)
        result = run_script(FAILED_LINE_TRAP + script, cwd, env)
        expected, fragments = plan.expected(fence)
        label = f"{doc} fence {fence.index} (line {fence.line})"
        assert result.returncode == expected, (
            f"{label}: exit {result.returncode}, expected {expected}\n"
            f"--- script ---\n{script}\n--- stderr ---\n{result.stderr[-3000:]}"
        )
        if expected:
            # Under `bash -e` a failure ends the fence, so an expected failure
            # anywhere but the last command would leave later lines untested.
            failed = re.findall(r"__bea_doc_failed_line=(\d+)", result.stderr)
            assert failed and int(failed[-1]) - 1 == last_command_line(script), (
                f"{label}: expected exit {expected} from its last command, but it failed at "
                f"script line {int(failed[-1]) - 1 if failed else '?'}; later lines never ran\n"
                f"--- script ---\n{script}"
            )
        combined = result.stdout + result.stderr
        for fragment in fragments:
            assert fragment in combined, f"{label}: missing {fragment!r}\n{combined[-3000:]}"
        for line in script.splitlines():
            cwd = apply_cd(line, cwd, root)


def doc_runs() -> list[tuple[str, int | None]]:
    """What runs as one test: a whole narrative, or one fence of a gallery.

    A gallery's fences share nothing, and run in turn they took 80 seconds:
    longer than all the other tests of most changes run side by side.
    """
    runs: list[tuple[str, int | None]] = []
    for doc in sorted(DOCS):
        if PLANS[doc].mode == "isolated":
            runs += [(doc, fence.index) for fence in collect(doc, DOCS[doc]) if fence.runnable]
        else:
            runs.append((doc, None))
    return runs


@pytest.mark.parametrize("doc", sorted(DOCS))
def test_each_plan_names_one_runnable_fence(doc: str) -> None:
    check_plan(doc, collect(doc, DOCS[doc]), PLANS[doc])


@pytest.mark.parametrize("doc, only", doc_runs(), ids=lambda value: "all" if value is None else str(value))
def test_doc_examples(doc: str, only: int | None, tmp_path: Path, runner_env: dict[str, str]) -> None:
    run_doc(doc, DOCS[doc], PLANS[doc], tmp_path, runner_env, only)


# A club whose year ends in June, with one of every directive before its new year on 2026-07-01 (w1/739).
CLUB_BY_HAND = """\
option "title" "Club"
option "operating_currency" "USD"
plugin "beancount.plugins.noduplicates"
"""
CLUB = """
2025-01-01 custom "fava-option" "fiscal-year-end" "12-31"
2025-07-01 custom "fava-option" "fiscal-year-end" "06-30"
2025-07-01 custom "budget" Expenses:Pitch "monthly" 100.00 USD
2025-07-01 custom "budget" Expenses:Kit "monthly" 40.00 USD
2025-07-01 custom "budget" Expenses:Club "monthly" 30.00 USD
2025-07-01 commodity USD
  name: "US Dollar"
2025-07-01 query "dues" "SELECT sum(position) AS dues WHERE account = 'Income:Dues' AND date >= 2026-07-01"
2025-07-01 open Assets:Bank USD
2025-07-01 open Income:Dues USD
2025-07-01 open Expenses:Pitch USD
2025-07-01 open Expenses:Kit USD
2025-07-01 open Expenses:Club USD
2025-07-01 open Expenses:Club:Room USD
2025-07-01 open Equity:Opening-Balances
2025-07-01 event "location" "Leeds"
2025-07-01 pad Assets:Bank Equity:Opening-Balances
2025-07-02 balance Assets:Bank 500.00 USD
2025-07-02 note Assets:Bank "Opened at the branch"
2025-07-02 document Assets:Bank "statement.pdf"
2025-07-03 price EUR 1.05 USD
2025-07-04 price EUR 1.08 USD

2025-09-05 * "Dues 2025/26"
  Assets:Bank  900.00 USD
  Income:Dues

2026-06-01 close Expenses:Kit
2026-06-01 close Expenses:Club

2026-08-10 * "Dues 2026/27"
  Assets:Bank  1000.00 USD
  Income:Dues

2026-09-01 * "Pitch hire"
  Expenses:Pitch  250.00 USD
  Assets:Bank

2027-01-01 custom "budget" Expenses:Pitch "monthly" 120.00 USD
"""


def test_the_new_year_recipe_keeps_what_the_new_file_reads(tmp_path: Path, runner_env: dict[str, str]) -> None:
    """The recipe followed on a June year end: FY2027 reads the same in both files (w1/739)."""
    env = {**runner_env, "BEA_CONFIG_DIR": str(tmp_path / "cfg")}
    books = tmp_path / "books"
    books.mkdir()
    (books / "statement.pdf").touch()
    (books / "main.bean").write_text(CLUB_BY_HAND + CLUB)
    section = DOCS["USAGE.md"].read_text().partition("### Start a new year in its own file\n")[2].partition("\n### ")[0]
    recipe = re.search(r"^```bash\n(.*?)^```$", section, re.S | re.M)
    assert recipe

    def bea(command: str) -> str:
        result = run_script(command, books, env)
        assert result.returncode == 0, result.stderr
        return result.stdout

    def kinds(file: str) -> dict[str, int]:
        table = bea(
            f"bea --file {file} query --format csv "
            '"SELECT type, count(*) FROM #entries WHERE date < 2026-07-01 GROUP BY type"'
        )
        return {kind: int(count) for kind, count in (line.split(",") for line in table.splitlines()[1:])}

    bea(recipe[1].replace("2027-01-01", "2026-07-01"))
    old, new = kinds("main.bean"), kinds("2027.bean")
    assert len(old) == 12, "the ledger holds one of every directive"
    # What applies to the new year is there, and the section names the rest as left behind.
    assert {kind: new.get(kind, 0) for kind in ("commodity", "custom", "query")} == {
        kind: old[kind] for kind in ("commodity", "custom", "query")
    }
    history = section.partition("The rest is history")[2]
    assert all(f"`{kind}`" in history for kind in old if new.get(kind, 0) < old[kind])
    assert set(old) - set(new) == {"balance", "close", "document", "event", "note", "pad"}

    # The two steps the section leaves to do by hand: a closed account's budget goes, unless an account under it
    # is open, and the lines the export lacks come.
    new_file = books / "2027.bean"
    assert "Expenses:Kit" in bea("bea --file 2027.bean report budget -t FY2027")
    kept = [line for line in new_file.read_text().splitlines(keepends=True) if '"budget" Expenses:Kit' not in line]
    new_file.write_text(CLUB_BY_HAND + "".join(kept))
    bea("bea --file 2027.bean check")
    for command, shown in {
        "report income-statement -t FY2027": ["2026-07-01 through 2027-06-30", "Net Profit: 750.00 USD"],
        "report budget -t FY2027": [
            "2026-07-01 through 2027-06-30",
            "Expenses:Pitch  100.00 USD",
            "Expenses:Pitch  120.00 USD",
            "Expenses:Club   30.00 USD",
        ],
        "report balance-sheet -t FY2027": ["2,150.00 USD"],
        "query '.run dues'": ["-1000.00 USD"],
    }.items():
        answer = bea(f"bea --file 2027.bean {command}")
        assert answer == bea(f"bea --file main.bean {command}")
        assert all(fragment in answer for fragment in shown), answer


def write_doc(tmp_path: Path, body: str) -> Path:
    path = tmp_path / "SYN.md"
    path.write_text(body)
    return path


@pytest.fixture(
    params=sorted(
        {
            Path(path).resolve()
            for path in ("/bin/bash", shutil.which("bash"), "/opt/homebrew/bin/bash", "/usr/local/bin/bash")
            if path and os.access(path, os.X_OK)
        }
    ),
    ids=str,
)
def bash_runner_env(request: pytest.FixtureRequest, runner_env: dict[str, str]) -> dict[str, str]:
    """Exercise both the system shell and any installed newer Bash."""
    env = dict(runner_env)
    env["PATH"] = str(request.param.parent) + os.pathsep + env["PATH"]
    assert Path(shutil.which("bash", path=env["PATH"]) or "").resolve() == request.param
    return env


@pytest.mark.parametrize("command, exit_code", [("/usr/bin/false", 1), ("bea nosuchcommand", 2)])
def test_final_external_failure_reports_its_exact_script_line(
    tmp_path: Path, bash_runner_env: dict[str, str], command: str, exit_code: int
) -> None:
    script = FAILED_LINE_TRAP + "# fixture header\nprintf 'before\\n'\n\n" + command
    result = run_script(script, tmp_path, bash_runner_env)
    assert result.returncode == exit_code
    assert result.stdout == "before\n"
    assert re.findall(r"__bea_doc_failed_line=(\d+)", result.stderr) == ["5"]


@pytest.mark.parametrize(
    "body",
    [
        "bea nosuchcommand",
        "bea nosuchcommand | cat",
        "cat <<'EOF'\nheredoc output\nEOF\n\n# failure after the heredoc\nbea nosuchcommand",
    ],
    ids=["external", "pipeline", "heredoc"],
)
def test_expected_final_failure_runs_through_its_recorded_line(
    tmp_path: Path, bash_runner_env: dict[str, str], body: str
) -> None:
    path = write_doc(tmp_path, f"```bash\n{body}\n```\n")
    run_doc("SYN.md", path, DocPlan(expect={"bea nosuch": (2, ["No such command"])}), tmp_path, bash_runner_env)


def test_an_earlier_failure_with_the_expected_status_does_not_pass_the_fence(
    tmp_path: Path, bash_runner_env: dict[str, str]
) -> None:
    path = write_doc(tmp_path, "```bash\nbea nosuchcommand\nprintf 'unreachable\\n'\nbea nosuchcommand\n```\n")
    plan = DocPlan(expect={"bea nosuchcommand": (2, ["No such command"])})
    with pytest.raises(AssertionError, match=r"expected exit 2 from its last command, but it failed at script line 1;"):
        run_doc("SYN.md", path, plan, tmp_path, bash_runner_env)


@pytest.mark.parametrize("command, exit_code", [("true", 0), ("/usr/bin/false", 1)])
def test_temporary_artifacts_are_cleaned_without_removing_script_output(
    tmp_path: Path, bash_runner_env: dict[str, str], command: str, exit_code: int
) -> None:
    before = set(tmp_path.iterdir())
    # stdin stays at EOF rather than supplying the script to `cat`.
    result = run_script("cat\nprintf 'owned' > kept.txt\n" + command, tmp_path, bash_runner_env)
    assert result.returncode == exit_code
    assert result.stdout == ""
    output = tmp_path / "kept.txt"
    assert output.read_text() == "owned"
    assert set(tmp_path.iterdir()) == before | {output}


def test_failing_command_reports_document_and_line(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, "```bash\nbea check\n```\n")
    with pytest.raises(AssertionError, match=r"SYN\.md fence 0 \(line 1\): exit 2, expected 0"):
        run_doc("SYN.md", path, DocPlan(), tmp_path, runner_env)


def test_norun_fence_without_a_reason_fails(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, "```bash norun\nbea check\n```\n")
    with pytest.raises(AssertionError, match="norun without a reason"):
        run_doc("SYN.md", path, DocPlan(), tmp_path, runner_env)


def test_runnable_fence_with_only_transcript_fails(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, '```bash\n{"some": "output"}\n```\n')
    with pytest.raises(AssertionError, match="runs nothing"):
        run_doc("SYN.md", path, DocPlan(), tmp_path, runner_env)


@pytest.mark.parametrize(
    "plan, message",
    [
        (
            DocPlan(expect={"bea gone": (0, [])}),
            r"expect: 'bea gone' must be in one runnable fence; it is at lines \[\]",
        ),
        (DocPlan(expect={"bea login": (0, [])}), r"'bea login' must be in one runnable fence; it is at lines \[\]"),
        (DocPlan(fence_setup={"bea check": []}), r"fence_setup: 'bea check' must be .* at lines \[1, 4\]"),
        (DocPlan(setup_skip=frozenset({"--json"})), r"setup_skip: '--json' must be .* at lines \[4, 7\]"),
        (DocPlan(expect={"bea --json": (0, []), "list": (0, [])}), "name the same fence, at line 7"),
    ],
    ids=["gone", "norun", "ambiguous-setup", "ambiguous-skip", "named-twice"],
)
def test_a_plan_entry_that_does_not_name_one_fence_fails(tmp_path: Path, plan: DocPlan, message: str) -> None:
    path = write_doc(
        tmp_path,
        "```bash\nbea check\n```\n"
        "```bash\nbea check --json\n```\n"
        "```bash\nbea --json list\n```\n"
        "```bash norun\n# Opens a browser.\nbea login\n```\n",
    )
    with pytest.raises(AssertionError, match=message):
        check_plan("SYN.md", collect("SYN.md", path), plan)


def test_missing_expected_fragment_fails(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, "```bash\nbea --version\n```\n")
    plan = DocPlan(expect={"bea --version": (0, ["no such fragment"])})
    with pytest.raises(AssertionError, match="missing 'no such fragment'"):
        run_doc("SYN.md", path, plan, tmp_path, runner_env)


@pytest.mark.parametrize(
    "line",
    ['bea --json query "SELEC broken" | jq .data.columns', "bea --json nosuchcommand | jq ."],
    ids=["bad-query", "unknown-command"],
)
def test_a_failing_bea_before_a_pipe_fails_the_fence(tmp_path: Path, runner_env: dict[str, str], line: str) -> None:
    # jq exits 0 on empty input, so without pipefail these fences passed (w1/128).
    path = write_doc(tmp_path, f"```bash\n{line}\n```\n")
    with pytest.raises(AssertionError, match=r"SYN\.md fence 0 \(line 1\): exit 2, expected 0"):
        run_doc("SYN.md", path, DocPlan(), tmp_path, runner_env)


def test_a_transcript_without_expected_output_fails(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, "```bash\n$ bea --version\nbea 0.0.0\n```\n")
    with pytest.raises(AssertionError, match="transcript with no expected output"):
        run_doc("SYN.md", path, DocPlan(), tmp_path, runner_env)


def test_an_asserted_fragment_the_transcript_does_not_show_fails(tmp_path: Path, runner_env: dict[str, str]) -> None:
    path = write_doc(tmp_path, "```bash\n$ bea --version\nbea 0.0.0\n```\n")
    plan = DocPlan(expect={"bea --version": (0, ["bea 9.9.9"])})
    with pytest.raises(AssertionError, match="is not in its transcript"):
        run_doc("SYN.md", path, plan, tmp_path, runner_env)
