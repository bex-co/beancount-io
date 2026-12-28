import asyncio
import json
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from cli import context

# ---------------------------------------------------------------------------
# Optional Beangulp / Beanprice integration (session venv)
# ---------------------------------------------------------------------------

CLI_ROOT = Path(__file__).resolve().parents[1]


def _uv_python_install_dir() -> str | None:
    """Where uv keeps its standalone CPythons, resolved before any test moves `XDG_DATA_HOME`."""
    if configured := os.environ.get("UV_PYTHON_INSTALL_DIR"):
        return configured
    try:
        found = subprocess.run(["uv", "python", "dir"], capture_output=True, text=True, check=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return None
    return found.stdout.strip() or None


UV_PYTHON_INSTALL_DIR = _uv_python_install_dir()


@pytest.fixture
def tmp_path(tmp_path: Path) -> Path:
    """Keep the four-level ledger-root search inside this test's own workspace.

    Three private parents prevent discovery from reading other tests' ledgers
    or spending its budget on a sibling worker's files. Short names also keep
    paths in output assertions within the same display widths as before.
    """
    workspace = tmp_path / "w" / "s" / "b"
    workspace.mkdir(parents=True)
    return workspace


@pytest.fixture(scope="session")
def optional_engine_python(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A Python with beancount + beangulp + beanprice, for BEA_ENGINE_PYTHON."""
    root = tmp_path_factory.mktemp("optional-engine")
    venv = root / "venv"
    subprocess.run(
        ["uv", "venv", "--python", "3.12", str(venv)],
        check=True,
        cwd=CLI_ROOT,
        capture_output=True,
        text=True,
    )
    python = venv / ("Scripts" if sys.platform == "win32" else "bin") / "python"
    install = subprocess.run(
        [
            "uv",
            "pip",
            "install",
            "--python",
            str(python),
            "beancount==3.2.3",
            "beangulp==0.2.0",
            "beanprice==2.1.0",
        ],
        check=False,
        cwd=CLI_ROOT,
        capture_output=True,
        text=True,
    )
    if install.returncode != 0:
        pytest.skip(f"Could not install optional engine packages: {install.stderr[-500:]}")
    probe = subprocess.run(
        [str(python), "-c", "import beangulp, beanprice, beancount"],
        capture_output=True,
        text=True,
        check=False,
    )
    if probe.returncode != 0:
        pytest.skip(f"Optional packages not importable: {probe.stderr[-500:]}")
    return python


@pytest.fixture
def use_optional_engine(monkeypatch: pytest.MonkeyPatch, optional_engine_python: Path) -> Path:
    """Point this test's bea at the session optional engine."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", str(optional_engine_python))
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    return optional_engine_python


@pytest.fixture(scope="session")
def beangulp_engine(tmp_path_factory: pytest.TempPathFactory) -> str:
    """A `BEA_ENGINE_PYTHON` wrapper over the project environment plus the real beangulp, skipping offline.

    Lighter than `optional_engine_python`: a `uv run --with` overlay rather
    than a fresh venv, for the OFX import tests.
    """
    if sys.platform == "win32":
        pytest.skip("the overlay wrapper is a POSIX shell script")
    wrapper = tmp_path_factory.mktemp("ofx-engine") / "ofx-python"
    wrapper.write_text(
        f'#!/bin/sh\nexec uv run --quiet --project "{CLI_ROOT}" --with beangulp==0.2.0 --no-sync python "$@"\n'
    )
    wrapper.chmod(0o755)
    probe = subprocess.run(
        [str(wrapper), "-c", "import examples.importers.ofx"],
        capture_output=True,
        text=True,
        timeout=300,
        cwd=CLI_ROOT,
        check=False,
    )
    if probe.returncode != 0:
        pytest.skip(f"beangulp overlay unavailable: {(probe.stderr or probe.stdout)[-500:]}")
    return str(wrapper)


@pytest.fixture(autouse=True)
def event_loop() -> Iterator[None]:
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    yield
    loop.close()
    asyncio.set_event_loop(None)


@pytest.fixture(autouse=True)
def bea_config_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """Give every test its own `HOME`, `~/.config/bea`, and a clean `BEA_*` environment.

    Autouse, because a test that read the developer's real credentials or wrote
    to their config directory would be both flaky and rude.
    """
    directory = tmp_path / "bea-config"
    monkeypatch.setenv("BEA_CONFIG_DIR", str(directory))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "xdg-config"))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "xdg-cache"))
    # `XDG_DATA_HOME` is where a provisioned Beancount engine lives. Pointed at
    # tmp so no test can reuse — or corrupt — the developer's real engine; with
    # nothing installed there, `cli.engine.launch` falls through to running the
    # helper out of this checkout instead of provisioning one.
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "xdg-data"))
    # Beanquery ignores XDG: it saves its shell history to, and replays its init
    # file from, `~/.config/beanquery`. A child that inherits the developer's
    # `HOME` appends their history and runs their `.format` or `.output` lines.
    monkeypatch.setenv("HOME", str(tmp_path / "home-dir"))
    # uv looks for its standalone CPythons under `XDG_DATA_HOME` too. Keep it on
    # the real ones: with `python-preference = "only-managed"` (pyproject.toml), a
    # nested `uv run --project` would otherwise see the checkout's venv as foreign
    # and rebuild it in the middle of the suite.
    if UV_PYTHON_INSTALL_DIR:
        monkeypatch.setenv("UV_PYTHON_INSTALL_DIR", UV_PYTHON_INSTALL_DIR)
    for name in ("BEA_FILE", "BEA_TOKEN", "CI", "BEA_ENGINE_PYTHON", "BEA_ENGINE_DIR"):
        monkeypatch.delenv(name, raising=False)
    # No test may reach the real index. The notifier is off by default and its
    # endpoint points at a closed port, so a check that slips past the gate
    # fails instantly instead of asking PyPI about a release.
    monkeypatch.setenv("BEA_NO_UPDATE_NOTIFIER", "1")
    monkeypatch.setenv("BEA_UPDATE_API_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("BEA_TAP_FORMULA_URL", "http://127.0.0.1:9/bea.rb")
    context.configure()
    yield directory
    # Error paths and timeouts can leave the notifier running after the CLI
    # returns. Finish it before monkeypatch restores cache paths and endpoints.
    for worker in threading.enumerate():
        if worker.name in {"bea-update-check", "bea-update-fetch"}:
            worker.join(timeout=5)
            assert not worker.is_alive(), "Update check outlived its isolated test environment"


@pytest.fixture
def immutable() -> Iterator[Callable[[Path], None]]:
    """Mark a file immutable (`chflags uchg`), clearing the flag at teardown so the scratch folder can go.

    Only macOS and the BSDs have file flags; elsewhere the test is skipped.
    """
    if not hasattr(os, "chflags"):
        pytest.skip("no BSD file flags on this platform")
    import stat

    marked: list[Path] = []

    def mark(path: Path) -> None:
        os.chflags(path, stat.UF_IMMUTABLE)
        marked.append(path)

    yield mark
    for path in marked:
        try:
            os.chflags(path, 0)
        except OSError:
            pass


@dataclass
class FakeIndex:
    """A stand-in for PyPI's JSON API: what it answers, how slowly, and who asked."""

    version: str | None = "9.9.9"
    delay: float = 0.0
    #: Seconds between the body's bytes: a slow link or an inspecting proxy.
    trickle: float = 0.0
    requests: list[str] = field(default_factory=list)


class _IndexHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler's spelling
        index: FakeIndex = self.server.index  # type: ignore[attr-defined]
        index.requests.append(self.path)
        time.sleep(index.delay)
        if index.version is None:
            self.send_error(500)
            return
        body = (
            f'version "{index.version}"\n'
            if self.path == "/bea.rb"
            else json.dumps({"info": {"version": index.version}})
        ).encode()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if not index.trickle:
                self.wfile.write(body)
            for byte in body if index.trickle else b"":
                self.wfile.write(bytes([byte]))
                self.wfile.flush()
                time.sleep(index.trickle)
        except (BrokenPipeError, ConnectionResetError):
            # The timeout test hangs up mid-answer on purpose. That is the
            # behavior under test, not a failure, and the default handler would
            # print a socketserver traceback into the suite's output for it.
            pass

    def log_message(self, *args: object) -> None:
        """Silence the default stderr access log, which would land in test output."""


@pytest.fixture
def fake_index(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeIndex]:
    """Serve the update check from localhost, and turn the notifier back on."""
    index = FakeIndex()
    server = ThreadingHTTPServer(("127.0.0.1", 0), _IndexHandler)
    server.index = index  # type: ignore[attr-defined]
    # A short poll interval so teardown is immediate: at the default 0.5s,
    # shutting the server down would dominate the suite's runtime.
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    monkeypatch.delenv("BEA_NO_UPDATE_NOTIFIER", raising=False)
    monkeypatch.setenv("BEA_UPDATE_API_URL", f"http://127.0.0.1:{server.server_address[1]}")
    monkeypatch.setenv("BEA_TAP_FORMULA_URL", f"http://127.0.0.1:{server.server_address[1]}/bea.rb")
    try:
        yield index
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def logged_in(monkeypatch: pytest.MonkeyPatch) -> None:
    """Authenticate the way an unattended job does, through the real credential path."""
    monkeypatch.setenv("BEA_TOKEN", "test-token")


@dataclass
class GitRemote:
    url: str
    """The ssh URL the stubbed server hands out; git rewrites it to `origin`."""
    origin: Path


@pytest.fixture
def git_remote(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> GitRemote:
    """A bare local repository reachable as an `ssh://` clone URL.

    `bea cloud ledger clone` only accepts ssh/https remotes from the server, so
    tests cannot hand it a filesystem path. Instead the clone URL is a real
    ssh URL that git's `url.<base>.insteadOf` (set through the environment the
    clone inherits) rewrites to the local bare repository: no network, no ssh.
    """
    origin = tmp_path / "origin.git"
    subprocess.run(["git", "init", "--bare", str(origin)], check=True, capture_output=True)
    url = "ssh://git@example.test/alice/books.git"
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", f"url.{origin.as_uri()}.insteadOf")
    monkeypatch.setenv("GIT_CONFIG_VALUE_0", url)
    return GitRemote(url=url, origin=origin)


@pytest.fixture
def tmp_bean_file(tmp_path: Path) -> Path:
    f = tmp_path / "main.bean"
    f.write_text("")
    return f


# Beancount caches a load only when it took a second, and times it with
# `time.time()`. A cache test makes a small ledger that slow with a ledger
# plugin that sleeps 1.05 s, a 50 ms margin, and macOS can step the wall clock
# back by more than that during the load: the load then measures under a second
# and is not cached (w1/461). The plugin runs after the loader has read the
# clock, so it cannot fix that itself. On a child's `PYTHONPATH`, this
# directory's `sitecustomize.py` has the loader time the load on the monotonic
# clock instead (w1/462).
MONOTONIC_LOAD_CLOCK = CLI_ROOT / "tests" / "fixtures" / "monotonic_load_clock"


@pytest.fixture
def monotonic_load_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """Engine children of an in-process `bea` run time their loads on the monotonic clock."""
    inherited = os.environ.get("PYTHONPATH")
    monkeypatch.setenv("PYTHONPATH", os.pathsep.join([str(MONOTONIC_LOAD_CLOCK), *([inherited] if inherited else [])]))


#: One OFX statement row: (trntype, dtposted, trnamt, fitid or None, name, memo or None).
OfxRow = tuple[str, str, str, str | None, str, str | None]

#: The canonical synthetic OFX rows: a debit with a memo and a credit.
OFX_CHECKING_ROWS: list[OfxRow] = [
    ("DEBIT", "20260803", "-42.50", "TXN-001", "PEETS COFFEE", "CARD PURCHASE"),
    ("CREDIT", "20260805", "1200.00", "TXN-002", "PAYROLL", "DIRECT DEP"),
]

_OFX_ROW = "<STMTTRN><TRNTYPE>{trntype}<DTPOSTED>{posted}<TRNAMT>{amount}{fitid}<NAME>{name}{memo}</STMTTRN>"

_OFX_FILE = """\
OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20260810<CURDEF>USD<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM><BANKID>111000025<ACCTID>{acctid}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260801<DTEND>20260810
{rows}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>5400.00<DTASOF>20260810</LEDGERBAL>
</STMTRS></STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
"""


def render_ofx(rows: list[OfxRow] | None = None, *, acctid: str = "CHK-9") -> str:
    """Render a synthetic OFX statement file for import tests. All ids are invented."""
    rendered = "\n".join(
        _OFX_ROW.format(
            trntype=trntype,
            posted=posted,
            amount=amount,
            fitid=f"<FITID>{fitid}" if fitid is not None else "",
            name=name,
            memo=f"<MEMO>{memo}" if memo is not None else "",
        )
        for trntype, posted, amount, fitid, name, memo in (rows if rows is not None else OFX_CHECKING_ROWS)
    )
    return _OFX_FILE.format(acctid=acctid, rows=rendered)


def write_ofx(path: Path, rows: list[OfxRow] | None = None, *, acctid: str = "CHK-9") -> Path:
    """Write a synthetic OFX statement file for import tests. All ids are invented."""
    path.write_text(render_ofx(rows, acctid=acctid))
    return path


#: A brokerage statement as real exports write it (w1/438): a cash deposit in
#: an `INVBANKTRAN` (a bank-style `STMTTRN` inside) beside a buy and a
#: dividend. Upstream's walk read the deposit and skipped the rest.
BROKERAGE_WITH_CASH_OFX = """\
OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<INVSTMTMSGSRSV1><INVSTMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<INVSTMTRS><DTASOF>20260810<CURDEF>USD
<INVACCTFROM><BROKERID>broker.example<ACCTID>BRK-1</INVACCTFROM>
<INVTRANLIST><DTSTART>20260801<DTEND>20260810
<INVBANKTRAN><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260801<TRNAMT>5000.00<FITID>CASH-1<NAME>ACH DEPOSIT</STMTTRN>\
<SUBACCTFUND>CASH</INVBANKTRAN>
<BUYSTOCK><INVBUY><INVTRAN><FITID>INV-1<DTTRADE>20260805</INVTRAN><SECID><UNIQUEID>037833100<UNIQUEIDTYPE>CUSIP\
</SECID><UNITS>10<UNITPRICE>200.00<TOTAL>-2000.00<SUBACCTSEC>CASH<SUBACCTFUND>CASH</INVBUY><BUYTYPE>BUY</BUYSTOCK>
<INCOME><INVTRAN><FITID>DIV-1<DTTRADE>20260809</INVTRAN><SECID><UNIQUEID>037833100<UNIQUEIDTYPE>CUSIP</SECID>\
<INCOMETYPE>DIV<TOTAL>12.34<SUBACCTSEC>CASH<SUBACCTFUND>CASH</INCOME>
</INVTRANLIST>
<INVBAL><AVAILCASH>3012.34<MARGINBALANCE>0<SHORTBALANCE>0</INVBAL>
</INVSTMTRS></INVSTMTTRNRS></INVSTMTMSGSRSV1>
</OFX>
"""
