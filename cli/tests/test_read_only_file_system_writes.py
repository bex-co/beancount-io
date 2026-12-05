"""A ledger on a read-only file system is refused as the filesystem refusing, on every write (w1/529).

A `:ro` container mount, a mounted backup or disk image: `add` and `update
transaction` exited 3 telling the user to change the file's permissions,
which such a mount refuses too, while `add transactions`, `import --apply`,
`update transactions --apply` and `format -i` called it a staged copy that
could not be written, with the validation exit status 1. CI cannot mount a
volume, so the mount is simulated where bea meets it: `statvfs` reports
`ST_RDONLY`, `access` denies writing, and creating a file or directory answers
`EROFS`.

`init`, `price export`, `doctor roundtrip`, the write lock and the engine
install directory kept the permission wording, "make the directory writable",
which a read-only mount refuses too (w1/532).
"""

from __future__ import annotations

import errno
import os
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from bea_engine import importing, initiating, managed_load, protocol, query
from bea_engine.ledger import adding, formatting, updating
from bea_engine.ledger import write as ledger_write
from cli import agent_guidance, errors, output, utils
from cli.commands import doctor
from cli.commands import init as init_command
from cli.engine import provision

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="statvfs and EROFS are POSIX")

MAIN = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
include "accounts.bean"
2026-01-05 * "Shop" "Groceries"
  Expenses:Food 45.60 USD
  Assets:Cash
"""
ACCOUNTS = "2026-01-01 open Assets:Bank USD\n"
REFUSAL = (
    "Cannot write {file}: it is on a read-only file system. Nothing was written; use a writable disk "
    "or remount the volume read-write, then retry."
)
ROW = {
    "date": "2026-02-03",
    "narration": "Lunch",
    "postings": [{"account": "Expenses:Food", "amount": "3 USD"}, {"account": "Assets:Cash"}],
}


class _ReadOnlyStatvfs:
    def __init__(self, real: os.statvfs_result) -> None:
        self.f_flag = real.f_flag | os.ST_RDONLY


def _mount_read_only(
    monkeypatch: pytest.MonkeyPatch, directory: Path, *, statvfs: bool = True, create: bool = True
) -> None:
    """Make `directory` behave as a read-only mount for this process."""
    root = os.path.realpath(directory)

    def within(path: Any) -> bool:
        if not isinstance(path, (str, bytes, os.PathLike)):
            return False
        real = os.path.realpath(os.fsdecode(path))
        return real == root or real.startswith(root + os.sep)

    real_statvfs, real_access, real_open, real_mkdir = os.statvfs, os.access, os.open, os.mkdir

    def read_only_statvfs(path: Any) -> Any:
        status = real_statvfs(path)
        return _ReadOnlyStatvfs(status) if within(path) else status

    def no_write_access(path: Any, mode: int, **kwargs: Any) -> bool:
        if within(path) and mode & os.W_OK:
            return False
        return real_access(path, mode, **kwargs)

    def refusing_open(path: Any, flags: int, *args: Any, **kwargs: Any) -> int:
        if within(path) and flags & (os.O_CREAT | os.O_WRONLY | os.O_RDWR):
            raise OSError(errno.EROFS, os.strerror(errno.EROFS), os.fsdecode(path))
        return real_open(path, flags, *args, **kwargs)

    def refusing_mkdir(path: Any, *args: Any, **kwargs: Any) -> None:
        if within(path):
            raise OSError(errno.EROFS, os.strerror(errno.EROFS), os.fsdecode(path))
        real_mkdir(path, *args, **kwargs)

    if statvfs:
        monkeypatch.setattr(os, "statvfs", read_only_statvfs)
        monkeypatch.setattr(os, "access", no_write_access)
    if create:
        monkeypatch.setattr(os, "open", refusing_open)
        monkeypatch.setattr(os, "mkdir", refusing_mkdir)


@pytest.fixture
def books(tmp_path: Path) -> Path:
    directory = (tmp_path / "books").resolve()
    directory.mkdir()
    (directory / "main.bean").write_text(MAIN)
    (directory / "accounts.bean").write_text(ACCOUNTS)
    return directory


def _import_apply(ledger: Path) -> Any:
    source = ledger.parent.parent / "bank.csv"
    source.write_text("Date,Amount,Description\n2026-02-01,-12.50,Coffee shop\n")
    return importing.answer(
        ledger,
        source,
        csv_mapping="date=Date,narration=Description,amount=Amount",
        csv_account="Assets:Cash",
        default_account="Expenses:Food",
        apply=True,
    )


WRITES: dict[str, tuple[str, Callable[[Path], Any]]] = {
    "add-transaction": (
        "main.bean",
        lambda main: adding.answer(main, "transaction", ROW | {"postings": ["Expenses:Food 3 USD", "Assets:Cash"]}),
    ),
    "add-open-into": (
        "accounts.bean",
        lambda main: adding.answer(
            main, "open", {"date": "2026-01-01", "account": "Assets:New"}, into=main.parent / "accounts.bean"
        ),
    ),
    "add-transactions": ("main.bean", lambda main: adding.answer(main, "transactions", {"rows": [ROW]})),
    "import-apply": ("main.bean", _import_apply),
    "update-transaction": (
        "main.bean",
        lambda main: updating.answer(main, "transaction", {"id": f"{main}:5", "narration": "Hi"}, apply=True),
    ),
    "update-transactions": (
        "main.bean",
        lambda main: updating.answer(
            main, "transactions", {"rows": [{"id": f"{main}:5", "narration": "Z"}]}, apply=True
        ),
    ),
    "format-in-place": (
        "main.bean",
        lambda main: formatting.format_files(
            [main], in_place=True, prefix_width=None, num_width=None, currency_column=None
        ),
    ),
}


@pytest.mark.parametrize("write", list(WRITES))
def test_every_write_refuses_a_read_only_mount_in_one_sentence(
    books: Path, monkeypatch: pytest.MonkeyPatch, write: str
) -> None:
    named, run = WRITES[write]
    before = {path.name: path.read_bytes() for path in books.iterdir()}
    _mount_read_only(monkeypatch, books)

    with pytest.raises(protocol.EngineError) as refused:
        run(books / "main.bean")

    assert type(refused.value) is protocol.AuthError, str(refused.value)
    assert refused.value.exit_code == 3
    assert str(refused.value) == REFUSAL.format(file=books / named)
    monkeypatch.undo()
    assert {path.name: path.read_bytes() for path in books.iterdir()} == before


def test_format_in_place_reports_the_file_as_failed(books: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    main = books / "main.bean"
    _mount_read_only(monkeypatch, books)

    with pytest.raises(protocol.AuthError) as refused:
        formatting.format_files([main], in_place=True, prefix_width=None, num_width=None, currency_column=None)

    assert refused.value.result is not None
    assert refused.value.result["failed"] == [{"file": str(main), "errors": [REFUSAL.format(file=main)]}]


@pytest.mark.parametrize("where", ["pre-check", "staged-copy"])
def test_either_sign_of_the_mount_is_enough(books: Path, monkeypatch: pytest.MonkeyPatch, where: str) -> None:
    # A single add meets the pre-check first and a batch the staged copy; each
    # must say the same thing when it is the one that notices.
    main = books / "main.bean"
    _mount_read_only(monkeypatch, books, statvfs=where == "pre-check", create=where == "staged-copy")

    with pytest.raises(protocol.AuthError) as refused:
        if where == "pre-check":
            ledger_write.require_writable(main)
        else:
            with ledger_write.candidate_file(main, MAIN):
                pass

    assert str(refused.value) == REFUSAL.format(file=main)


def test_a_permission_refusal_keeps_its_own_advice(books: Path) -> None:
    main = books / "main.bean"
    main.chmod(0o444)
    try:
        with pytest.raises(protocol.AuthError, match="Change its permissions explicitly"):
            ledger_write.require_writable(main)
    finally:
        main.chmod(0o644)


def test_a_read_that_stages_says_the_directory_is_read_only(books: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    main = books / "main.bean"
    _mount_read_only(monkeypatch, books)

    with pytest.raises(protocol.AuthError) as refused:
        with managed_load._shadow(main, MAIN, main, []):
            pass

    assert str(refused.value) == (
        f"Cannot read {main}: resolving its include files needs a temporary copy beside each ledger file, "
        f"and the directory {books} is on a read-only file system. Copy the ledger to a writable disk and "
        "retry. Nothing was changed."
    )


def test_an_output_destination_on_a_read_only_mount(books: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    fresh, existing = books / "out.txt", books / "accounts.bean"
    _mount_read_only(monkeypatch, books)

    for destination in (fresh, existing):
        with pytest.raises(errors.AuthError) as refused:
            output.require_writable_destination(destination)
        assert str(refused.value) == REFUSAL.format(file=destination)

    # The export writer, past the pre-check, says the same with the same status.
    with pytest.raises(errors.AuthError) as staged:
        utils.atomic_write(fresh, "text\n", export=True)
    assert str(staged.value) == REFUSAL.format(file=fresh)
    monkeypatch.undo()
    assert not fresh.exists()
    assert not [path for path in books.iterdir() if path.name.startswith(".bea-")]


def test_agent_files_on_a_read_only_mount_are_a_permission_refusal(tmp_path: Path) -> None:
    refused = agent_guidance.AgentFilesRefused(
        tmp_path / "AGENTS.md",
        OSError(errno.EROFS, os.strerror(errno.EROFS)),
        {"AGENTS.md": "failed", "CLAUDE.md": "skipped"},
    )

    error = refused.error(refused.says("nothing was written."))

    assert isinstance(error, errors.AuthError)
    assert str(error) == f"Cannot write {tmp_path / 'AGENTS.md'} (Read-only file system); nothing was written."


def _contents(directory: Path) -> dict[str, bytes | None]:
    return {
        str(path.relative_to(directory)): path.read_bytes() if path.is_file() else None
        for path in sorted(directory.rglob("*"))
    }


@pytest.mark.parametrize("where", ["existing-directory", "new-directory"])
def test_init_refuses_a_read_only_mount_before_the_first_question(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, where: str
) -> None:
    # "make the directory writable before retrying" cannot work there (w1/532).
    mount = (tmp_path / "mount").resolve()
    mount.mkdir()
    file = (mount if where == "existing-directory" else mount / "books") / "main.bean"
    _mount_read_only(monkeypatch, mount)

    with pytest.raises(errors.AuthError) as refused:
        init_command._refuse_uncreatable(file)

    assert refused.value.exit_code == 3
    assert str(refused.value) == REFUSAL.format(file=file)


@pytest.mark.parametrize("where", ["existing-directory", "new-directory"])
def test_the_engine_creates_no_ledger_on_a_read_only_mount(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, where: str
) -> None:
    # Past the frontend's check, `mkdir` answered EROFS as a failed ledger, exit 1.
    mount = (tmp_path / "mount").resolve()
    mount.mkdir()
    file = (mount if where == "existing-directory" else mount / "books") / "main.bean"
    _mount_read_only(monkeypatch, mount)

    with pytest.raises(protocol.AuthError) as refused:
        initiating.answer(file, currency="USD", date="2026-01-01")

    assert str(refused.value) == REFUSAL.format(file=file)
    monkeypatch.undo()
    assert list(mount.iterdir()) == []


@pytest.mark.parametrize("where", ["beside", "output", "force-over-a-snapshot", "staged-copy"])
def test_price_export_refuses_a_read_only_mount(books: Path, monkeypatch: pytest.MonkeyPatch, where: str) -> None:
    main = books / "main.bean"
    target = books / "main-export" if where == "beside" else books / "snapshot"
    if where == "force-over-a-snapshot":
        managed_load.export_portable(main, target, offline=True)
    before = _contents(books)
    _mount_read_only(monkeypatch, books, statvfs=where != "staged-copy")

    with pytest.raises(protocol.AuthError) as refused:
        managed_load.export_portable(
            main,
            None if where == "beside" else target,
            force=where == "force-over-a-snapshot",
            offline=True,
        )

    assert refused.value.exit_code == 3
    assert str(refused.value) == REFUSAL.format(file=target)
    monkeypatch.undo()
    assert _contents(books) == before


def test_doctor_roundtrip_names_the_read_only_mount(books: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    before = _contents(books)
    _mount_read_only(monkeypatch, books)

    with pytest.raises(errors.AuthError) as refused:
        doctor._private_roundtrip_artifacts(str(books / "main.bean"))

    assert str(refused.value) == (
        f"doctor roundtrip writes scratch copies beside the ledger, and {books} is on a read-only file system. "
        "Copy the ledger to a writable disk and retry. Nothing was written."
    )
    monkeypatch.undo()
    assert _contents(books) == before


@pytest.mark.parametrize("where", ["no-lock-directory", "existing-lock-file"])
def test_the_write_lock_on_a_read_only_cache_home(
    books: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, where: str
) -> None:
    # `docker run --read-only`: "Make it a writable directory", or "Remove it"
    # for a lock file already there, cannot work.
    cache = (tmp_path / "read-only-cache").resolve()
    cache.mkdir()
    monkeypatch.setenv("XDG_CACHE_HOME", str(cache))
    main = books / "main.bean"
    if where == "existing-lock-file":
        with ledger_write.lock_file(main):
            pass
        assert list((cache / "bea" / "locks").iterdir())
    _mount_read_only(monkeypatch, cache)

    with pytest.raises(protocol.AuthError) as refused:
        with ledger_write.lock_file(main):
            pass

    assert str(refused.value) == (
        f"Cannot take the write lock: the lock directory {cache / 'bea' / 'locks'} is on a read-only file system. "
        "Set XDG_CACHE_HOME to a directory on a writable disk, or remount the volume read-write, then retry. "
        "Nothing was written."
    )


def test_the_engine_install_directory_on_a_read_only_mount(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    data = (tmp_path / "read-only-data").resolve()
    data.mkdir()
    monkeypatch.setenv("BEA_ENGINE_DIR", str(data / "engine"))
    _mount_read_only(monkeypatch, data)

    with pytest.raises(errors.AuthError) as refused:
        with provision.provisioning_lock(data / "engine"):
            pass

    assert refused.value.exit_code == 3
    assert str(refused.value) == (
        f"Cannot install the Beancount engine: the directory {data} is on a read-only file system. "
        "Set BEA_ENGINE_DIR to a directory on a writable disk, or remount the volume read-write, then retry."
    )


def test_a_batch_update_stopped_by_a_read_only_include(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # An earlier file is already rewritten, so the refusal counts rows (w5/1040)
    # and must not end with "Change its permissions" on a read-only mount.
    # Staged copies are validated first, so a volume read-only from the start
    # is refused before any write; this one turned read-only between the two,
    # as ext4's `errors=remount-ro` does, and only `statvfs` says so.
    books = (tmp_path / "books").resolve()
    (books / "shared").mkdir(parents=True)
    main = books / "main.bean"
    main.write_text('option "operating_currency" "USD"\ninclude "a.bean"\ninclude "shared/b.bean"\n')
    opens = "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Travel USD\n"
    opens += "2026-01-01 open Expenses:Uncategorized USD\n"
    txn = '2026-01-0{day} ! "{ref}"\n  ref: "{ref}"\n  Expenses:Uncategorized 10 USD\n  Assets:Cash\n'
    (books / "a.bean").write_text(opens + txn.format(day=2, ref="R1"))
    shared = books / "shared" / "b.bean"
    shared.write_text(txn.format(day=3, ref="R2"))
    before = shared.read_bytes()
    _mount_read_only(monkeypatch, books / "shared", create=False)
    rows = [{"id": ref, "account": "Expenses:Uncategorized=Expenses:Travel", "flag": "*"} for ref in ("R1", "R2")]

    with pytest.raises(protocol.AuthError) as refused:
        updating.answer(main, "transactions", {"rows": rows}, apply=True)

    assert str(refused.value) == (
        f"Cannot write {shared}: it is on a read-only file system. 1 of 2 rows were already written (rows 1); "
        "rows 2 were not. Use a writable disk or remount the volume read-write, then retry them."
    )
    assert refused.value.result is not None
    assert refused.value.result["written_rows"] == [0]
    monkeypatch.undo()
    assert shared.read_bytes() == before
    assert "Expenses:Travel  10 USD" in (books / "a.bean").read_text()


def test_the_engine_query_export_over_a_file_on_a_read_only_mount(books: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    exported = books / "q.csv"
    exported.write_text("old\n")
    _mount_read_only(monkeypatch, books)

    with pytest.raises(protocol.AuthError) as refused:
        query._write_export(exported, "new\n")

    assert str(refused.value) == REFUSAL.format(file=exported)
    monkeypatch.undo()
    assert exported.read_text() == "old\n"
