"""An encrypted member loads decrypted when the ledger takes the staged load (w1/505).

A managed price include, a refused URL include, or a file reached twice makes
bea load staged `.bea-*.tmp` copies of the ledger's files. The encrypted
member was copied too, and Beancount decides whether to decrypt by the name it
is handed, so it parsed the copy's ciphertext: one `Invalid token` error per
run of random bytes, and `--allow-errors` answered without the file's entries.
Only the plain load decrypted it (w1/503, w1/504).

A fake `gpg` on PATH stands in for the real decryption, as in
`test_encrypted_include_written_entries.py`; a loopback feed serves the
managed include.
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

from tests.test_price import feed_server as feed_server

ROOT = Path(__file__).resolve().parents[1]
YEAR = """\
2025-01-05 * "Employer" "secret salary"
  Assets:Bank      100 USD
  Income:Salary
"""
MAIN = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Bank USD
2024-01-01 open Income:Salary USD
include "{member}"
{trigger}
"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = "-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
MEMBERS = {"gpg": "2025.bean.gpg", "armored": "2025.bean.asc"}
#: What gpg 2 prints when the keyring lacks the recipient's secret key.
NO_KEY = """\
#!/bin/sh
echo 'gpg: public key decryption failed: No secret key' >&2
echo 'gpg: decryption failed: No secret key' >&2
exit 2
"""
#: Each trigger of the staged load, and the error it reports itself, if any.
TRIGGERS = {
    "managed": None,
    "refused": "is not an allowed managed price source",
    "twice": "Duplicate include",
}


def _books(tmp_path: Path, feed: str, trigger: str, kind: str = "gpg", *, key: bool = True) -> Path:
    books = tmp_path / f"{trigger}-{kind}"
    (books / "bin").mkdir(parents=True)
    decrypted = tmp_path / "decrypted"
    decrypted.mkdir(exist_ok=True)
    member = MEMBERS[kind]
    (books / member).write_bytes(CIPHERTEXT if kind == "gpg" else ARMORED.encode())
    (decrypted / member).write_text(YEAR)
    gpg = books / "bin" / "gpg"
    if key:
        # What the key would decrypt the file to: gpg's last argument is the file.
        plain = shlex.quote(str(decrypted))
        gpg.write_text(f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n')
    else:
        gpg.write_text(NO_KEY)
    gpg.chmod(0o755)
    lines = {
        "managed": f'include "{feed}/prices/BTC-USD"',
        "refused": 'include "https://example.com/x.bean"',
        "twice": 'include "sub.bean"\ninclude "sub-link.bean"',
    }
    if trigger == "twice":
        (books / "sub.bean").write_text('2024-06-01 note Assets:Bank "sub"\n')
        (books / "sub-link.bean").symlink_to("sub.bean")
    (books / "main.bean").write_text(MAIN.format(member=member, trigger=lines[trigger]))
    return books


def _bea(books: Path, feed: str, *args: str) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    env.update(
        PATH=f"{books / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(books / "config"),
        XDG_CACHE_HOME=str(books / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        MANAGED_PRICE_ORIGINS=f"http://127.0.0.1:{feed.rsplit(':', 1)[1]}",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", "main.bean", *args],
        cwd=books,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _no_ciphertext(out: str) -> None:
    for leak in ("Invalid token", "syntax error", ".bea-", "Traceback"):
        assert leak not in out


@pytest.mark.parametrize("kind", sorted(MEMBERS))
@pytest.mark.parametrize("trigger", sorted(TRIGGERS))
def test_the_encrypted_entries_load_beside_every_staging_trigger(
    tmp_path: Path, feed_server: str, trigger: str, kind: str
) -> None:
    books = _books(tmp_path, feed_server, trigger, kind)

    result = _bea(
        books,
        feed_server,
        "--json",
        "query",
        "--allow-errors",
        "SELECT narration, filename, number, currency WHERE account = 'Assets:Bank' AND type = 'transaction'",
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    rows = json.loads(result.stdout)["data"]["rows"]
    assert rows == [["secret salary", str(books / MEMBERS[kind]), "100", "USD"]]
    _no_ciphertext(out)


@pytest.mark.parametrize("kind", sorted(MEMBERS))
@pytest.mark.parametrize("trigger", sorted(TRIGGERS))
def test_check_reports_only_the_triggers_own_error(tmp_path: Path, feed_server: str, trigger: str, kind: str) -> None:
    books = _books(tmp_path, feed_server, trigger, kind)

    result = _bea(books, feed_server, "check")

    out = result.stdout + result.stderr
    own = TRIGGERS[trigger]
    if own is None:
        assert result.returncode == 0, out
        assert out == ""
    else:
        assert result.returncode == 1, out
        assert result.stderr.startswith(f"Error: {books / 'main.bean'}: 1 error(s).\n  {books / 'main.bean'}:"), out
        assert own in result.stderr
    _no_ciphertext(out)


@pytest.mark.parametrize("kind", sorted(MEMBERS))
@pytest.mark.parametrize("trigger", sorted(TRIGGERS))
def test_a_write_validates_beside_the_decrypted_member(
    tmp_path: Path, feed_server: str, trigger: str, kind: str
) -> None:
    books = _books(tmp_path, feed_server, trigger, kind)
    member = (books / MEMBERS[kind]).read_bytes()
    # A ledger that already has the trigger's own error takes the write only with --allow-errors.
    flags = () if TRIGGERS[trigger] is None else ("--allow-errors",)

    result = _bea(
        books, feed_server, "add", "note", *flags, "--account", "Assets:Bank", "--date", "2026-01-02", "-m", "hi"
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert (books / "main.bean").read_text().endswith('2026-01-02 note Assets:Bank "hi"\n')
    assert (books / MEMBERS[kind]).read_bytes() == member
    _no_ciphertext(out)


@pytest.mark.parametrize("trigger", sorted(TRIGGERS))
def test_a_missing_key_is_refused_in_one_line(tmp_path: Path, feed_server: str, trigger: str) -> None:
    books = _books(tmp_path, feed_server, trigger, key=False)

    result = _bea(books, feed_server, "balance")

    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert result.stderr.startswith(
        f"Error: Included file '{books / '2025.bean.gpg'}' (included from '{books / 'main.bean'}') cannot be "
        "decrypted: gpg: decryption failed: No secret key."
    ), out
    assert result.stderr.count("\n") == 1, out
    _no_ciphertext(out)
