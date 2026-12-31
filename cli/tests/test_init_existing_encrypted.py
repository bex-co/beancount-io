"""`bea init --existing` writes and prints nothing that only an encrypted file holds (w1/695).

`AGENTS.md` is plain text that is kept, and usually committed, beside the
ledger. It listed every open account, those of an encrypted file included,
said such a file was not there, and for an encrypted root told agents to
write to a file `bea` refuses. Each secret below holds the word `sekrit` or
the digits `7731`, so one search finds any of them. A fake `gpg` on PATH
stands in for the real decryption, as in the tests beside this one.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from cli.agent_guidance import LISTED_ACCOUNTS, LISTED_FILES, existing_agents_text

ROOT = Path(__file__).resolve().parents[1]
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = b"-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
DECRYPTS = '#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n'
SECRETS = """\
option "operating_currency" "SEKRIT"
option "title" "Sekrit books"
2025-01-01 commodity SEKRITCOIN
2025-01-01 open Expenses:Health:Sekrit
2025-01-02 * "Dr Sekrit" "Sekrit visit" #sekrit
  Expenses:Health:Sekrit  7731.77 USD
  Assets:Bank
"""
BANK = "2025-01-01 open Assets:Bank USD\n"
PLAIN_ROOT = 'option "operating_currency" "USD"\n' + BANK
ADDS_NOTE = ["add", "note", "--message", "Checked", "--account", "Assets:Bank", "--date", "2025-07-01"]

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _books(tmp_path: Path, files: dict[str, str]) -> Path:
    """`books/` holding `files`, each `.gpg` or `.asc` one as ciphertext; base names must differ."""
    books = tmp_path / "books"
    for folder in (books, tmp_path / "bin", tmp_path / "decrypted"):
        folder.mkdir()
    (books / ".git").mkdir()
    for name, text in files.items():
        path = books / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.suffix in {".gpg", ".asc"}:
            path.write_bytes(CIPHERTEXT if path.suffix == ".gpg" else ARMORED)
            (tmp_path / "decrypted" / path.name).write_text(text)
        else:
            path.write_text(text)
    gpg = tmp_path / "bin" / "gpg"
    gpg.write_text(DECRYPTS.format(plain=shlex.quote(str(tmp_path / "decrypted"))))
    gpg.chmod(0o755)
    return books


def _bea(books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = books.parent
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
        cwd=books,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _says_no_secret(text: str) -> None:
    assert "sekrit" not in text.casefold() and "7731" not in text, text


def _init(books: Path, root: str) -> tuple[str, str, dict[str, Any]]:
    """`AGENTS.md`, the text output and `--json`'s data, none of them, nor any file made, holding a secret."""
    before = {path: path.read_bytes() for path in books.rglob("*") if path.is_file()}
    text = _bea(books, "init", "--existing", root)
    assert text.returncode == 0, text.stdout + text.stderr
    kept = (books / "AGENTS.md").read_text()
    (books / "AGENTS.md").unlink()
    (books / "CLAUDE.md").unlink()
    as_json = _bea(books, "--json", "init", "--existing", root)
    assert as_json.returncode == 0, as_json.stdout + as_json.stderr
    assert (books / "AGENTS.md").read_text() == kept
    _says_no_secret(text.stdout + text.stderr + as_json.stdout + as_json.stderr)
    for path in books.parent.rglob("*"):
        if path.is_file() and path not in before and path.parent.name != "decrypted":
            _says_no_secret(path.read_bytes().decode("utf-8", "replace"))
    assert {path: path.read_bytes() for path in before} == before
    return kept, text.stdout + text.stderr, json.loads(as_json.stdout)["data"]


def _follow_destination(books: Path, root: str, agents: str) -> str:
    """The file a note lands in when added the way `AGENTS.md` says."""
    match = re.search(r"\(for example `(--into [^`]+)`\)", agents)
    into = shlex.split(match[1]) if match else []
    before = {path: path.read_bytes() for path in books.rglob("*") if path.is_file()}
    added = _bea(books, "--file", root, *ADDS_NOTE, *into)
    assert added.returncode == 0, added.stdout + added.stderr
    (changed,) = [path for path, content in before.items() if path.read_bytes() != content]
    return changed.relative_to(books).as_posix()


@pytest.mark.parametrize("suffix", ["gpg", "asc"])
@pytest.mark.parametrize(
    ("root", "files", "encrypted", "note_lands_in"),
    [
        (
            "main.bean",
            {"main.bean": 'include "private.bean.EXT"\n' + PLAIN_ROOT, "private.bean.EXT": SECRETS},
            ["private.bean.EXT"],
            "main.bean",
        ),
        (
            "main.bean.EXT",
            {"main.bean.EXT": 'include "2025.bean"\n' + SECRETS, "2025.bean": BANK},
            [],
            "2025.bean",
        ),
        (
            "main.bean",
            {
                "main.bean": 'include "outer.bean.EXT"\n' + PLAIN_ROOT,
                "outer.bean.EXT": 'include "sub/inner.bean.EXT"\ninclude "sub/2025.bean"\n',
                "sub/inner.bean.EXT": SECRETS,
                "sub/2025.bean": "",
            },
            ["outer.bean.EXT", "sub/inner.bean.EXT"],
            "sub/2025.bean",
        ),
        (
            "main.bean",
            {"main.bean": 'include "vault/*.EXT"\n' + PLAIN_ROOT, "vault/a.EXT": SECRETS, "vault/b.EXT": ""},
            ["vault/a.EXT", "vault/b.EXT"],
            "main.bean",
        ),
    ],
    ids=["include", "root", "include-of-an-include", "glob"],
)
def test_what_only_an_encrypted_file_declares_is_counted_not_named(
    tmp_path: Path, suffix: str, root: str, files: dict[str, str], encrypted: list[str], note_lands_in: str
) -> None:
    root = root.replace("EXT", suffix)
    encrypted = [name.replace("EXT", suffix) for name in encrypted]
    books = _books(tmp_path, {name.replace("EXT", suffix): text.replace("EXT", suffix) for name, text in files.items()})
    # The secrets are there to be copied: a command that is asked for them shows them.
    assert "Dr Sekrit" in _bea(books, "--file", root, "list", "transaction").stdout

    agents, text, data = _init(books, root)

    assert data["open_accounts"] == ["Assets:Bank"]
    assert data["unlisted"] == {"files": 0, "operating_currencies": 1, "open_accounts": 1, "plugins": 0}
    assert (data["encrypted_files"], data["root_encrypted"]) == (encrypted, root.endswith(suffix))
    assert set(encrypted) <= set(data["files"])
    for name in encrypted:
        assert f"`{name}` (encrypted)" in agents
    assert "Open accounts: Assets:Bank, 1 not listed (declared only in an encrypted file; run `bea --file" in agents
    assert "Not named here or in AGENTS.md, because declared only in an encrypted file: " in text
    assert "1 operating currency, 1 open account." in text
    assert "2 open accounts" in text
    assert "never writes to one" in agents
    assert _follow_destination(books, root, agents) == note_lands_in


def test_the_command_both_texts_give_lists_every_open_account(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean": 'include "p.bean.gpg"\n' + PLAIN_ROOT, "p.bean.gpg": SECRETS})
    agents, text, _ = _init(books, "main.bean")
    from_agents = re.search(r"run `bea ([^`]+)` for all", agents)
    from_text = re.search(r"Every open account: bea (.+)", text)
    assert from_agents and from_text
    for command in (from_agents[1], from_text[1]):
        listed = _bea(books, *shlex.split(command))
        assert "Assets:Bank" in listed.stdout and "Expenses:Health:Sekrit" in listed.stdout, listed.stderr


def test_an_account_a_plaintext_file_opens_too_is_listed(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'include "p.bean.gpg"\n' + PLAIN_ROOT + "2025-01-01 open Expenses:Shared\n",
            "p.bean.gpg": 'option "operating_currency" "USD"\n2025-01-01 open Expenses:Shared\n' + SECRETS,
        },
    )
    agents, _, data = _init(books, "main.bean")
    assert data["open_accounts"] == ["Assets:Bank", "Expenses:Shared"]
    assert data["operating_currencies"] == ["USD"]
    assert data["unlisted"]["open_accounts"] == data["unlisted"]["operating_currencies"] == 1
    assert "Open accounts: Assets:Bank, Expenses:Shared, 1 not listed" in agents


def test_an_account_opened_only_in_an_encrypted_file_is_left_out_though_a_plaintext_file_posts_to_it(
    tmp_path: Path,
) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'include "p.bean.gpg"\n'
            + PLAIN_ROOT
            + "2025-01-03 *\n  Expenses:Food  1 USD\n  Assets:Bank\n",
            "p.bean.gpg": "2025-01-01 open Expenses:Food\n",
        },
    )
    _, _, data = _init(books, "main.bean")
    assert data["open_accounts"] == ["Assets:Bank"] and data["unlisted"]["open_accounts"] == 1


def test_an_account_a_plugin_opens_is_listed_only_when_a_plaintext_file_names_it(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'plugin "beancount.plugins.auto_accounts"\ninclude "p.bean.gpg"\n'
            + PLAIN_ROOT
            + "2025-01-03 *\n  Expenses:Food  1 USD\n  Assets:Bank\n",
            "p.bean.gpg": '2025-01-02 * "Dr Sekrit"\n  Expenses:Sekrit  7731.77 USD\n  Assets:Bank\n',
        },
    )
    agents, _, data = _init(books, "main.bean")
    assert data["open_accounts"] == ["Assets:Bank", "Expenses:Food"]
    assert data["unlisted"]["open_accounts"] == 1
    assert "- Plugins: `beancount.plugins.auto_accounts`." in agents


def test_an_error_that_can_quote_an_encrypted_file_is_located_without_its_text(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'include "p.bean.gpg"\ninclude "nowhere.bean"\n'
            + PLAIN_ROOT
            + "2025-02-01 balance Assets:Bank  1 USD\n",
            "2025.bean": "2025-01-03 opn Expenses:Typo\n",
            "p.bean.gpg": 'include "2025.bean"\ninclude "sekrit-missing.bean"\noption "sekrit_option" "x"\n'
            + SECRETS
            + "2025-01-03 opn Expenses:Sekrit\n2025-01-04 balance Assets:Bank  7731.00 USD\n",
        },
    )
    # The plaintext file's failed assertion states the encrypted amount.
    assert "accumulated -7731.77 USD" in _bea(books, "check").stderr

    _, text, data = _init(books, "main.bean")

    shown = {(Path(error["file"]).name, error["line"]): error["message"] for error in data["errors"]}
    withheld = "error not shown here, because it can quote an encrypted file of this ledger"
    assert shown == {
        ("main.bean", 2): 'include "nowhere.bean" matches no file (looked for nowhere.bean)',
        ("2025.bean", 1): "Invalid token: 'opn'",
        ("main.bean", 5): withheld,
        ("p.bean.gpg", 2): withheld,
        ("p.bean.gpg", 3): withheld,
        ("p.bean.gpg", 11): withheld,
        ("p.bean.gpg", 12): withheld,
    }
    assert all(error["option"] is None for error in data["errors"])
    assert f"  p.bean.gpg:2: {withheld}" in text
    assert "see every error with bea --file" in text


def test_an_encrypted_root_s_plugins_and_root_names_are_not_shown(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean.gpg": 'plugin "sekritbeside" "sekrit config"\nplugin "sekritpackage.x"\n'
            'plugin "beancount.plugins.sekritgone"\noption "name_assets" "Sekrits"\noption "name_income" "Lohn"\n'
            'include "2025.bean"\n2025-01-01 open Sekrits:Bank\n',
            "2025.bean": "2025-01-01 open Lohn:Job\n",
        },
    )
    # A module's own file name is beside AGENTS.md, but that the ledger loads it is not.
    (books / "sekritbeside.py").write_text("__plugins__ = []\n")

    agents, text, data = _init(books, "main.bean.gpg")

    assert [(plugin["name"], plugin["line"], plugin["source"]) for plugin in data["plugins"]] == [
        (None, 1, "beside-ledger"),
        (None, 2, "package"),
        (None, 3, "beancount"),
    ]
    assert data["unlisted"]["plugins"] == 3
    assert "- Plugins: 3 not listed (declared only in an encrypted file) (1 of them loaded from this folder" in agents
    assert "run `PYTHONPATH=. bea --file main.bean.gpg check` from this folder" in agents
    assert "main.bean.gpg:2: A plugin declared only in an encrypted file did not load; its name is not shown" in text
    # The plaintext file's own error is shown, without the root's option lines it would repeat.
    assert "2025.bean:1: Invalid account name: Lohn:Job" in text
    assert [error["root_options"] for error in data["errors"]] == [None]


def test_why_an_encrypted_root_s_plugin_failed_to_import_is_not_shown(tmp_path: Path) -> None:
    root = 'option "insert_pythonpath" "TRUE"\nplugin "sekritbeside"\nplugin "sekritkit.rules"\n' + PLAIN_ROOT
    books = _books(tmp_path, {"main.bean.gpg": root})
    (books / "sekritbeside.py").write_text("import sys\nsys.dont_write_bytecode = True\nimport sekritdependency\n")
    (books / "sekritkit").mkdir()
    (books / "sekritkit" / "__init__.py").write_text("")

    agents, text, data = _init(books, "main.bean.gpg")

    assert "(declared only in an encrypted file) (2 of them loaded from this folder).\n" in agents
    assert "run `bea --file main.bean.gpg check` from this folder" in agents
    assert [item["kind"] for item in data["attention"]] == ["plugin-import-failed"] * 2
    assert all(plugin["import_cause"].startswith("error not shown here") for plugin in data["plugins"])
    assert text.count("A plugin declared only in an encrypted file did not load; its name is not shown here.\n") == 2


def test_the_step_for_an_encrypted_root_s_plugin_says_it_runs_the_folder_s_code(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean.gpg": 'plugin "sekritbeside"\n' + PLAIN_ROOT})
    (books / "sekritbeside.py").write_text("__plugins__ = []\n")

    _, _, data = _init(books, "main.bean.gpg")

    (item,) = data["attention"]
    assert item["kind"] == "plugin-beside-ledger"
    assert "its name is not shown here. PYTHONPATH=. runs this folder's Python code as you" in item["message"]
    assert item["next"].endswith("&& PYTHONPATH=. bea --file main.bean.gpg check")


def test_a_plugin_that_quotes_an_entry_when_it_fails_is_reported_without_the_quote(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'option "insert_pythonpath" "TRUE"\nplugin "quotes"\ninclude "p.bean.gpg"\n' + PLAIN_ROOT,
            "p.bean.gpg": SECRETS,
        },
    )
    plugin = books / "quotes.py"
    raises = "import sys\nsys.dont_write_bytecode = True\n__plugins__ = ['run']\ndef run(entries, options):\n    "
    plugin.write_text(raises + "raise RuntimeError(str(entries))\n")
    assert "Dr Sekrit" in _bea(books, "check").stderr
    _, text, data = _init(books, "main.bean")
    assert "main.bean:2: Plugin `quotes` loaded but failed while running." in text
    assert data["plugins"][0]["error"].startswith("error not shown here")

    # One that ends the load leaves nothing to describe, and its reason is not repeated either.
    (books / "AGENTS.md").unlink()
    plugin.write_text(raises + "raise SystemExit(str(entries))\n")
    assert "Dr Sekrit" in _bea(books, "check").stderr
    for flags in ([], ["--json"]):
        refused = _bea(books, *flags, "init", "--existing", "main.bean")
        assert refused.returncode == 1
        _says_no_secret(refused.stdout + refused.stderr)
        assert "p.bean.gpg. See it with: bea check. Nothing was written." in refused.stdout + refused.stderr
    assert not (books / "AGENTS.md").exists()


def test_what_a_plugin_prints_is_not_repeated(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        {
            "main.bean": 'option "insert_pythonpath" "TRUE"\nplugin "prints"\ninclude "p.bean.gpg"\n' + PLAIN_ROOT,
            "p.bean.gpg": SECRETS,
        },
    )
    (books / "prints.py").write_text(
        "import os, sys\nsys.dont_write_bytecode = True\n__plugins__ = ['run']\n"
        "def run(entries, options):\n    print(entries)\n    os.write(2, str(entries).encode())\n"
        "    return entries, []\n"
    )
    assert "Dr Sekrit" in _bea(books, "list", "open").stderr
    _init(books, "main.bean")


def test_an_unloadable_include_of_an_encrypted_file_is_not_named(tmp_path: Path) -> None:
    books = _books(
        tmp_path, {"main.bean": 'include "p.bean.gpg"\n' + PLAIN_ROOT, "p.bean.gpg": 'include "sekrit-folder"\n'}
    )
    (books / "sekrit-folder").mkdir()
    assert "sekrit-folder" in _bea(books, "check").stderr
    refused = _bea(books, "init", "--existing", "main.bean")
    assert refused.returncode == 2 and not (books / "AGENTS.md").exists()
    _says_no_secret(refused.stdout + refused.stderr)


def test_a_file_gpg_cannot_decrypt_is_refused_with_gpg_s_reason(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean": 'include "p.bean.gpg"\n' + PLAIN_ROOT, "p.bean.gpg": SECRETS})
    (tmp_path / "bin" / "gpg").write_text("#!/bin/sh\necho 'gpg: decryption failed: No secret key' >&2\nexit 2\n")
    refused = _bea(books, "init", "--existing", "main.bean")
    assert refused.returncode == 2 and not (books / "AGENTS.md").exists()
    assert "p.bean.gpg' (included from" in refused.stderr and "No secret key" in refused.stderr


def test_a_path_outside_the_folder_that_only_an_encrypted_file_names_is_counted(tmp_path: Path) -> None:
    outside = tmp_path / "sekrit-place"
    outside.mkdir()
    (outside / "more.bean").write_text('include "deeper.bean"\n2025-01-01 opn Expenses:Typo\n')
    (outside / "deeper.bean").write_text("2025-01-01 open Expenses:Deeper\n")
    (tmp_path / "shared.bean").write_text("")
    books = _books(
        tmp_path,
        {
            "main.bean": 'include "../shared.bean"\ninclude "p.bean.gpg"\n' + PLAIN_ROOT,
            "p.bean.gpg": 'include "../sekrit-place/more.bean"\n' + SECRETS,
        },
    )
    agents, text, data = _init(books, "main.bean")
    assert set(data["files"]) == {"../shared.bean", "p.bean.gpg"} and data["unlisted"]["files"] == 2
    assert "it includes 4 other files: " in agents and ", 2 not listed (declared only in an encrypted file)" in agents
    assert "Read main.bean: 5 files" in text and "2 included files" in text
    # Its error is placed at the root, not at the path.
    assert [(Path(error["file"]).name, error["line"]) for error in data["errors"]] == [("main.bean", 0)]


def test_a_ledger_with_no_plaintext_file_has_no_destination_and_says_so(tmp_path: Path) -> None:
    books = _books(tmp_path, {"main.bean.gpg": 'include "p.bean.gpg"\n' + BANK, "p.bean.gpg": SECRETS})
    assert _bea(books, "--file", "main.bean.gpg", *ADDS_NOTE).returncode == 2
    agents, _, _ = _init(books, "main.bean.gpg")
    assert "no plaintext file is listed here, so no write has a destination yet." in agents
    assert "Put new entries" not in agents and "for example" not in agents
    assert "block at the top of that plaintext file, recorded" in agents


def test_import_rules_are_kept_in_a_plaintext_file_when_the_root_is_encrypted(tmp_path: Path) -> None:
    """An agent keeps the block itself, and text added to an encrypted file destroys it."""
    books = _books(tmp_path, {"main.bean.gpg": 'include "2025.bean"\n' + SECRETS, "2025.bean": BANK})
    agents, _, _ = _init(books, "main.bean.gpg")
    assert "`;; beancount-import config` block at the top of `2025.bean`, recorded" in agents


def _described(**changes: object) -> str:
    description = {
        "root": "/books/main.bean",
        "root_encrypted": False,
        "files": [],
        "encrypted_files": [],
        "operating_currencies": ["EUR"],
        "open_accounts": ["Assets:Cash"],
        "unlisted": {"files": 0, "operating_currencies": 0, "open_accounts": 0, "plugins": 0},
        "plugins": [],
        "errors": [],
    }
    return existing_agents_text({**description, **changes}, today="2025-01-01")


def test_an_encrypted_file_past_the_listed_ones_is_still_counted_as_encrypted() -> None:
    names = [f"{n:02}.bean" for n in range(LISTED_FILES)] + ["y.bean", "z.bean.gpg"]
    text = _described(files=names, encrypted_files=["z.bean.gpg"])
    assert f"it includes {LISTED_FILES + 2} other files: " in text and ", and 2 more (1 encrypted)." in text


def test_a_long_chart_counts_the_accounts_it_does_not_name() -> None:
    names = [f"Assets:A{n:02}" for n in range(LISTED_ACCOUNTS + 5)]
    unlisted = {"files": 0, "operating_currencies": 0, "open_accounts": 2, "plugins": 0}
    text = _described(open_accounts=names, unlisted=unlisted)
    assert f"Open accounts: {LISTED_ACCOUNTS + 7}, including Assets:A00, " in text
    assert "2 not listed (declared only in an encrypted file; run `bea --file main.bean query " in text
