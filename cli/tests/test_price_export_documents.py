"""`price export` carries the ledger's document attachments (w4/180).

Beancount validates that every `document` exists, but the export copied only
ledger text: a source that passed `bean-check` produced an export that failed
it, with exit 0 and a manifest that never mentioned the missing file.

Documents under the root's directory now travel to the same relative place.
Anything that could not travel that way — outside the tree, or named by an
absolute path — refuses the export before a byte is written.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RECEIPT = b"synthetic receipt bytes\n"


def _run(tmp_path: Path, *argv: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(list(argv), env=env, cwd=tmp_path, capture_output=True, text=True, timeout=120)


def _export(tmp_path: Path, main: Path, out: Path, *options: str) -> subprocess.CompletedProcess[str]:
    return _run(
        tmp_path,
        sys.executable,
        "-m",
        "cli.main",
        "--json",
        "--file",
        str(main),
        "price",
        "export",
        "--output",
        str(out),
        *options,
    )


def _bean_check(tmp_path: Path, ledger: Path) -> subprocess.CompletedProcess[str]:
    return _run(tmp_path, sys.executable, "-c", "from beancount.scripts.check import main; main()", str(ledger))


def _snapshot(directory: Path) -> dict[str, bytes]:
    return {str(p.relative_to(directory)): p.read_bytes() for p in sorted(directory.rglob("*")) if p.is_file()}


def test_documents_travel_with_the_export_and_survive_relocation(tmp_path: Path) -> None:
    source = tmp_path / "source"
    (source / "parts").mkdir(parents=True)
    (source / "docs").mkdir()
    (source / "receipt.pdf").write_bytes(RECEIPT)
    (source / "docs" / "statement.pdf").write_bytes(RECEIPT)
    main = source / "main.bean"
    main.write_text(
        '2024-01-01 open Assets:Cash USD\n2024-03-01 document Assets:Cash "receipt.pdf"\ninclude "parts/more.bean"\n'
    )
    # A nested include names its document relative to itself.
    (source / "parts" / "more.bean").write_text('2024-03-02 document Assets:Cash "../docs/statement.pdf"\n')
    before = _snapshot(source)

    out = tmp_path / "out"
    exported = _export(tmp_path, main, out)
    assert exported.returncode == 0, exported.stderr
    files = sorted(Path(f).relative_to(out).as_posix() for f in json.loads(exported.stdout)["data"]["files"])
    assert files == ["docs/statement.pdf", "main.bean", "parts/more.bean", "receipt.pdf"]
    assert _snapshot(source) == before

    relocated = tmp_path / "elsewhere" / "copy"
    shutil.copytree(out, relocated)
    shutil.rmtree(source)
    checked = _bean_check(tmp_path, relocated / "main.bean")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_a_document_outside_the_tree_refuses_before_writing(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    (tmp_path / "elsewhere.pdf").write_bytes(RECEIPT)
    main = source / "main.bean"
    main.write_text('2024-01-01 open Assets:Cash USD\n2024-03-01 document Assets:Cash "../elsewhere.pdf"\n')

    out = tmp_path / "out"
    refused = _export(tmp_path, main, out)
    assert refused.returncode == 2, refused.stdout
    assert "elsewhere.pdf" in refused.stderr
    assert "Nothing was written" in refused.stderr
    assert not out.exists()


def test_an_absolute_document_path_refuses_rather_than_pinning_this_machine(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    receipt = source / "receipt.pdf"
    receipt.write_bytes(RECEIPT)
    main = source / "main.bean"
    main.write_text(f'2024-01-01 open Assets:Cash USD\n2024-03-01 document Assets:Cash "{receipt}"\n')

    out = tmp_path / "out"
    refused = _export(tmp_path, main, out)
    assert refused.returncode == 2, refused.stdout
    assert "main.bean:2" in refused.stderr
    assert not out.exists()


def test_an_absolute_document_path_refuses_after_a_unicode_line_separator(tmp_path: Path) -> None:
    # U+2028 is a line break to `str.splitlines` but not to Beancount's lexer;
    # counting it put the directive's line one early and let the path through (w1/049).
    source = tmp_path / "source"
    source.mkdir()
    receipt = source / "receipt.pdf"
    receipt.write_bytes(RECEIPT)
    main = source / "main.bean"
    main.write_text(
        f'; pasted\u2028comment\n2024-01-01 open Assets:Cash USD\n2024-03-01 document Assets:Cash "{receipt}"\n',
        encoding="utf-8",
    )

    out = tmp_path / "out"
    refused = _export(tmp_path, main, out)
    assert refused.returncode == 2, refused.stdout
    assert "main.bean:3" in refused.stderr
    assert not out.exists()


def test_a_missing_document_refuses_before_writing_and_again_on_a_rerun(tmp_path: Path) -> None:
    """w5/117: the ledger was written, then the copy died on a raw `FileNotFoundError`."""
    source = tmp_path / "source"
    source.mkdir()
    main = source / "main.bean"
    main.write_text('2000-01-01 open Assets:Bank USD\n2021-03-01 document Assets:Bank "receipts/stmt.pdf"\n')
    before = _snapshot(source)

    out = tmp_path / "out"
    for allow_errors in ((), (), ("--allow-errors",)):
        refused = _export(tmp_path, main, out, *allow_errors)
        assert refused.returncode == 2, refused.stdout
        message = json.loads(refused.stderr)["error"]["message"]
        assert "main.bean:2" in message
        assert str(source.resolve() / "receipts" / "stmt.pdf") in message
        assert "Nothing was written" in message
        assert "Error" not in message and "Errno" not in message
        assert not out.exists()
    assert _snapshot(source) == before

    # Control: with the file present the same ledger exports both files.
    (source / "receipts").mkdir()
    (source / "receipts" / "stmt.pdf").write_bytes(RECEIPT)
    exported = _export(tmp_path, main, out)
    assert exported.returncode == 0, exported.stderr
    files = sorted(Path(f).relative_to(out).as_posix() for f in json.loads(exported.stdout)["data"]["files"])
    assert files == ["main.bean", "receipts/stmt.pdf"]


def test_symlinked_documents_keep_the_name_the_directive_uses(tmp_path: Path) -> None:
    """w1/044: a symlinked file or folder was copied under its target's name.

    The copied ledger still named `alias.pdf` and `linked/statement.pdf`, so
    the export reported success and then failed its own check; two aliases of
    one receipt collapsed into a single copy neither name reached.
    """
    source = tmp_path / "source"
    (source / "real").mkdir(parents=True)
    (source / "receipt.pdf").write_bytes(RECEIPT)
    (source / "real" / "statement.pdf").write_bytes(b"statement\n")
    (source / "alias.pdf").symlink_to("receipt.pdf")
    (source / "alias2.pdf").symlink_to("receipt.pdf")
    (source / "linked").symlink_to("real")
    os.link(source / "receipt.pdf", source / "hard.pdf")
    main = source / "main.bean"
    main.write_text(
        "2024-01-01 open Assets:Cash USD\n"
        '2024-03-01 document Assets:Cash "alias.pdf"\n'
        '2024-03-02 document Assets:Cash "alias2.pdf"\n'
        '2024-03-03 document Assets:Cash "linked/statement.pdf"\n'
        '2024-03-04 document Assets:Cash "receipt.pdf"\n'
        '2024-03-05 document Assets:Cash "hard.pdf"\n'
    )
    before = _snapshot(source)

    out = tmp_path / "out"
    exported = _export(tmp_path, main, out)
    assert exported.returncode == 0, exported.stderr
    files = sorted(Path(f).relative_to(out).as_posix() for f in json.loads(exported.stdout)["data"]["files"])
    assert files == ["alias.pdf", "alias2.pdf", "hard.pdf", "linked/statement.pdf", "main.bean", "receipt.pdf"]
    assert _snapshot(source) == before
    # Plain copies, so the snapshot does not depend on links that may not travel.
    assert not any(p.is_symlink() for p in out.rglob("*"))
    assert (out / "alias2.pdf").read_bytes() == RECEIPT
    assert (out / "linked" / "statement.pdf").read_bytes() == b"statement\n"

    relocated = tmp_path / "elsewhere" / "copy"
    shutil.copytree(out, relocated)
    shutil.rmtree(source)
    checked = _bean_check(tmp_path, relocated / "main.bean")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_a_symlink_to_a_file_outside_the_tree_still_refuses(tmp_path: Path) -> None:
    source = tmp_path / "source"
    source.mkdir()
    (tmp_path / "elsewhere.pdf").write_bytes(RECEIPT)
    (source / "alias.pdf").symlink_to(tmp_path / "elsewhere.pdf")
    main = source / "main.bean"
    main.write_text('2024-01-01 open Assets:Cash USD\n2024-03-01 document Assets:Cash "alias.pdf"\n')

    out = tmp_path / "out"
    refused = _export(tmp_path, main, out)
    assert refused.returncode == 2, refused.stdout
    assert "elsewhere.pdf" in refused.stderr
    assert not out.exists()


def test_an_empty_documents_root_travels_as_an_empty_private_folder(tmp_path: Path) -> None:
    """w1/394: a `documents` folder with no dated document was left out of the export.

    Beancount fails the load on a missing root, so the snapshot of a ledger
    that passed `bean-check` failed it with "Document root … does not exist",
    after an export that exited 0. Files Beancount does not discover (a
    README, an undated statement) bring no folder along either.
    """
    source = tmp_path / "source"
    (source / "documents").mkdir(parents=True)
    (source / "documents" / "README.md").write_text("statements go here\n")
    (source / "documents" / "statement.pdf").write_bytes(RECEIPT)
    main = source / "main.bean"
    main.write_text('option "documents" "documents"\n2024-01-01 open Assets:Cash USD\n')
    assert _bean_check(tmp_path, main).returncode == 0

    out = tmp_path / "out"
    exported = _export(tmp_path, main, out)
    assert exported.returncode == 0, exported.stderr
    # An empty folder is not a file: the reported list is unchanged.
    files = sorted(Path(f).relative_to(out).as_posix() for f in json.loads(exported.stdout)["data"]["files"])
    assert files == ["main.bean"]
    assert (out / "documents").is_dir()
    assert list((out / "documents").iterdir()) == []
    assert (out / "documents").stat().st_mode & 0o777 == 0o700

    relocated = tmp_path / "elsewhere" / "copy"
    shutil.copytree(out, relocated)
    shutil.rmtree(source)
    checked = _bean_check(tmp_path, relocated / "main.bean")
    assert checked.returncode == 0, checked.stdout + checked.stderr

    # A refresh into the earlier snapshot finds the folder already there.
    source.mkdir()
    (source / "documents").mkdir()
    main.write_text('option "documents" "documents"\n2024-01-01 open Assets:Cash USD\n')
    refreshed = _export(tmp_path, main, out, "--force")
    assert refreshed.returncode == 0, refreshed.stderr
    assert _bean_check(tmp_path, out / "main.bean").returncode == 0


def test_every_documents_root_travels_beside_the_one_that_holds_a_receipt(tmp_path: Path) -> None:
    source = tmp_path / "source"
    (source / "docs" / "Assets" / "Cash").mkdir(parents=True)
    (source / "docs" / "Assets" / "Cash" / "2024-02-01.receipt.pdf").write_bytes(RECEIPT)
    (source / "statements").mkdir()
    main = source / "main.bean"
    main.write_text('option "documents" "docs"\noption "documents" "statements"\n2024-01-01 open Assets:Cash USD\n')
    assert _bean_check(tmp_path, main).returncode == 0

    out = tmp_path / "out"
    exported = _export(tmp_path, main, out)
    assert exported.returncode == 0, exported.stderr
    files = sorted(Path(f).relative_to(out).as_posix() for f in json.loads(exported.stdout)["data"]["files"])
    assert files == ["docs/Assets/Cash/2024-02-01.receipt.pdf", "main.bean"]

    relocated = tmp_path / "elsewhere" / "copy"
    shutil.copytree(out, relocated)
    shutil.rmtree(source)
    checked = _bean_check(tmp_path, relocated / "main.bean")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_a_documents_root_outside_the_tree_refuses_before_writing(tmp_path: Path) -> None:
    """Its copy would resolve beside the snapshot, or back at this machine's folder."""
    source = tmp_path / "books"
    source.mkdir()
    (tmp_path / "statements").mkdir()
    main = source / "main.bean"
    main.write_text('option "documents" "../statements"\n2024-01-01 open Assets:Cash USD\n')
    assert _bean_check(tmp_path, main).returncode == 0

    for out in (source / "main-export", tmp_path / "out"):
        refused = _export(tmp_path, main, out)
        assert refused.returncode == 2, refused.stdout
        message = json.loads(refused.stderr)["error"]["message"]
        assert 'option "documents" "../statements"' in message
        assert "would not travel with the export" in message
        assert "Nothing was written" in message
        assert not out.exists()


def test_a_file_where_a_documents_root_goes_refuses_before_writing(tmp_path: Path) -> None:
    source = tmp_path / "source"
    (source / "documents").mkdir(parents=True)
    main = source / "main.bean"
    main.write_text('option "documents" "documents"\n2024-01-01 open Assets:Cash USD\n')

    out = tmp_path / "out"
    out.mkdir()
    (out / "documents").write_text("not a folder\n")
    refused = _export(tmp_path, main, out, "--force")
    assert refused.returncode == 2, refused.stdout
    message = json.loads(refused.stderr)["error"]["message"]
    assert "is in the way of" in message
    assert "Nothing was written" in message
    assert sorted(p.name for p in out.iterdir()) == ["documents"]
