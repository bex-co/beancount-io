"""A file an encrypted member includes is a ledger file: bea writes and exports it (w1/512).

Beancount decrypts a `.gpg` (or armored `.asc`) member and follows the
includes inside it, but bea built the ledger's file closure from the
ciphertext. A plaintext file that only the encrypted member (or an encrypted
root) includes was refused as "not included" by `update` and
`add`/`import --into`, with advice that broke the ledger once followed;
`price export` left it out and the snapshot failed `check`; and a managed
price include inside the member failed at `<load>:0` while `price status`
said the ledger had none.

Each case runs against the same ledger in plaintext, the control the
encrypted ledger must answer like. A fake `gpg` on PATH stands in for the
real decryption, as in `test_encrypted_include_written_entries.py`.
"""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
OPENS = """\
option "operating_currency" "USD"
include "{include}"
include "bank.bean"

2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Uncategorized USD
2025-01-01 open Equity:Opening-Balances
"""
RENT = """
2025-06-01 * "RENT" "June rent"
  Assets:Bank              -1000.00 USD
  Expenses:Uncategorized    1000.00 USD
"""
BANK = """\
2025-12-30 ! "COFFEE SHOP"
  import-id: "bank:TX-1"
  Assets:Bank              -4.50 USD
  Expenses:Uncategorized    4.50 USD

2025-12-31 balance Assets:Bank -1004.50 USD
"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = "-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
SUFFIX = {"gpg": ".gpg", "armored": ".asc", "plain": ""}
DECRYPTS = '#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n'
NO_KEY = "#!/bin/sh\necho 'gpg: decryption failed: No secret key' >&2\nexit 2\n"


def _secret(books: Path, name: str, text: str, kind: str) -> None:
    """Write `name` as `kind`: plaintext, or ciphertext the fake gpg decrypts to `text`."""
    if kind == "plain":
        (books / name).write_text(text)
        return
    (books / name).write_bytes(CIPHERTEXT if kind == "gpg" else ARMORED.encode())
    (books.parent / "decrypted" / name).write_text(text)


def _books(tmp_path: Path, layout: str, kind: str, *, year: str = 'include "2025-bank.bean"\n') -> tuple[Path, str]:
    """A ledger whose `2025-bank.bean` only an encrypted member (`member`) or the encrypted root (`root`) includes.

    Returns the books folder and the root's file name.
    """
    books = tmp_path / f"{layout}-{kind}"
    (books / "bin").mkdir(parents=True)
    (tmp_path / "decrypted").mkdir(exist_ok=True)
    gpg = books / "bin" / "gpg"
    gpg.write_text(DECRYPTS.format(plain=shlex.quote(str(tmp_path / "decrypted"))))
    gpg.chmod(0o755)
    if layout == "member":
        member = "2025.bean" + SUFFIX[kind]
        root = "main.bean"
        (books / root).write_text(OPENS.format(include=member))
        _secret(books, member, year + RENT, kind)
    else:
        root = "main.bean" + SUFFIX[kind]
        _secret(books, root, OPENS.format(include="2025-bank.bean") + RENT, kind)
    (books / "2025-bank.bean").write_text(BANK)
    (books / "bank.bean").write_text("")
    (books / "export.csv").write_text(
        "Date,Description,Amount,Id\n2025-12-30,COFFEE SHOP,-4.50,TX-1\n2026-01-02,BAGEL,-3.00,TX-2\n"
    )
    return books, root


@pytest.fixture(
    params=[(layout, kind) for layout in ("member", "root") for kind in ("gpg", "armored", "plain")],
    ids=lambda param: "-".join(param),
)
def ledger(request: pytest.FixtureRequest, tmp_path: Path) -> tuple[Path, str]:
    return _books(tmp_path, *request.param)


def _bea(
    books: Path, *args: str, root: str | None = "main.bean", cwd: Path | None = None
) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    env.update(
        PATH=f"{books / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(books.parent / "config"),
        XDG_CACHE_HOME=str(books.parent / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    # Every run starts in the ledger's folder; an encrypted root read from any
    # other is `test_encrypted_root_any_folder.py` (w1/513).
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *(["--file", root] if root else []), *args],
        cwd=cwd or books,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _files(books: Path) -> dict[str, bytes]:
    return {
        str(path.relative_to(books)): path.read_bytes()
        for path in sorted(books.rglob("*"))
        if path.is_file() and "bin" not in path.parts
    }


def _encrypted(books: Path) -> dict[str, bytes]:
    return {name: data for name, data in _files(books).items() if name.endswith((".gpg", ".asc"))}


def test_update_rewrites_the_entry_in_the_included_file(ledger: tuple[Path, str]) -> None:
    books, root = ledger
    sealed = _encrypted(books)

    result = _bea(
        books,
        "update",
        "transaction",
        "--id",
        "bank:TX-1",
        "--account",
        "Expenses:Uncategorized=Equity:Opening-Balances",
        "--apply",
        root=root,
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert "not included by" not in out
    assert "Equity:Opening-Balances" in (books / "2025-bank.bean").read_text()
    assert _encrypted(books) == sealed


def test_add_into_the_included_file_writes_it(ledger: tuple[Path, str]) -> None:
    books, root = ledger
    sealed = _encrypted(books)

    result = _bea(
        books,
        "add",
        "note",
        "--into",
        "2025-bank.bean",
        "--date",
        "2025-12-31",
        "-a",
        "Assets:Bank",
        "--comment",
        "hi",
        root=root,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert (books / "2025-bank.bean").read_text().endswith('2025-12-31 note Assets:Bank "hi"\n')
    assert _encrypted(books) == sealed
    check = _bea(books, "check", root=root)
    assert check.returncode == 0, check.stdout + check.stderr


def test_import_into_the_included_file_writes_only_the_new_row(ledger: tuple[Path, str]) -> None:
    books, root = ledger
    sealed = _encrypted(books)

    result = _bea(
        books,
        "import",
        "export.csv",
        "--csv",
        "auto",
        "--account",
        "Assets:Bank",
        "--into",
        "2025-bank.bean",
        "--apply",
        root=root,
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert "1 ready, 1 exact duplicates" in out
    written = (books / "2025-bank.bean").read_text()
    assert written.count('import-id: "bank:TX-1"') == 1
    assert 'import-id: "bank:TX-2"' in written
    assert _encrypted(books) == sealed


def test_a_write_is_validated_beside_the_encrypted_entries(ledger: tuple[Path, str]) -> None:
    """The staged load reads the candidate where the encrypted file includes it, not the file on disk."""
    books, root = ledger
    before = _files(books)

    # Moves the balance the RENT entry (in the encrypted file) and the coffee add up to.
    result = _bea(
        books,
        "add",
        "transaction",
        "Fee",
        "--into",
        "2025-bank.bean",
        "--date",
        "2025-12-30",
        "-p",
        "Assets:Bank -1.00 USD",
        "-p",
        "Expenses:Uncategorized",
        root=root,
    )

    out = result.stdout + result.stderr
    assert result.returncode == 1, out
    assert "2025-bank.bean:6: Balance failed for 'Assets:Bank': expected -1004.50 USD" in out
    assert _files(books) == before


def test_no_decrypted_text_is_left_on_disk(tmp_path: Path) -> None:
    books, root = _books(tmp_path, "member", "gpg")
    (tmp_path / "decrypted" / "2025.bean.gpg").write_text(
        'include "2025-bank.bean"\n' + RENT.replace("June", "TOPSECRET")
    )

    for args in (
        ("update", "transaction", "--id", "bank:TX-1", "--flag", "*", "--apply"),
        ("add", "note", "--into", "2025-bank.bean", "--date", "2025-12-31", "-a", "Assets:Bank", "-m", "hi"),
    ):
        result = _bea(books, *args, root=root)
        assert result.returncode == 0, result.stdout + result.stderr

    leaked = [
        path
        for folder in (books, tmp_path / "cache")
        if folder.exists()
        for path in folder.rglob("*")
        if path.is_file() and b"TOPSECRET" in path.read_bytes()
    ]
    assert leaked == []


def test_a_write_named_on_the_leaf_goes_through_the_root(tmp_path: Path) -> None:
    books, _ = _books(tmp_path, "member", "gpg")

    result = _bea(
        books, "add", "note", "--date", "2025-12-31", "-a", "Assets:Bank", "-m", "leaf", root="2025-bank.bean"
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert f"2025-bank.bean is included by {books / 'main.bean'}" in out
    assert (books / "2025-bank.bean").read_text().endswith('2025-12-31 note Assets:Bank "leaf"\n')


@pytest.mark.parametrize("layout", ["member", "root"])
def test_without_the_key_a_write_is_refused_as_undecryptable(tmp_path: Path, layout: str) -> None:
    books, root = _books(tmp_path, layout, "gpg")
    (books / "bin" / "gpg").write_text(NO_KEY)
    before = _files(books)

    for args in (
        ("add", "note", "--into", "2025-bank.bean", "--date", "2025-12-31", "-a", "Assets:Bank", "-m", "hi"),
        ("update", "transaction", "--id", "bank:TX-1", "--flag", "*", "--apply"),
    ):
        result = _bea(books, *args, root=root)
        out = result.stdout + result.stderr
        assert result.returncode == 2, out
        assert "cannot be decrypted: gpg: decryption failed: No secret key" in out
        assert "Add include" not in out
        assert _files(books) == before


def test_export_copies_every_file_the_encrypted_member_includes(ledger: tuple[Path, str]) -> None:
    books, root = ledger
    copied = set(_files(books)) - {"export.csv"}
    sealed = _encrypted(books)

    result = _bea(books, "price", "export", "-o", "snap", root=root)

    assert result.returncode == 0, result.stdout + result.stderr
    snap = books / "snap"
    assert set(_files(snap)) == copied
    assert (snap / "2025-bank.bean").read_text() == BANK
    for name, data in sealed.items():
        assert (snap / name).read_bytes() == data, "the export copies ciphertext as it is"
    check = _bea(books, "check", root=str(snap / root), cwd=snap)
    assert check.returncode == 0, check.stdout + check.stderr
    query = _bea(books, "query", "SELECT sum(number) WHERE account = 'Assets:Bank'", root=str(snap / root), cwd=snap)
    assert query.returncode == 0, query.stdout + query.stderr
    assert "-1004.50" in query.stdout


def test_export_follows_a_nested_encrypted_member(tmp_path: Path) -> None:
    books, root = _books(tmp_path, "member", "gpg", year='include "2025-q4.bean.gpg"\ninclude "sub/*.bean"\n')
    _secret(books, "2025-q4.bean.gpg", 'include "2025-bank.bean"\n', "gpg")
    (books / "sub").mkdir()
    (books / "sub" / "a.bean").write_text("")

    result = _bea(books, "price", "export", "-o", "snap", root=root)

    assert result.returncode == 0, result.stdout + result.stderr
    snap = books / "snap"
    assert sorted(_files(snap)) == [
        "2025-bank.bean",
        "2025-q4.bean.gpg",
        "2025.bean.gpg",
        "bank.bean",
        "main.bean",
        "sub/a.bean",
    ]
    check = _bea(books, "check", root=str(snap / "main.bean"), cwd=snap)
    assert check.returncode == 0, check.stdout + check.stderr

    # A refresh over a snapshot holding a file the copied glob would also read.
    (snap / "sub" / "stale.bean").write_text("")
    again = _bea(books, "price", "export", "-o", "snap", "--force", root=root)
    assert again.returncode == 2, again.stdout + again.stderr
    assert 'include "sub/*.bean" would also read ' in again.stderr
    assert "stale.bean in the snapshot" in again.stderr


@pytest.mark.parametrize("kind", ["gpg", "plain"])
@pytest.mark.parametrize("where", ["outside", "absolute"])
def test_export_refuses_an_include_the_ciphertext_copy_cannot_keep(tmp_path: Path, kind: str, where: str) -> None:
    shared = tmp_path / "shared"
    shared.mkdir()
    (shared / "x.bean").write_text("")
    target = "../shared/x.bean" if where == "outside" else str(shared / "x.bean")
    books, root = _books(tmp_path, "member", kind, year=f'include "2025-bank.bean"\ninclude "{target}"\n')

    result = _bea(books, "price", "export", "-o", "snap", root=root)

    out = result.stdout + result.stderr
    if kind == "plain":
        # The control: a plaintext include is rewritten to the copy's own path.
        assert result.returncode == 0, out
        return
    assert result.returncode == 2, out
    assert f'2025.bean.gpg:2 include "{target}"' in out
    assert "move the include to a plaintext ledger file" in out
    assert not (books / "snap").exists()


def test_export_names_a_missing_include_inside_the_encrypted_member(tmp_path: Path) -> None:
    books, root = _books(tmp_path, "member", "gpg", year='include "2025-bank.bean"\ninclude "gone.bean"\n')

    result = _bea(books, "price", "export", "-o", "snap", "--allow-errors", root=root)

    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert '2025.bean.gpg:2 include "gone.bean" — no such file' in out
    assert not (books / "snap").exists()


MANAGED = 'include "https://beancount.io/prices/BTC-USD"\ninclude "2025-bank.bean"\n'


@pytest.mark.parametrize("args", [("check",), ("--json", "check"), ("balance",)])
def test_a_managed_include_in_the_encrypted_member_is_refused_at_its_line(
    tmp_path: Path, args: tuple[str, ...]
) -> None:
    books, root = _books(tmp_path, "member", "gpg", year=MANAGED)

    result = _bea(books, "--offline", *args, root=root)

    out = result.stdout + result.stderr
    assert result.returncode == 1, out
    assert '2025.bean.gpg:1: include \\"https://beancount.io/prices/BTC-USD\\"' in out or (
        '2025.bean.gpg:1: include "https://beancount.io/prices/BTC-USD"' in out
    )
    assert "inside the encrypted file" in out
    assert "move the include to a plaintext ledger file" in out
    assert "<load>:0" not in out
    assert " 1 error(s)" in out, "Beancount never globs the URL as a file"


def test_price_status_lists_the_encrypted_managed_include_as_refused(tmp_path: Path) -> None:
    books, root = _books(tmp_path, "member", "gpg", year=MANAGED)

    result = _bea(books, "--offline", "price", "status", root=root)

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert "Refused URL includes (1), never fetched:" in out
    assert "https://beancount.io/prices/BTC-USD: it is inside the encrypted file" in out
    assert "No managed price includes in this ledger." not in out


@pytest.mark.parametrize("flags", [(), ("--allow-errors",)], ids=["plain", "allow-errors"])
def test_export_refuses_the_encrypted_managed_include(tmp_path: Path, flags: tuple[str, ...]) -> None:
    books, root = _books(tmp_path, "member", "gpg", year=MANAGED)

    result = _bea(books, "--offline", "price", "export", "-o", "snap", *flags, root=root)

    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert '2025.bean.gpg:1 include "https://beancount.io/prices/BTC-USD" is inside an encrypted file' in out
    assert "pass --allow-errors" not in out
    assert not (books / "snap").exists()
