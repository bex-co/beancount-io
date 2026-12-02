"""A ledger that is not UTF-8 fails every read the way `format` does (w5/278).

`format` and `add` named the file, the byte offset and the remedy. `list`,
`balance`, `query` and `check` reported the parser's raw codec message as an
ordinary ledger error at a line, and suggested `--allow-errors`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine.ledger.text import decode_error_message as engine_message
from bea_engine.ledger.text import wide_encoding as engine_wide
from cli.utils import decode_error_message as cli_message
from cli.utils import wide_encoding as cli_wide

ROOT = Path(__file__).resolve().parents[1]

# Latin-1 `é` in the payee, at byte 42 of the file.
LATIN = b'2026-01-01 open Assets:A\n2026-01-02 * "caf\xe9"\n  Assets:A  1 USD\n  Assets:A  -1 USD\n'
ROOT_LEDGER = b'include "latin.bean"\n2026-01-01 open Assets:B\n'
# The same byte where the parser never decodes it.
COMMENT = b'2026-01-01 open Assets:A\n; caf\xe9\n2026-01-02 * "x"\n  Assets:A  1 USD\n  Assets:A  -1 USD\n'


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _refusal(path: Path) -> str:
    reason = "invalid continuation byte at byte 42"
    return f"Cannot decode '{path}' as UTF-8: {reason}. Re-save the file as UTF-8 and retry."


@pytest.fixture
def books(tmp_path: Path) -> Path:
    (tmp_path / "latin.bean").write_bytes(LATIN)
    (tmp_path / "main.bean").write_bytes(ROOT_LEDGER)
    (tmp_path / "comment.bean").write_bytes(COMMENT)
    return tmp_path


@pytest.mark.parametrize(
    "command",
    [
        ["list", "transaction"],
        ["balance"],
        ["balance", "--allow-errors"],
        ["query", "SELECT account"],
        ["check"],
        ["check", "-v"],
    ],
    ids=["list", "balance", "balance-allow-errors", "query", "check", "check-option"],
)
@pytest.mark.parametrize("ledger", ["latin.bean", "main.bean"], ids=["root", "include"])
def test_a_read_names_the_file_the_byte_and_the_remedy(books: Path, ledger: str, command: list[str]) -> None:
    result = _bea(books, "--file", ledger, *command)

    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr.replace("\n", "") == f"Error: {_refusal(books / 'latin.bean')}"


@pytest.mark.parametrize(
    "command", [["list", "transaction"], ["query", "SELECT account"], ["check"]], ids=["list", "query", "check"]
)
def test_json_carries_the_same_refusal(books: Path, command: list[str]) -> None:
    result = _bea(books, "--file", "latin.bean", "--json", *command)

    assert result.returncode == 1
    assert result.stdout == ""
    assert json.loads(result.stderr) == {
        "error": {"category": "validation", "message": _refusal(books / "latin.bean"), "exit_code": 1}
    }


def test_format_is_unchanged(books: Path) -> None:
    result = _bea(books, "format", "latin.bean")

    assert result.returncode == 1
    assert result.stderr.replace("\n", "") == f"Error: {_refusal(books / 'latin.bean')}"
    assert (books / "latin.bean").read_bytes() == LATIN


@pytest.mark.parametrize("command", [["list", "transaction"], ["check"]], ids=["list", "check"])
def test_a_byte_the_parser_never_decodes_still_loads(books: Path, command: list[str]) -> None:
    result = _bea(books, "--file", "comment.bean", *command)

    assert result.returncode == 0, result.stderr
    assert result.stderr == ""


# A ledger saved as UTF-16 (w1/420): Notepad's "Unicode" and a Windows
# PowerShell 5.1 redirect write a byte-order mark, then a NUL beside every
# ASCII character. Nothing in it is a string the parser fails to decode, so
# every token lexed as an `Invalid token`, reads suggested `--allow-errors`,
# and that flag answered with the file's entries gone.
UTF8_LEDGER = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Expenses:Food USD\n"
    '2026-01-05 * "Grocer" "Food"\n'
    "  Expenses:Food  45.20 USD\n"
    "  Assets:Checking\n"
)
UTF8_ROOT = 'option "operating_currency" "USD"\n2026-01-01 open Assets:Checking USD\ninclude "2026.bean"\n'
UTF8_YEAR = (
    '2026-01-01 open Expenses:Food USD\n2026-01-05 * "Grocer" "Food"\n  Expenses:Food  45.20 USD\n  Assets:Checking\n'
)
UTF16 = "UTF-16 (byte-order mark ff fe)"


def _wide_refusal(path: Path, encoding: str = UTF16) -> str:
    return f"Cannot decode '{path}' as UTF-8: it is {encoding}. Re-save the file as UTF-8 and retry."


@pytest.fixture
def wide(tmp_path: Path) -> Path:
    (tmp_path / "utf16.bean").write_bytes(UTF8_LEDGER.encode("utf-16"))
    (tmp_path / "main.bean").write_text(UTF8_ROOT, encoding="utf-8")
    (tmp_path / "2026.bean").write_bytes(UTF8_YEAR.encode("utf-16"))
    return tmp_path


@pytest.mark.parametrize(
    "command",
    [
        ["check"],
        ["check", "-v"],
        ["list", "transaction"],
        ["balance"],
        ["balance", "--allow-errors"],
        ["query", "SELECT account, sum(position)"],
        ["report", "trial-balance"],
        ["report", "balance-sheet", "--allow-errors"],
        ["add", "note", "--date", "2026-01-06", "-a", "Assets:Checking", "-m", "hi"],
        [
            "add",
            "transaction",
            "--date",
            "2026-01-07",
            "--payee",
            "X",
            "-p",
            "Expenses:Food 1 USD",
            "-p",
            "Assets:Checking",
        ],
    ],
    ids=[
        "check",
        "check-option",
        "list",
        "balance",
        "balance-allow-errors",
        "query",
        "report",
        "report-allow-errors",
        "add-note",
        "add-transaction",
    ],
)
@pytest.mark.parametrize(
    ("ledger", "culprit"), [("utf16.bean", "utf16.bean"), ("main.bean", "2026.bean")], ids=["root", "include"]
)
def test_a_utf16_ledger_is_named_as_utf16(wide: Path, ledger: str, culprit: str, command: list[str]) -> None:
    before = {path.name: path.read_bytes() for path in wide.glob("*.bean")}

    result = _bea(wide, "--file", ledger, *command)

    assert result.returncode == 1, result.stdout
    assert result.stdout == ""
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(wide / culprit)}"
    assert {path.name: path.read_bytes() for path in wide.glob("*.bean")} == before


@pytest.mark.parametrize(
    "command",
    [
        ["check"],
        ["list", "transaction"],
        ["balance", "--allow-errors"],
        ["query", "SELECT account"],
        ["report", "trial-balance"],
    ],
    ids=["check", "list", "balance-allow-errors", "query", "report"],
)
@pytest.mark.parametrize(
    ("ledger", "culprit"), [("utf16.bean", "utf16.bean"), ("main.bean", "2026.bean")], ids=["root", "include"]
)
def test_json_names_utf16_too(wide: Path, ledger: str, culprit: str, command: list[str]) -> None:
    result = _bea(wide, "--file", ledger, "--json", *command)

    assert result.returncode == 1
    assert result.stdout == ""
    assert json.loads(result.stderr) == {
        "error": {"category": "validation", "message": _wide_refusal(wide / culprit), "exit_code": 1}
    }


@pytest.mark.parametrize(
    ("ledger", "culprit"), [("utf16.bean", "utf16.bean"), ("main.bean", "2026.bean")], ids=["root", "include"]
)
def test_init_existing_refuses_a_utf16_ledger_and_writes_nothing(wide: Path, ledger: str, culprit: str) -> None:
    result = _bea(wide, "init", "--existing", ledger)

    assert result.returncode == 1, result.stdout
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(wide / culprit)}"
    assert not (wide / "AGENTS.md").exists()
    assert not (wide / "CLAUDE.md").exists()


def test_add_into_a_utf16_include_names_it(wide: Path) -> None:
    result = _bea(
        wide,
        "--file",
        "main.bean",
        "add",
        "note",
        "--into",
        "2026.bean",
        "--date",
        "2026-01-06",
        "-a",
        "Assets:Checking",
        "-m",
        "hi",
    )

    assert result.returncode == 1, result.stdout
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(wide / '2026.bean')}"
    assert (wide / "2026.bean").read_bytes() == UTF8_YEAR.encode("utf-16")


def test_format_names_utf16(wide: Path) -> None:
    result = _bea(wide, "format", "utf16.bean")

    assert result.returncode == 1
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(wide / 'utf16.bean')}"


@pytest.mark.parametrize(
    "command",
    [
        ["--file", "{}", "check"],
        ["--file", "{}", "balance", "--allow-errors"],
        ["--file", "{}", "--json", "check"],
        ["--file", "{}", "add", "note", "--date", "2026-01-06", "-a", "Assets:Checking", "-m", "hi"],
        ["format", "{}"],
        ["format", "--check", "{}"],
        ["doctor", "missing-open", "{}"],
        ["init", "--existing", "{}"],
    ],
    ids=["check", "balance-allow-errors", "json-check", "add", "format", "format-check", "doctor", "init-existing"],
)
def test_utf16_without_a_byte_order_mark_is_named_from_its_nuls(tmp_path: Path, command: list[str]) -> None:
    # ASCII text in BOM-less UTF-16 even decodes as UTF-8, a NUL after every character.
    raw = UTF8_LEDGER.encode("utf-16-le")
    (tmp_path / "plain.bean").write_bytes(raw)

    result = _bea(tmp_path, *(arg.format(tmp_path / "plain.bean") for arg in command))

    assert result.returncode == 1, result.stdout
    message = _wide_refusal(tmp_path / "plain.bean", "UTF-16 (NUL bytes in alternate positions)")
    if "--json" in command:
        assert json.loads(result.stderr)["error"]["message"] == message
    else:
        assert result.stderr.replace("\n", "") == f"Error: {message}"
    assert (tmp_path / "plain.bean").read_bytes() == raw


@pytest.mark.parametrize(
    ("encoding", "named"),
    [("utf-32", "UTF-32 (byte-order mark ff fe 00 00)"), ("utf-16-be", "UTF-16 (NUL bytes in alternate positions)")],
    ids=["utf-32", "utf-16-be"],
)
def test_other_wide_encodings_are_named(tmp_path: Path, encoding: str, named: str) -> None:
    (tmp_path / "wide.bean").write_bytes(UTF8_LEDGER.encode(encoding))

    result = _bea(tmp_path, "--file", "wide.bean", "balance", "--allow-errors")

    assert result.returncode == 1
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(tmp_path / 'wide.bean', named)}"


def test_doctor_names_a_utf16_include(wide: Path) -> None:
    # Doctor takes the ledger as a positional and names its files as given.
    result = _bea(wide, "doctor", "missing-open", str(wide / "main.bean"))

    assert result.returncode == 1
    assert result.stderr.replace("\n", "") == f"Error: {_wide_refusal(wide / '2026.bean')}"


@pytest.mark.parametrize(
    ("data", "named"),
    [
        ("x\n".encode("utf-16"), "UTF-16 (byte-order mark ff fe)"),
        ("\ufeffx\n".encode("utf-16-be"), "UTF-16 (byte-order mark fe ff)"),
        ("x\n".encode("utf-32"), "UTF-32 (byte-order mark ff fe 00 00)"),
        ("\ufeffx\n".encode("utf-32-be"), "UTF-32 (byte-order mark 00 00 fe ff)"),
        ("caf\xe9\n".encode("utf-16-le"), "UTF-16 (NUL bytes in alternate positions)"),
        (b"caf\xe9\n", None),
        (b"\xef\xbb\xbfcaf\xe9\n", None),
        # One stray NUL in UTF-8 text does not alternate, however short the file.
        (b"; a\x00b\n", None),
        (b"", None),
    ],
    ids=[
        "utf-16le-bom",
        "utf-16be-bom",
        "utf-32le-bom",
        "utf-32be-bom",
        "utf-16-nuls",
        "latin-1",
        "utf-8-bom",
        "stray-nul",
        "empty",
    ],
)
def test_the_frontend_and_the_engine_name_the_same_encoding(tmp_path: Path, data: bytes, named: str | None) -> None:
    assert engine_wide(data) == cli_wide(data) == named
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as exc:
        message = engine_message(tmp_path / "main.bean", exc)
        assert message == cli_message(tmp_path / "main.bean", exc)
        assert (f"it is {named}." in message) is (named is not None)
