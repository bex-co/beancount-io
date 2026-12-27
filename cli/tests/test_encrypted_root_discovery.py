"""A folder whose root ledger is encrypted is pointed at that root, not at its plaintext include (w1/700).

bea looked for a folder's root among `.bean` and `.beancount` names, so beside
`main.bean.gpg` every hint called the plaintext `2025.bean` it includes "the
one ledger file nothing else includes", and `init --existing .` wrote an
`AGENTS.md` describing that include as the whole ledger. A hint names the
encrypted file and never runs gpg, which can open a passphrase prompt;
`init --existing` decrypts it to describe it, so it reads which files it
includes. A write through such an include says the same instead of advising to
open the root's accounts a second time (w1/702). A fake `gpg` on PATH stands in
for the real decryption and records each call, as in the tests beside this one.
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine.ledger import appending
from bea_engine.protocol import LedgerError
from cli import context, output
from cli.commands.init import _refuse_shadowed_root
from cli.errors import ConflictError

REPO = Path(__file__).resolve().parents[1]
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = b"-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
SIGNATURE = b"-----BEGIN PGP SIGNATURE-----\n\niQEzBAABopaque\n-----END PGP SIGNATURE-----\n"
CALLED = '#!/bin/sh\nfor arg; do last=$arg; done\necho "$last" >> {log}\n'
DECRYPTS = CALLED + 'exec /bin/cat {plain}/"$(basename "$last")"\n'
FAILS = CALLED + "echo 'gpg: decryption failed: No secret key' >&2\nexit 2\n"

OPENS = '2025-01-01 open Assets:Bank USD\n2025-01-01 open Expenses:Food USD\noption "operating_currency" "USD"\n'
LUNCH = '2025-02-01 * "Lunch"\n  Assets:Bank  -5 USD\n  Expenses:Food  5 USD\n'
ENCRYPTED_ROOT = {"main.bean.gpg": 'include "2025.bean"\n' + OPENS, "2025.bean": LUNCH}
NEW_BOOKS = "To start new books, run bea init books --currency USD."

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _books(tmp_path: Path, files: dict[str, str], *, gpg: str = DECRYPTS) -> Path:
    """`books/` holding `files`, each `.gpg` or `.asc` one as ciphertext; base names must differ."""
    books = tmp_path / "books"
    for folder in (books, tmp_path / "bin", tmp_path / "decrypted"):
        folder.mkdir()
    (books / ".git").mkdir()
    for name, text in files.items():
        path = books / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.suffix.lower() in {".gpg", ".asc"}:
            path.write_bytes(CIPHERTEXT if path.suffix.lower() == ".gpg" else ARMORED)
            (tmp_path / "decrypted" / path.name).write_text(text)
        else:
            path.write_text(text)
    _use_gpg(tmp_path, gpg)
    return books


def _use_gpg(tmp_path: Path, script: str) -> None:
    gpg = tmp_path / "bin" / "gpg"
    quoted = {name: shlex.quote(str(tmp_path / name)) for name in ("decrypted", "gpg.log")}
    gpg.write_text(script.format(plain=quoted["decrypted"], log=quoted["gpg.log"]))
    gpg.chmod(0o755)


def _decrypted(tmp_path: Path) -> set[str]:
    """The names of the files gpg was asked to decrypt."""
    log = tmp_path / "gpg.log"
    return {Path(line).name for line in log.read_text().splitlines()} if log.exists() else set()


def _bea(tmp_path: Path, folder: Path, *args: str) -> subprocess.CompletedProcess[str]:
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
        PYTHONPATH=str(REPO / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=folder,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _refused(result: subprocess.CompletedProcess[str], folder: Path, code: int = 2) -> str:
    """The refusal's one line, with no agent file written."""
    assert result.returncode == code, result.stdout + result.stderr
    assert not (folder / "AGENTS.md").exists() and not (folder / "CLAUDE.md").exists()
    return result.stderr.strip().removeprefix("Error: ")


def _hint(monkeypatch: pytest.MonkeyPatch, folder: Path) -> str:
    """What a bare command in `folder` is told to run."""
    monkeypatch.chdir(folder)
    return context._way_forward()


def test_hints_name_the_encrypted_root_and_never_run_gpg(tmp_path: Path) -> None:
    books = _books(tmp_path, ENCRYPTED_ROOT, gpg=FAILS)

    plain = _refused(_bea(tmp_path, books, "check"), books)
    as_json = _bea(tmp_path, books, "--json", "list", "transaction")
    directory = _refused(_bea(tmp_path, books, "--file", ".", "check"), books)
    doctor = _refused(_bea(tmp_path, books, "doctor", "lex", "."), books)
    leaf = _bea(tmp_path, books, "--file", "2025.bean", "check")
    new = _refused(_bea(tmp_path, books, "--no-input", "init", ".", "--currency", "USD"), books, 4)

    hint = (
        "Found several ledger files here (main.bean.gpg, 2025.bean). An encrypted one may include the others, and "
        "bea has not looked inside: pass the root one with --file, for example --file main.bean.gpg."
    )
    assert plain.endswith(hint)
    assert json.loads(as_json.stdout or as_json.stderr)["error"]["message"].endswith(hint)
    among = (
        "one of the ledger files there (main.bean.gpg, 2025.bean; an encrypted one may include the others, and bea "
        "has not looked inside), for example "
    )
    assert directory.endswith(f"Point --file to its root ledger, {among}--file main.bean.gpg.")
    assert doctor.endswith(f"Pass its root ledger instead, {among}bea doctor lex main.bean.gpg.")
    assert leaf.returncode == 1 and "unknown account 'Assets:Bank'" in leaf.stderr
    assert leaf.stderr.strip().endswith(
        "main.bean.gpg beside 2025.bean is encrypted, and bea has not looked inside; if it includes 2025.bean, run "
        f"with --file {books / 'main.bean.gpg'} to read the whole ledger."
    )
    assert f"the ledger files in {books}." in new
    assert new.endswith(f"bea init --existing {books / 'main.bean.gpg'}") and not (books / "main.bean").exists()
    assert _decrypted(tmp_path) == set()

    # The command they name loads the whole ledger.
    _use_gpg(tmp_path, DECRYPTS)
    followed = _bea(tmp_path, books, "--file", "main.bean.gpg", "check")
    assert followed.returncode == 0, followed.stderr


@pytest.mark.parametrize("root", ["main.bean.gpg", "books.beancount.asc", "Main.BEAN.gpg", "main.bean.GPG"])
def test_a_folder_with_only_an_encrypted_ledger_is_not_offered_new_books(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, root: str
) -> None:
    books = _books(tmp_path, {root: OPENS}, gpg=FAILS)
    (books / "documents").mkdir()
    (books / ".hidden.bean.gpg").write_bytes(CIPHERTEXT)

    assert _hint(monkeypatch, books) == (
        f"Found {root} here, an encrypted ledger file: pass --file {root}, or set BEA_FILE."
    )
    assert output.directory_root_hint(books) == (books / root, "")
    with pytest.raises(ConflictError, match="the root ledger in .* would read it instead"):
        _refuse_shadowed_root(books / "main.bean")
    assert _hint(monkeypatch, books / "documents") == (
        f"This folder is inside the books whose root is ../{root}: pass --file ../{root}, or set BEA_FILE."
    )


def test_only_a_file_the_loader_would_decrypt_counts(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    books = _books(tmp_path, {})
    (books / "home.bean.asc").write_bytes(SIGNATURE)
    (books / "notes.gpg").write_bytes(CIPHERTEXT)
    (books / "old.bean.gpg").mkdir()
    assert _hint(monkeypatch, books) == NEW_BOOKS
    (books / "home.bean").write_text(OPENS)
    assert _hint(monkeypatch, books).startswith("Found home.bean here, the one ledger file nothing else includes: ")


def test_an_encrypted_include_of_a_plaintext_root_leaves_the_hints_as_they_were(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    books = _books(tmp_path, {"home.bean": 'include "private.bean.gpg"\n' + OPENS, "private.bean.gpg": LUNCH})
    assert _hint(monkeypatch, books) == (
        "Found home.bean here, the one ledger file nothing else includes: pass --file home.bean, or set BEA_FILE."
    )
    assert output.directory_root_hint(books) == (books / "home.bean", "")
    described = _bea(tmp_path, books, "--json", "init", "--existing", ".")
    assert json.loads(described.stdout)["data"]["root"] == str(books / "home.bean"), described.stderr


def test_a_bare_command_still_loads_main_bean(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    books = _books(tmp_path, {"main.bean.gpg": OPENS, "main.beancount": OPENS}, gpg=FAILS)
    monkeypatch.chdir(books)
    monkeypatch.delenv("BEA_FILE", raising=False)
    assert context.RunContext().entry_file() == books / "main.beancount"
    assert output.directory_root_hint(books) == (books / "main.beancount", "")
    (books / "main.bean").write_text(OPENS)
    assert context.RunContext().entry_file() == books / "main.bean"


@pytest.mark.parametrize("suffix", ["gpg", "asc"])
def test_init_existing_describes_the_encrypted_root_of_a_folder(tmp_path: Path, suffix: str) -> None:
    root = f"main.bean.{suffix}"
    books = _books(tmp_path, {root: 'include "20*.bean"\n' + OPENS, "2024.bean": "", "2025.bean": LUNCH})

    result = _bea(tmp_path, books, "init", "--existing", ".")

    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith(f"Read {root}: 3 files, 2 open accounts, ")
    agents = (books / "AGENTS.md").read_text()
    assert f"The root file is\n`{root}`; it includes 2 other files: `2024.bean`, `2025.bean`" in agents
    assert "Expenses:Food" not in agents
    for name in ("AGENTS.md", "CLAUDE.md"):
        (books / name).unlink()
    named = _bea(tmp_path, books, "init", "--existing", root)
    assert (named.stdout, named.stderr) == (result.stdout, result.stderr)
    assert (books / "AGENTS.md").read_text() == agents


def test_init_existing_refuses_what_an_encrypted_root_includes(tmp_path: Path) -> None:
    # The root's own opens are read from its plaintext: its ciphertext defines nothing.
    months = {"2025/01.bean": LUNCH, "2025/02.bean": "2025-01-01 open Assets:Cash\n"}
    books = _books(tmp_path, {"main.bean.gpg": 'include "2025.bean"\ninclude "2025/*.bean"\n' + OPENS, **months})
    (books / "2025.bean").write_text(LUNCH)
    root = books / "main.bean.gpg"
    remedy = (
        f"included by {root}, the root of the ledger. Run bea init --existing {root} to describe the whole "
        "ledger. Nothing was written."
    )

    beside = _refused(_bea(tmp_path, books, "init", "--existing", "2025.bean"), books)
    named = _refused(_bea(tmp_path, books / "2025", "--file", "02.bean", "init", "--existing"), books / "2025")
    folder = _refused(_bea(tmp_path, books / "2025", "init", "--existing", "."), books / "2025")

    assert beside == f"2025.bean is {remedy}"
    assert named == f"02.bean is {remedy}"
    assert folder == f"The ledger files in {books / '2025'} are {remedy}"


def test_a_plaintext_root_whose_opens_are_encrypted_is_named_for_its_include(tmp_path: Path) -> None:
    root = 'include "accounts.bean.gpg"\ninclude "2025.bean"\n'
    books = _books(tmp_path, {"home.bean": root, "accounts.bean.gpg": OPENS, "2025.bean": LUNCH})
    refused = _refused(_bea(tmp_path, books, "init", "--existing", "2025.bean"), books)
    assert refused.startswith(f"2025.bean is included by {books / 'home.bean'}, the root of the ledger.")


def test_an_unrelated_plaintext_ledger_beside_an_encrypted_one_is_asked_about(tmp_path: Path) -> None:
    books = _books(tmp_path, {**ENCRYPTED_ROOT, "home.bean": OPENS + LUNCH})

    asked = _refused(_bea(tmp_path, books, "init", "--existing", "."), books)
    home = _bea(tmp_path, books, "--json", "init", "--existing", "home.bean")

    # The include is no candidate once the encrypted root is read.
    assert asked == (
        f"{books} holds several ledger files that no other file includes (main.bean.gpg, home.bean) and no main.bean. "
        f"Name the root: bea init --existing {books}/main.bean.gpg"
    )
    assert json.loads(home.stdout)["data"]["root"] == str(books / "home.bean"), home.stderr


def test_a_file_gpg_cannot_decrypt_stops_init_existing_before_it_writes(tmp_path: Path) -> None:
    books = _books(tmp_path, {**ENCRYPTED_ROOT, "2025/01.bean": LUNCH}, gpg=FAILS)
    root = books / "main.bean.gpg"

    folder = _refused(_bea(tmp_path, books, "init", "--existing", "."), books)
    beside = _refused(_bea(tmp_path, books, "init", "--existing", "2025.bean"), books)
    below = _refused(_bea(tmp_path, books / "2025", "init", "--existing", "."), books / "2025")

    reason = f"Ledger file '{root}' cannot be decrypted: gpg: decryption failed: No secret key"
    assert folder.startswith(f"{reason}. Make gpg and the key that encrypted it available ")
    assert folder.endswith("Nothing was written.")
    assert beside.startswith(f"{reason}, so bea cannot tell whether it includes 2025.bean. ")
    assert beside.endswith(f"or move it out of {books} if it is not part of this ledger. Nothing was written.")
    assert below.startswith(f"{reason}, so bea cannot tell whether it includes 01.bean. ")


def test_a_complete_main_bean_is_described_without_opening_its_encrypted_backup(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean": OPENS + LUNCH, "main.bean.gpg": OPENS + LUNCH}, gpg=FAILS)
    described = _bea(tmp_path, books, "--json", "init", "--existing", ".")
    assert json.loads(described.stdout)["data"]["root"] == str(books / "main.bean"), described.stderr
    assert _decrypted(tmp_path) == set()

    # One that lacks the opens it needs is part of another ledger.
    for name in ("AGENTS.md", "CLAUDE.md"):
        (books / name).unlink()
    (books / "main.bean").write_text(LUNCH)
    failed = _bea(tmp_path, books, "check")
    assert failed.returncode == 1 and "main.bean.gpg" not in failed.stderr
    assert "cannot tell whether it includes main.bean" in _refused(
        _bea(tmp_path, books, "init", "--existing", "."), books
    )
    _use_gpg(tmp_path, DECRYPTS)
    (tmp_path / "decrypted" / "main.bean.gpg").write_text('include "main.bean"\n' + OPENS)
    included = _refused(_bea(tmp_path, books, "init", "--existing", "."), books)
    assert included.startswith(f"main.bean is included by {books / 'main.bean.gpg'}, the root of the ledger.")


def test_an_encrypted_ledger_in_a_folder_beside_is_not_opened(tmp_path: Path) -> None:
    books = _books(tmp_path, {"mine/home.bean": OPENS, "theirs/main.bean.gpg": OPENS}, gpg=FAILS)
    result = _bea(tmp_path, books / "mine", "init", "--existing", ".")
    assert result.returncode == 0, result.stderr
    assert _decrypted(tmp_path) == set()


def test_a_refusal_names_no_file_that_only_an_encrypted_one_names(tmp_path: Path) -> None:
    outside = tmp_path / "sekrit-place"
    outside.mkdir()
    (outside / "more.gpg").write_bytes(CIPHERTEXT)
    files = {**ENCRYPTED_ROOT, "main.bean.gpg": 'include "../sekrit-place/more.gpg"\n' + OPENS}
    # No plaintext stands in for `more.gpg`, so decrypting it fails.
    books = _books(tmp_path, files)

    folder = _refused(_bea(tmp_path, books, "init", "--existing", "."), books)
    beside = _refused(_bea(tmp_path, books, "init", "--existing", "2025.bean"), books)

    assert folder.startswith(
        f"A file that only an encrypted file of {books / 'main.bean.gpg'} names cannot be decrypted"
    )
    assert beside.startswith(f"Ledger file '{books / 'main.bean.gpg'}' includes a file that cannot be decrypted: ")
    assert "sekrit" not in folder + beside


def test_guards_and_writes_do_not_decrypt_or_stop_at_an_encrypted_ledger(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {"home.bean": 'include "vault/2026/*.bean"\n' + OPENS, "vault/old.bean.gpg": OPENS, "vault/own.bean": OPENS},
        gpg=FAILS,
    )
    (books / "vault" / "2026").mkdir()
    assert output.nearby_ledgers(books / "vault" / "2026") == [books / "vault" / "own.bean"]
    (books / "vault" / "own.bean").unlink()
    assert output.nearby_ledgers(books / "vault" / "2026") == [books / "home.bean"]

    (books / "vault" / "own.bean").write_text(OPENS)
    note = ("add", "note", "--message", "Checked", "--account", "Assets:Bank", "--date", "2025-07-01")
    added = _bea(tmp_path, books / "vault", "--file", "own.bean", *note)
    assert added.returncode == 0, added.stderr
    assert _decrypted(tmp_path) == set()


TEA = ("add", "transaction", "Tea", "--date", "2025-03-01", "-p", "Expenses:Food 3 USD", "-p", "Assets:Bank")


def _open(account: str) -> tuple[str, ...]:
    return ("add", "open", "--account", account, "--date", "2025-01-01")


def _unread(books: Path, name: str, root: str = "main.bean.gpg") -> str:
    """What a write on `name` that needs an account from the unread `root` is told."""
    holds = "is encrypted" if root.endswith(".gpg") else "includes an encrypted file"
    return (
        f"{root} beside {name} {holds}, and bea has not looked inside; if it includes {name}, run against that root: "
        f"bea --file {books / root} <command> --into {name}. Otherwise {name} must open the accounts it uses."
    )


def _may_open(books: Path, name: str, account: str) -> str:
    return (
        f"main.bean.gpg beside {name} is encrypted, and bea has not looked inside; if it includes {name}, it may "
        f"already open {account}, and a second open of an account is an error. To check, run bea --file "
        f"{books / 'main.bean.gpg'} check."
    )


def test_a_write_on_an_include_names_its_encrypted_root_instead_of_opening_the_accounts_again(tmp_path: Path) -> None:
    books = _books(tmp_path, ENCRYPTED_ROOT, gpg=FAILS)

    refused = _bea(tmp_path, books, "--file", "2025.bean", *TEA)
    as_json = _bea(tmp_path, books, "--json", "--file", "2025.bean", *TEA)
    opening = _bea(tmp_path, books, "--file", "2025.bean", *_open("Assets:Bank"))
    updating = _bea(
        tmp_path, books, "--file", "2025.bean", "update", "transaction", "--id", "2025.bean:1", "--flag", "!"
    )

    details = json.loads(as_json.stdout or as_json.stderr)["error"]["details"]
    assert [line.rpartition("unknown account ")[2] for line in details[:-1]] == [
        "'Assets:Bank' Same problem in 1 more place of the proposed append.",
        "'Expenses:Food' Same problem in 1 more place of the proposed append.",
    ]
    assert details[-1] == _unread(books, "2025.bean")
    for result in (refused, opening, updating):
        assert result.returncode == 1, result.stdout
        assert result.stderr.count("main.bean.gpg beside") == 1
        assert result.stderr.strip().endswith(_unread(books, "2025.bean"))
        assert "add open" not in result.stderr
    assert (books / "2025.bean").read_text() == LUNCH
    assert _decrypted(tmp_path) == set()

    # The command it names writes, and the whole ledger still passes.
    _use_gpg(tmp_path, DECRYPTS)
    followed = _bea(tmp_path, books, "--file", str(books / "main.bean.gpg"), *TEA, "--into", "2025.bean")
    assert followed.returncode == 0, followed.stderr
    assert '"Tea"' in (books / "2025.bean").read_text()
    checked = _bea(tmp_path, books, "--file", "main.bean.gpg", "check")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_add_open_beside_an_encrypted_root_writes_and_says_how_to_check(tmp_path: Path) -> None:
    books = _books(tmp_path, ENCRYPTED_ROOT, gpg=FAILS)

    first = _bea(tmp_path, books, "--json", "--file", "2025.bean", *_open("Assets:Bank"), "--allow-errors")
    # The file opens every account it uses once this one is written.
    last = _bea(tmp_path, books, "--file", "2025.bean", *_open("Expenses:Food"))

    assert first.returncode == last.returncode == 0, first.stderr + last.stderr
    assert json.loads(first.stdout)["data"]["warnings"][1:] == [
        _unread(books, "2025.bean"),
        _may_open(books, "2025.bean", "Assets:Bank"),
    ]
    assert last.stderr.strip() == _may_open(books, "2025.bean", "Expenses:Food")
    assert _decrypted(tmp_path) == set()

    _use_gpg(tmp_path, DECRYPTS)
    checked = _bea(tmp_path, books, "--file", str(books / "main.bean.gpg"), "check")
    assert checked.returncode == 1 and "Duplicate open directive for Assets:Bank" in checked.stderr


@pytest.mark.parametrize(
    ("status", "args"),
    [
        (1, ("add", "balance", "-a", "Assets:Bank", "--amount", "8 USD", "--date", "2026-02-01")),
        (1, ("add", "close", "-a", "Assets:Bank", "--date", "2026-02-01")),
        (2, ("add", "custom", "-t", "budget", *("-v", "account:Expenses:Food"), *("-v", "text:monthly"))),
        (1, ("add", "transactions", "--from", "rows.json")),
        (2, ("import", "bank.csv", "--csv", "auto", "--account", "Assets:Bank")),
        (0, ("import", "euro.csv", "--csv", "auto", "--account", "Assets:Bank")),
    ],
    ids=["balance", "close", "budget", "bulk", "import-no-currency", "import-blocked"],
)
@pytest.mark.parametrize("as_json", [False, True], ids=["text", "json"])
def test_every_write_on_a_new_include_names_the_encrypted_root(
    tmp_path: Path, status: int, args: tuple[str, ...], as_json: bool
) -> None:
    # A new year's file, which opens nothing and posts nothing yet.
    books = _books(tmp_path, {"main.bean.gpg": 'include "20*.bean"\n' + OPENS, "2026.bean": ""}, gpg=FAILS)
    postings = [
        {"account": "Expenses:Food", "units": {"number": "3", "currency": "USD"}},
        {"account": "Assets:Bank", "units": {"number": "-3", "currency": "USD"}},
    ]
    (books / "rows.json").write_text(json.dumps([{"date": "2026-02-01", "narration": "Tea", "postings": postings}]))
    (books / "bank.csv").write_text("Date,Description,Amount\n2026-02-01,Tea,-3.00\n")
    (books / "euro.csv").write_text("Date,Description,Amount,Currency\n2026-02-01,Tea,-3.00,EUR\n")
    if "budget" in args:
        args = (*args, "-v", "amount:300 USD", "--date", "2026-02-01")

    result = _bea(tmp_path, books, *(["--json"] if as_json else []), "--file", "2026.bean", *args)

    answer = result.stdout + result.stderr
    assert result.returncode == status, answer
    assert _unread(books, "2026.bean") in answer
    assert "add open" not in answer
    assert (books / "2026.bean").read_text() == ""
    assert _decrypted(tmp_path) == set()


def test_text_ask_proposes_gets_the_same_notes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    books = _books(tmp_path, {**ENCRYPTED_ROOT, "2026.bean": ""}, gpg=FAILS)
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")

    with pytest.raises(LedgerError) as refused:
        appending.answer(books / "2025.bean", LUNCH, dry_run=True)
    proposed = appending.answer(books / "2026.bean", OPENS.partition("option")[0] + LUNCH, dry_run=True)

    assert refused.value.details[-1] == _unread(books, "2025.bean")
    assert not any("add open" in line for line in refused.value.details)
    assert proposed["warnings"] == [_may_open(books, "2026.bean", "Assets:Bank, Expenses:Food")]
    assert _decrypted(tmp_path) == set()


def test_an_unrelated_encrypted_ledger_changes_no_write_on_a_complete_one(tmp_path: Path) -> None:
    complete = OPENS + LUNCH
    books = _books(tmp_path, {"other.bean.gpg": OPENS, "home.bean": complete, "main.bean": ""}, gpg=FAILS)

    written = _bea(tmp_path, books, "--file", "home.bean", *TEA)
    opened = _bea(tmp_path, books, "--file", "home.bean", *_open("Assets:Cash"))
    typo = ("add", "note", "-a", "Assets:Wallet", "-m", "x", "--date", "2025-07-01")
    unknown = _bea(tmp_path, books, "--file", "home.bean", *typo)
    # A `main.bean` is a root by its name, and the encrypted file no more than its neighbor.
    default = _bea(tmp_path, books, *typo)

    assert (written.returncode, written.stderr) == (opened.returncode, opened.stderr) == (0, "")
    for result, bea in ((unknown, "bea --file home.bean"), (default, "bea")):
        assert result.returncode == 1
        assert result.stderr.strip().endswith(
            f"To create it, use {bea} add open --account Assets:Wallet --date YYYY-MM-DD."
        )
        assert "encrypted" not in result.stderr
    assert _decrypted(tmp_path) == set()


def test_an_encrypted_root_is_named_from_a_year_folder_below_it(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean.gpg": 'include "2025/*.bean"\n' + OPENS, "2025/01.bean": LUNCH}, gpg=FAILS)
    clause = "../main.bean.gpg is encrypted, and bea has not looked inside; if it includes 01.bean, run "
    root = books / "main.bean.gpg"

    read = _bea(tmp_path, books / "2025", "--file", "01.bean", "check")
    write = _bea(tmp_path, books / "2025", "--file", "01.bean", *TEA)

    assert read.stderr.strip().endswith(f"{clause}with --file {root} to read the whole ledger.")
    assert write.stderr.strip().endswith(
        f"{clause}against that root: bea --file {root} <command> --into 2025/01.bean. Otherwise 01.bean must open the "
        "accounts it uses."
    )
    assert _decrypted(tmp_path) == set()


def test_a_write_is_checked_against_a_plaintext_root_whose_accounts_are_encrypted(tmp_path: Path) -> None:
    root = 'include "accounts.bean.gpg"\ninclude "2025.bean"\n'
    books = _books(tmp_path, {"home.bean": root, "accounts.bean.gpg": OPENS, "2025.bean": LUNCH}, gpg=FAILS)

    unreadable = _bea(tmp_path, books, "--file", "2025.bean", *TEA)
    _use_gpg(tmp_path, DECRYPTS)
    written = _bea(tmp_path, books, "--file", "2025.bean", *TEA)
    opened = _bea(tmp_path, books, "--file", "2025.bean", *_open("Assets:Bank"))

    # The file to run with is the root, not the encrypted one it includes.
    assert unreadable.returncode == 1
    assert unreadable.stderr.strip().endswith(_unread(books, "2025.bean", "home.bean"))
    assert written.returncode == 0, written.stderr
    assert "is checked against that whole ledger" in written.stderr
    assert opened.returncode == 1 and "Duplicate open directive for Assets:Bank" in opened.stderr


def test_wording_a_message_never_runs_gpg_on_a_file_a_ledger_nearby_includes(tmp_path: Path) -> None:
    hidden = {"home.bean": 'include "private.bean.gpg"\n' + OPENS, "private.bean.gpg": 'include "2025.bean"\n'}
    books = _books(tmp_path, {**hidden, "2025.bean": LUNCH, "whole.bean": OPENS})

    checked = _bea(tmp_path, books, "--file", "2025.bean", "check")
    listed = _bea(tmp_path, books, "--file", "2025.bean", "list", "transaction")
    into = _bea(tmp_path, books, "--file", "2025.bean", *TEA, "--into", "2025.bean")
    typo = _bea(tmp_path, books, "--file", "whole.bean", *TEA[:-1], "Assets:Bnk", "--into", "whole.bean")

    read = (
        "home.bean beside 2025.bean includes an encrypted file, and bea has not looked inside; if it includes "
        f"2025.bean, run with --file {books / 'home.bean'} to read the whole ledger."
    )
    assert checked.stderr.strip().endswith(read)
    assert read in listed.stderr
    assert into.stderr.strip().endswith(_unread(books, "2025.bean", "home.bean"))
    assert typo.returncode == 1 and "Did you mean Assets:Bank? To create it, use " in typo.stderr
    assert _decrypted(tmp_path) == set()

    # Which ledger a write is checked against still depends on what gpg shows.
    written = _bea(tmp_path, books, "--file", "2025.bean", *TEA)
    assert written.returncode == 0, written.stderr
    assert f"2025.bean is included by {books / 'home.bean'}; " in written.stderr
