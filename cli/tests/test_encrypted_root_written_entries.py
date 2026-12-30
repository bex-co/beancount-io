"""An entry of an encrypted root is written ledger content, named by its file and line (w1/693).

Upstream decrypts an encrypted root (`bea --file main.bean.gpg`) and loads the
plaintext as a string, so every entry and error of the root carried the
filename `<string>`. Nothing can read that file's lines, so each entry counted
as plugin-made: `import` booked a row whose import-id the root holds a second
time, `list` marked the root's entries `generated` and dropped them under
`--on-disk`, `update` said no such transaction exists, and a failed assertion
was put down to "plugin string". An encrypted include already behaved
(`test_encrypted_include_written_entries.py`, w1/503).

Each case runs against the same ledger with the root in plaintext, the
control the encrypted ledger must answer like. A fake `gpg` on PATH stands in
for the real decryption, as in the tests beside this one.
"""

from __future__ import annotations

import io
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
#: The transaction starts on line 5, its assertion is line 9.
MAIN = """\
option "operating_currency" "USD"
include "bank.bean"
2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Uncategorized USD
2025-12-30 ! "COFFEE SHOP"
  import-id: "bank:TX-1"
  Assets:Bank              -4.50 USD
  Expenses:Uncategorized    4.50 USD
2025-12-31 balance Assets:Bank  -4.50 USD
2025-12-31 document Assets:Bank "receipt.txt"
"""
#: Copies the root's transaction to another date, keeping its line, as a forecast plugin does.
COPIES = """\
from beancount.core import data
__plugins__ = ["run"]
def run(entries, options):
    made = [e._replace(date=e.date.replace(year=2026), narration="MADE") for e in entries
            if isinstance(e, data.Transaction)]
    return entries + made, []
"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = b"-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
#: The root's name for each kind; `plain` is the control.
NAMES = {"gpg": "main.bean.gpg", "armored": "main.bean.asc", "plain": "main.bean"}
DECRYPTS = '#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n'
ROW = "Date,Description,Amount,Id\n2025-12-30,COFFEE SHOP,-4.50,TX-1\n"
IMPORT = ["import", "export.csv", "--csv", "auto", "--account", "Assets:Bank", "--into", "bank.bean"]
#: Breaks the root's own assertion on line 9.
BREAKS = [
    *["add", "transaction", "Tea", "--date", "2025-12-30", "--into", "bank.bean"],
    *["-p", "Assets:Bank -1 USD", "-p", "Expenses:Uncategorized"],
]

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _books(tmp_path: Path, kind: str, main: str = MAIN) -> Path:
    """`books-KIND/` holding the ledger with its root of that kind; returns the root."""
    books = tmp_path / f"books-{kind}"
    for folder in (books, tmp_path / "bin", tmp_path / "decrypted"):
        folder.mkdir(exist_ok=True)
    root = books / NAMES[kind]
    if kind == "plain":
        root.write_text(main)
    else:
        root.write_bytes(CIPHERTEXT if kind == "gpg" else ARMORED)
        # What the key would decrypt the file to: gpg's last argument is the file.
        (tmp_path / "decrypted" / root.name).write_text(main)
    gpg = tmp_path / "bin" / "gpg"
    gpg.write_text(DECRYPTS.format(plain=shlex.quote(str(tmp_path / "decrypted"))))
    gpg.chmod(0o755)
    (books / "bank.bean").write_text("")
    (books / "receipt.txt").write_text("paid")
    (books / "export.csv").write_text(ROW)
    return root


def _bea(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = root.parent.parent
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    env.update(
        PATH=f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=root.parent,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _files(root: Path) -> dict[str, bytes]:
    return {path.name: path.read_bytes() for path in root.parent.iterdir() if path.is_file()}


def _holding(text: str, tmp_path: Path) -> list[str]:
    """Every file under `tmp_path` holding `text`, but for the fake gpg's own plaintext and the bank export."""
    return [
        str(path.relative_to(tmp_path))
        for path in sorted(tmp_path.rglob("*"))
        if path.is_file()
        and path.parent.name != "decrypted"
        and path.name != "export.csv"
        and text.encode() in path.read_bytes()
    ]


@pytest.fixture(params=list(NAMES))
def root(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    return _books(tmp_path, request.param)


@pytest.fixture(params=["gpg", "armored"])
def encrypted(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    return _books(tmp_path, request.param)


def test_import_skips_a_row_the_root_holds(root: Path) -> None:
    before = _files(root)

    preview = _bea(root, "--json", "--file", str(root), *IMPORT)
    applied = _bea(root, "--file", str(root), *IMPORT, "--apply")

    assert applied.returncode == 0, applied.stdout + applied.stderr
    assert "0 ready, 1 exact duplicates" in applied.stdout
    assert "import-id bank:TX-1 is already in the ledger" in applied.stdout
    assert f"Existing entry at {root}:5:" in applied.stdout
    assert preview.returncode == 0, preview.stdout + preview.stderr
    assert [row["status"] for row in json.loads(preview.stdout)["data"]["rows"]] == ["duplicate"]
    assert _files(root) == before


def test_list_counts_the_roots_entries_written(root: Path) -> None:
    listed = _bea(root, "--json", "--file", str(root), "list", "transaction", "--on-disk")
    documents = _bea(root, "--file", str(root), "list", "document")

    assert listed.returncode == 0, listed.stderr
    (row,) = json.loads(listed.stdout)["data"]
    assert row["source"] == {"filename": str(root), "lineno": 5}
    assert "generated" not in row
    assert documents.returncode == 0, documents.stderr
    assert f"{root.name}:10" in documents.stdout


@pytest.mark.parametrize("target", ["bank:TX-1", "{name}:5"])
def test_update_names_the_encrypted_root_it_does_not_write(encrypted: Path, target: str) -> None:
    before = _files(encrypted)
    target = target.format(name=encrypted.name)

    result = _bea(encrypted, "--file", str(encrypted), "update", "transaction", "--id", target, "--flag", "*")

    assert result.returncode == 2, result.stdout + result.stderr
    assert f"{encrypted.name}:5 is in an encrypted file, and bea does not rewrite encrypted files" in result.stderr
    assert "No transaction" not in result.stderr
    assert _files(encrypted) == before


def test_a_failed_assertion_is_named_at_its_line_and_no_plugin(root: Path) -> None:
    before = _files(root)

    result = _bea(root, "--file", str(root), *BREAKS)

    out = result.stdout + result.stderr
    assert result.returncode == 1, out
    assert f"{root}:9: Balance failed for 'Assets:Bank'" in out
    assert f"The existing assertion at {root}:9 held at -4.50 USD before this write" in out
    assert "plugin" not in out
    assert _files(root) == before


def test_check_names_the_root_whichever_way_it_answers(tmp_path: Path) -> None:
    """bea's own envelope, and upstream's bean-check with its options, each as for the plaintext root."""
    broken = MAIN.replace("balance Assets:Bank  -4.50", "balance Assets:Bank  -5.00")
    roots = [_books(tmp_path, kind, broken) for kind in NAMES]
    failed = ":9: Balance failed for 'Assets:Bank': expected -5.00 USD != accumulated -4.50 USD"

    for before, after in ([["--json"], []], [[], []], [[], ["--auto"]], [[], ["--json"]]):
        answers = []
        for root in roots:
            result = _bea(root, *before, "--file", str(root), "check", *after)
            assert result.returncode == 1, result.stdout + result.stderr
            answers.append([text.replace(str(root), "ROOT") for text in (result.stdout, result.stderr)])
        control = answers[-1]
        assert answers == [control] * len(NAMES), (before, after)
        if after == ["--json"]:
            assert [(error["filename"], error["lineno"]) for error in json.loads(control[0])["errors"]] == [("ROOT", 9)]
        else:
            assert f"ROOT{failed}" in "".join(control), (before, after)


@pytest.mark.parametrize("option", ["--no-cache", "--json"])
def test_check_reports_a_reserved_key_in_the_root_once(tmp_path: Path, option: str) -> None:
    """bean-check accepts it, so bea adds it to a plaintext root's answer; the helper's parser finds it itself."""
    reserved = MAIN.replace('"bank:TX-1"', '"bank:TX-1"\n  lineno: 3')
    plain, encrypted = (_books(tmp_path, kind, reserved) for kind in ("plain", "gpg"))

    control = _bea(plain, "--file", str(plain), "check", option)
    result = _bea(encrypted, "--file", str(encrypted), "check", option)

    assert control.returncode == result.returncode == 1, result.stdout + result.stderr
    out = result.stdout + result.stderr
    assert out.count("Metadata key 'lineno' is reserved") == 1, out
    assert out.split() == (control.stdout + control.stderr).replace(str(plain), str(encrypted)).split()


def test_a_plugins_copy_in_an_encrypted_root_is_still_generated(tmp_path: Path) -> None:
    root = _books(tmp_path, "gpg", f'option "insert_pythonpath" "TRUE"\nplugin "copies_encrypted"\n{MAIN}')
    (root.parent / "copies_encrypted.py").write_text(COPIES)

    listed = _bea(root, "--json", "--file", str(root), "list", "transaction")
    on_disk = _bea(root, "--json", "--file", str(root), "list", "transaction", "--on-disk")

    assert listed.returncode == 0, listed.stderr
    rows = {row["narration"]: row.get("generated", False) for row in json.loads(listed.stdout)["data"]}
    assert rows == {"COFFEE SHOP": False, "MADE": True}
    assert on_disk.returncode == 0, on_disk.stderr
    assert [row["narration"] for row in json.loads(on_disk.stdout)["data"]] == ["COFFEE SHOP"]


def test_doctor_finds_a_region_and_refuses_a_context_in_the_root(tmp_path: Path) -> None:
    """Upstream's `context` parses the named file again, and here that is ciphertext."""
    root = _books(tmp_path, "gpg")

    region = _bea(root, "doctor", "region", str(root), "5:8")
    contexts = [_bea(root, "doctor", "context", str(root), at) for at in ("5", f"{root}:5")]

    assert region.returncode == 0, region.stdout + region.stderr
    assert f"{root}:5:" in region.stdout
    for context in contexts:
        assert context.returncode == 2, context.stdout + context.stderr
        assert f"doctor context cannot inspect a location inside encrypted file '{root}'" in context.stderr
        assert "Traceback" not in context.stderr


def test_export_refuses_an_absolute_document_the_root_names(root: Path) -> None:
    """The directive's own line says the path is absolute, so it is read from the plaintext."""
    main = MAIN.replace('"receipt.txt"', f'"{root.parent / "receipt.txt"}"')
    (root if root.name == NAMES["plain"] else root.parent.parent / "decrypted" / root.name).write_text(main)
    output = root.parent.parent / "export"

    result = _bea(root, "--file", str(root), "price", "export", "-o", str(output))

    assert result.returncode == 2, result.stdout + result.stderr
    assert f"receipt.txt (named by {root.name}:10)" in result.stderr
    assert not output.exists()


def test_the_load_names_the_root_and_keeps_nothing_on_disk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """In this process, with every load slow enough to cache; upstream's own callers get the same names."""
    from beancount import loader

    from bea_engine import managed_load
    from bea_engine.ledger.write import keep_load_cache_private

    root = _books(tmp_path, "gpg", f'option "insert_pythonpath" "TRUE"\n{MAIN}2026-01-01 open Assets:Bank\n')
    monkeypatch.delenv("BEANCOUNT_DISABLE_LOAD_CACHE", raising=False)
    monkeypatch.delenv("BEANCOUNT_LOAD_CACHE_FILENAME", raising=False)
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    # Installed for this test only.
    monkeypatch.setattr(loader, "load_encrypted_file", loader.load_encrypted_file)
    keep_load_cache_private()
    monkeypatch.setattr(loader, "PICKLE_CACHE_THRESHOLD", 0.0)
    loader.initialize(use_cache=True)
    try:
        entries, errors, options = managed_load.load_file(root)
        log = io.StringIO()
        loader.load_file(str(root), log_errors=log)
    finally:
        monkeypatch.undo()
        loader.initialize(os.getenv("BEANCOUNT_DISABLE_LOAD_CACHE") is None)

    assert {entry.meta["filename"] for entry in entries} == {str(root)}
    assert [(error.source["filename"], error.source["lineno"]) for error in errors] == [(str(root), 12)]
    assert options["filename"] == str(root)
    assert options["pythonpath"] == [str(root.parent)]
    assert f"{root}:12:" in log.getvalue()
    assert _holding("COFFEE SHOP", tmp_path) == []
