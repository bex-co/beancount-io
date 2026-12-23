"""`price export` writes what stock Beancount reads as `bea` does (w1/680).

`bea` skips a UTF-8 byte-order mark and reads ledger text as NFC. The export
copied the original bytes, so stock `bean-check` lost the first directive of a
marked file, or found an account no `open` declares, after an exit 0. The
copies are normalized; the sources, the prose and the file names are not.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unicodedata
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
BOM = b"\xef\xbb\xbf"
NFC = unicodedata.normalize("NFC", "Épargne")
NFD = unicodedata.normalize("NFD", "Épargne")

# Prints errors, balances and operating currencies; `bea` as argv[1] loads as `bea` does.
READ = """
import json, sys
if sys.argv[1] == "bea":
    import bea_engine
from beancount import loader
from beancount.core import inventory
entries, errors, options = loader.load_file(sys.argv[2])
totals = {}
for entry in entries:
    for posting in getattr(entry, "postings", None) or ():
        totals.setdefault(posting.account, inventory.Inventory()).add_position(posting)
print(json.dumps([
    [e.message for e in errors],
    {name: str(total) for name, total in sorted(totals.items())},
    options["operating_currency"],
]))
"""


def _run(tmp_path: Path, *argv: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        BEANCOUNT_DISABLE_LOAD_CACHE="1",
        PYTHONPATH=str(ROOT / "src"),
        PYTHONUTF8="1",
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run([sys.executable, *argv], env=env, cwd=tmp_path, capture_output=True, text=True, timeout=120)


def _export(tmp_path: Path, files: dict[str, str | bytes]) -> Path:
    """Write the ledger, export it, and check the snapshot in stock Beancount against `bea` on the source."""
    source = tmp_path / "source"
    for name, content in files.items():
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode() if isinstance(content, str) else content)
    before = {path: path.read_bytes() for path in source.rglob("*") if path.is_file()}
    out = tmp_path / "snap"
    main = str(source / "main.bean")
    exported = _run(tmp_path, "-m", "cli.main", "--file", main, "price", "export", "-o", str(out))
    assert exported.returncode == 0, exported.stderr
    assert {path: path.read_bytes() for path in source.rglob("*") if path.is_file()} == before

    checked = _run(tmp_path, "-c", "from beancount.scripts.check import main; main()", str(out / "main.bean"))
    assert checked.returncode == 0, checked.stdout + checked.stderr
    stock = _run(tmp_path, "-c", READ, "stock", str(out / "main.bean"))
    assert stock.returncode == 0, stock.stderr
    bea = _run(tmp_path, "-c", READ, "bea", main)
    assert json.loads(stock.stdout) == json.loads(bea.stdout)
    return out


def _savings(opened: str, posted: str) -> str:
    return (
        'option "operating_currency" "EUR"\n'
        f"2026-01-01 open Assets:{opened} EUR\n"
        "2026-01-01 open Income:Pay\n"
        f'2026-02-01 * "Pay"\n  Assets:{posted}  5.00 EUR\n  Income:Pay\n'
    )


def test_a_marked_root_and_include_keep_their_first_directive(tmp_path: Path) -> None:
    out = _export(
        tmp_path,
        {
            "main.bean": BOM + b'option "operating_currency" "USD"\ninclude "a.bean"\ninclude "b.bean"\n',
            "a.bean": BOM + b"2026-01-01 open Assets:Cash USD\n2026-01-01 open Income:Pay\n",
            "b.bean": b'2026-02-01 * "Pay"\n  Assets:Cash  5 USD\n  Income:Pay\n',
        },
    )
    assert not (out / "main.bean").read_bytes().startswith(BOM)
    assert (out / "a.bean").read_bytes() == b"2026-01-01 open Assets:Cash USD\n2026-01-01 open Income:Pay\n"


def test_a_marked_first_line_include_still_resolves(tmp_path: Path) -> None:
    _export(tmp_path, {"main.bean": BOM + b'include "a.bean"\n', "a.bean": _savings("Cash", "Cash")})


@pytest.mark.parametrize(("opened", "posted"), [(NFC, NFD), (NFD, NFC), (NFD, NFD), (NFC, NFC)])
def test_an_account_in_two_unicode_forms_is_one_account(tmp_path: Path, opened: str, posted: str) -> None:
    out = _export(tmp_path, {"main.bean": _savings(opened, posted)})
    assert (out / "main.bean").read_text() == _savings(NFC, NFC)


def test_prose_and_include_paths_keep_their_bytes(tmp_path: Path) -> None:
    prose = (
        f'* Heading "{NFD}\n: ignored "{NFD}\n'
        f'include "{NFD}.bean" ; Assets:{NFD}\n'
        f'option "title" "{NFD}"\n'
        f'2026-03-01 * "{NFD}" "Assets:{NFD}\n  Assets:{NFD}" ; {NFD}\n  memo: "{NFD}"\n'
    )
    postings = "  Assets:{0}  1.00 EUR ; Assets:{1}\n  Income:Pay\n"
    out = _export(
        tmp_path,
        {"main.bean": prose + postings.format(NFD, NFD), f"{NFD}.bean": _savings(NFC, NFC)},
    )
    assert (out / "main.bean").read_bytes() == (prose + postings.format(NFC, NFD)).encode()
    assert f"{NFD}.bean" in {path.name for path in out.iterdir()}


def test_document_paths_keep_their_bytes(tmp_path: Path) -> None:
    (tmp_path / NFD).touch()
    if not (tmp_path / NFC).exists():
        pytest.skip("this volume keeps the two forms apart, where bea does not find an NFD document")
    line = '2026-03-01 document Assets:{} "docs/' + NFD + '.pdf"\n'
    out = _export(
        tmp_path,
        {"main.bean": _savings(NFC, NFC) + line.format(NFD), f"docs/{NFD}.pdf": b"synthetic"},
    )
    assert (out / "main.bean").read_text().endswith(line.format(NFC))


def test_strings_that_name_accounts_follow_them(tmp_path: Path) -> None:
    """An option, plugin configuration or stored query left in the old form would no longer match."""
    text = (
        'option "insert_pythonpath" "TRUE"\n'
        'option "name_assets" "{0}"\n'
        'plugin "rules" "{0}:Cash"\n'
        "2026-01-01 open {0}:Cash\n2026-01-01 open Income:Pay\n"
        '2026-01-02 * "Pay"\n  {0}:Cash  5 EUR\n  Income:Pay\n'
        "2026-01-03 query \"cash\" \"SELECT account WHERE account ~ '{0}' AND payee = '{1}'\"\n"
    )
    other = unicodedata.normalize("NFD", "Café")
    plugin = (
        "import collections\n"
        "__plugins__ = ['check']\n"
        "Problem = collections.namedtuple('Problem', 'source message entry')\n"
        "def check(entries, options, name):\n"
        "    known = {getattr(entry, 'account', None) for entry in entries}\n"
        "    return entries, [] if name in known else [Problem({'filename': '', 'lineno': 0}, 'unknown', None)]\n"
    )
    out = _export(tmp_path, {"main.bean": text.format(NFD, other), "rules.py": plugin})
    assert (out / "main.bean").read_text() == text.format(NFC, other)
