"""A currency sign on an amount is named as one, with the code to write instead (w1/602).

`-p 'Expenses:Groceries $12.50'`, `add balance --amount '$-12.50'` and a bulk
`"amount": "$12.50"` relayed Beancount's bare `Invalid token: '$12.50'`, and
quoted `-$12.50` without its minus. `add price --amount '$250.00'` and `add
custom -v amount:$300` said only "Amount must be 'NUMBER CURRENCY'", and `init
--opening-balance 'Assets:Checking $1000'` was told to use ASCII digits, which
it does. Each now quotes the amount as typed and names the code to write: the
one the sign names (`€` is EUR), else the ledger's sole operating currency
when the sign may stand for it, else a `CURRENCY` placeholder. Exit codes stay,
nothing is written, and the sign is never stripped silently.

A euro amount written with a decimal comma (`€12,50`, `€1.234,50`) is read
whole, and the number to write is the one `bea` reads as the same amount
(w1/603): the advice for `€1.234,50` quoted `'€1.234'` and said to write
`'1.234 EUR'`, a thousandth of the money, which pasted in with exit 0, and the
advice for `€12,50` copied the comma, which the comma rule refused next.
"""

from __future__ import annotations

import json
import os
import pty
import re
import select
import subprocess
import sys
import time
from pathlib import Path

import pytest
import typer

from bea_engine import amounts as engine_amounts
from bea_engine import protocol
from bea_engine.ledger import adding
from cli import amounts as frontend_amounts
from cli.commands.init import _prompted_opening_amount

ROOT = Path(__file__).resolve().parents[1]
USD = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Assets:Euro EUR\n"
    "2026-01-01 open Expenses:Groceries\n"
)
JPY = 'option "operating_currency" "JPY"\n2026-01-01 open Assets:Checking JPY\n2026-01-01 open Expenses:Groceries\n'
NONE = "2026-01-01 open Assets:Checking\n2026-01-01 open Expenses:Groceries\n"
HEAD = "Beancount amounts take a commodity code after the number, not a currency sign;"


def _advice(typed: str, written: str, *, alone: str | None = None) -> str:
    """The refusal of `typed`, written `written`; `alone` is the number a bare amount takes in its code."""
    code = written.split()[-1]
    tail = f", or {alone!r} alone, which takes the operating currency {code}" if alone else ""
    return f"{typed!r}: {HEAD} write {written!r}{tail}."


def _placeholder(typed: str, number: str, such: str) -> str:
    return f"{typed!r}: {HEAD} write '{number} CURRENCY' with the commodity's code, such as {such}."


def _ledger(tmp_path: Path, text: str = USD) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(text, encoding="utf-8")
    return path


def _refused(ledger: Path, directive: str, request: dict, error: type[Exception] = protocol.UsageError) -> list[str]:
    before = ledger.read_text(encoding="utf-8")
    with pytest.raises(error) as refusal:
        adding.answer(ledger, directive, request)
    assert ledger.read_text(encoding="utf-8") == before
    return list(getattr(refusal.value, "details", None) or [])


def _posting(ledger: Path, *postings: str) -> list[str]:
    return _refused(ledger, "transaction", {"date": "2026-01-05", "narration": "Lunch", "postings": list(postings)})


# ------------------------------------------------------------------ engine ---


@pytest.mark.parametrize(
    ("posting", "detail"),
    [
        ("Expenses:Groceries $12.50", _advice("$12.50", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries -$12.50", _advice("-$12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries $-12.50", _advice("$-12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries −$12.50", _advice("−$12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries 12.50 $", _advice("12.50 $", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries 12.50$", _advice("12.50$", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries $1,500.00", _advice("$1,500.00", "1,500.00 USD", alone="1,500.00")),
        # The sign names its one commodity; a number alone would take USD, not it.
        ("Expenses:Groceries €12.50", _advice("€12.50", "12.50 EUR")),
        ("Expenses:Groceries 12.50 €", _advice("12.50 €", "12.50 EUR")),
        # A code typed after the number is the one to keep.
        ("Expenses:Groceries $12.50 USD", _advice("$12.50 USD", "12.50 USD", alone="12.50")),
        # A cost or a price takes no operating currency for a number alone (w5/800).
        ("Assets:Broker 2 VTI {$100.00}", _advice("$100.00", "100.00 USD")),
        ("Assets:Broker 2 VTI @ $100.00", _advice("$100.00", "100.00 USD")),
        # An account opened for EUR alone writes a bare number in EUR.
        ("Assets:Euro $12.50", _advice("$12.50", "12.50 USD")),
        # `¥` and `£` cannot be USD: the placeholder, with what they may be.
        ("Expenses:Groceries ¥1000", _placeholder("¥1000", "1000", "JPY or CNY")),
        ("Expenses:Groceries £12.50", _placeholder("£12.50", "12.50", "GBP or GIP")),
    ],
)
def test_a_posting_names_the_sign_and_the_code(tmp_path: Path, posting: str, detail: str) -> None:
    assert _posting(_ledger(tmp_path), posting, "Assets:Checking") == [f"--posting 1: {detail}"]


def test_the_sign_is_read_on_the_ledgers_operating_currency(tmp_path: Path) -> None:
    jpy = _ledger(tmp_path, JPY)
    assert _posting(jpy, "Expenses:Groceries ¥1000", "Assets:Checking") == [
        f"--posting 1: {_advice('¥1000', '1000 JPY', alone='1000')}"
    ]
    # `$` on a JPY ledger, and on a ledger with no operating currency, is no one code.
    assert _posting(jpy, "Expenses:Groceries $10", "Assets:Checking") == [
        f"--posting 1: {_placeholder('$10', '10', 'USD or CAD')}"
    ]
    (tmp_path / "none").mkdir()
    bare = _ledger(tmp_path / "none", NONE)
    assert _posting(bare, "Expenses:Groceries $10", "Assets:Checking") == [
        f"--posting 1: {_placeholder('$10', '10', 'USD or CAD')}"
    ]


@pytest.mark.parametrize(
    ("posting", "token"),
    [
        # A sign glued to a word, or away from the number, keeps the lexer's message.
        ("Expenses:Groceries US$12", "$12"),
        ("Expenses:Groceries 12.50 USD $", "$"),
    ],
)
def test_a_sign_elsewhere_keeps_the_lexer_message(tmp_path: Path, posting: str, token: str) -> None:
    assert _posting(_ledger(tmp_path), posting, "Assets:Checking") == [f"--posting 1: Invalid token: {token!r}"]


@pytest.mark.parametrize(
    ("ledger_text", "amount", "detail"),
    [
        (USD, "$-12.50", _advice("$-12.50", "-12.50 USD")),
        (USD, "-$12.50", _advice("-$12.50", "-12.50 USD")),
        (USD, "-12.50 $", _advice("-12.50 $", "-12.50 USD")),
        (USD, "€12.50", _advice("€12.50", "12.50 EUR")),
        (JPY, "¥1000", _advice("¥1000", "1000 JPY")),
    ],
)
def test_a_balance_amount_names_the_sign(tmp_path: Path, ledger_text: str, amount: str, detail: str) -> None:
    request = {"date": "2026-01-06", "account": "Assets:Checking", "amount": amount}
    assert _refused(_ledger(tmp_path, ledger_text), "balance", request) == [f"--amount: {detail}"]


@pytest.mark.parametrize(
    ("ledger_text", "amount", "advice"),
    [
        (USD, "$12.50", _advice("$12.50", "12.50 USD")),
        (USD, "-$12.50", _advice("-$12.50", "-12.50 USD")),
        # Two words, but `$` is no currency: the grammar reads it, not the fast path.
        (USD, "12.50 $", _advice("12.50 $", "12.50 USD")),
        (USD, "€12.50", _advice("€12.50", "12.50 EUR")),
        (JPY, "¥1000", _advice("¥1000", "1000 JPY")),
    ],
)
def test_a_bulk_amount_names_the_sign(tmp_path: Path, ledger_text: str, amount: str, advice: str) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "postings": [{"account": "Expenses:Groceries", "amount": amount}, {"account": "Assets:Checking"}],
        }
    ]
    details = _refused(_ledger(tmp_path, ledger_text), "transactions", {"rows": rows}, protocol.LedgerError)
    (detail,) = [line for line in details if line.startswith("Row 1")]
    assert f"Could not parse amount {amount!r} as a posting fragment: {advice} Use 'NUMBER CURRENCY'" in detail


@pytest.mark.parametrize(
    "text",
    [
        "$12.50",
        "-$12.50",
        "$-12.50",
        "12.50 $",
        "12.50$",
        "€12.50",
        "¥1000",
        "$12.50 USD",
        "2 VTI {$1}",
        "US$12",
        "12 USD $",
        "€1.234,50",
        "€12,50",
        "-€0,99",
        "12,50 €",
        "1.234,50€",
        "2 VTI {€1.234,50}",
        "€1,000",
        "€1.2.3",
    ],
)
@pytest.mark.parametrize("operating", [["USD"], ["JPY"], [], ["USD", "EUR"]])
def test_the_frontend_and_engine_twins_agree(text: str, operating: list[str]) -> None:
    signed = frontend_amounts.signed_amount(text)
    assert signed == engine_amounts.signed_amount(text)
    if signed is not None:
        assert frontend_amounts.currency_sign_advice(signed, lambda: operating) == engine_amounts.currency_sign_advice(
            signed, lambda: operating
        )


@pytest.mark.parametrize("value", ["$1000", "1000 $", "-€25"])
def test_the_prompted_opening_balance_names_the_sign(value: str) -> None:
    number = value.replace("$", "").replace("€", "").strip()
    with pytest.raises(typer.BadParameter) as refusal:
        _prompted_opening_amount("USD")(value)
    assert (
        str(refusal.value)
        == f"Invalid amount {value!r}: write the number without its currency sign, such as {number!r}."
    )


# ---------------------------------------------------------------- real bea ---


def _bea(cwd: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    """`bea` as a fresh process, with no terminal and an isolated config and cache."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("BEA_") and key != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(cwd / "config"),
        XDG_CACHE_HOME=str(cwd / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=cwd,
        env=env,
        input=stdin,
        stdin=None if stdin is not None else subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=180,
        check=False,
    )


#: Each form as typed, the ledger it is typed on, its number and the code it names there.
FORMS = {
    "$12.50": (USD, "12.50", "USD"),
    "-$12.50": (USD, "-12.50", "USD"),
    "12.50 $": (USD, "12.50", "USD"),
    "€12.50": (USD, "12.50", "EUR"),
    "¥1000": (JPY, "1000", "JPY"),
}
SURFACES = ["posting", "balance", "bulk", "price", "custom", "init"]


def _run(tmp_path: Path, surface: str, form: str, *json_flag: str) -> tuple[subprocess.CompletedProcess[str], str]:
    """Type `form` into one surface; return the run and the refusal it must carry."""
    ledger_text, number, code = FORMS[form]
    ledger = _ledger(tmp_path, ledger_text)
    operating = "JPY" if ledger_text == JPY else "USD"
    alone = number if code == operating else None
    advice = _advice(form, f"{number} {code}", alone=alone)
    on = ("-f", str(ledger))
    if surface == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", f"Expenses:Groceries {form}")
        return _bea(tmp_path, *json_flag, *on, *args, "-p", "Assets:Checking"), f"--posting 1: {advice}"
    if surface == "balance":
        args = ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"--amount: {_advice(form, f'{number} {code}')}"
    if surface == "bulk":
        rows = [
            {
                "date": "2026-01-05",
                "postings": [{"account": "Expenses:Groceries", "amount": form}, {"account": "Assets:Checking"}],
            }
        ]
        run = _bea(tmp_path, *json_flag, *on, "add", "transactions", "--from", "-", stdin=json.dumps(rows))
        return run, f"as a posting fragment: {_advice(form, f'{number} {code}')}"
    if surface == "price":
        args = ("add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"Invalid value: {_advice(form, f'{number} {code}')}"
    if surface == "custom":
        args = ("add", "custom", "--date", "2026-01-06", "-t", "budget", "-v", f"amount:{form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"Invalid value: {_advice(form, f'{number} {code}')}"
    balance = f"Assets:Checking {form}"
    args = ("init", "books", "--currency", operating, "--date", "2026-01-01", "--opening-balance", balance)
    return _bea(tmp_path, "--no-input", *json_flag, *args), f"--opening-balance {balance!r}: {advice}"


@pytest.mark.parametrize("surface", SURFACES)
@pytest.mark.parametrize("form", list(FORMS))
def test_the_cli_names_the_sign_in_text_and_json(tmp_path: Path, surface: str, form: str) -> None:
    exit_code = 1 if surface == "bulk" else 2
    (tmp_path / "text").mkdir()
    text, expected = _run(tmp_path / "text", surface, form)
    assert text.returncode == exit_code, text.stderr
    assert expected in text.stderr
    assert "Invalid token" not in text.stderr
    assert "ASCII digits" not in text.stderr

    (tmp_path / "json").mkdir()
    answered, expected = _run(tmp_path / "json", surface, form, "--json")
    assert answered.returncode == exit_code, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    assert error["exit_code"] == exit_code
    said = [error["message"], *(error.get("details") or [])]
    assert any(expected in line for line in said), said

    for run in ("text", "json"):
        folder = tmp_path / run
        if surface == "init":
            assert not (folder / "books").exists()
        else:
            assert (folder / "main.bean").read_text(encoding="utf-8") == FORMS[form][0]


# ----------------------------------------------------- decimal comma (w1/603) ---

EUR = (
    'option "operating_currency" "EUR"\n'
    "2026-01-01 open Assets:Checking EUR\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Food\n"
)
#: Each euro amount as typed, and the number `bea` reads it as.
COMMA_FORMS = {
    "€1.234,50": "1234.50",
    "€12,50": "12.50",
    "-€0,99": "-0.99",
    "12,50 €": "12.50",
    "1.234,50€": "1234.50",
    "1.234,50 €": "1234.50",
}


@pytest.mark.parametrize(
    ("posting", "detail"),
    [
        *((f"Expenses:Food {form}", _advice(form, f"{n} EUR", alone=n)) for form, n in COMMA_FORMS.items()),
        ("Assets:Broker 2 VTI {€1.234,50}", _advice("€1.234,50", "1234.50 EUR")),
        ("Expenses:Food 10 GBP @ €1,15", _advice("€1,15", "1.15 EUR")),
        # A comma that groups in threes is how bea reads it already.
        ("Expenses:Food €1,000", _advice("€1,000", "1,000 EUR", alone="1,000")),
        ("Expenses:Food €1,234.50", _advice("€1,234.50", "1,234.50 EUR", alone="1,234.50")),
    ],
)
def test_a_decimal_comma_is_read_whole_and_written_with_a_point(tmp_path: Path, posting: str, detail: str) -> None:
    # One line per amount: `12,50 €` was refused for its comma, then for its sign.
    assert _posting(_ledger(tmp_path, EUR), posting, "Assets:Checking") == [f"--posting 1: {detail}"]


def test_another_numbers_comma_keeps_its_own_refusal(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, EUR)
    comma = "Invalid amount '2,5': it holds a decimal comma. A comma is read only as a thousands separator"
    details = _posting(ledger, "Assets:Broker 2,5 VTI {€12,50}", "Assets:Checking")
    assert len(details) == 2 and details[0].startswith(f"--posting 1: {comma}"), details
    assert details[1] == f"--posting 1: {_advice('€12,50', '12.50 EUR')}"


@pytest.mark.parametrize(("amount", "number"), [("12,50 €", "12.50"), ("1.234,50€", "1234.50")])
def test_a_balance_amount_gets_one_line(tmp_path: Path, amount: str, number: str) -> None:
    request = {"date": "2026-01-06", "account": "Assets:Checking", "amount": amount}
    assert _refused(_ledger(tmp_path, EUR), "balance", request) == [f"--amount: {_advice(amount, f'{number} EUR')}"]


def _comma_run(
    tmp_path: Path, surface: str, amount: str, *json_flag: str, posting: str = "Expenses:Food", ledger: str = EUR
) -> subprocess.CompletedProcess[str]:
    """Type `amount` into one surface of `bea`, on a fresh copy of `ledger` in `tmp_path`."""
    tmp_path.mkdir()
    on = ("-f", str(_ledger(tmp_path, ledger)))
    if surface == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", f"{posting} {amount}")
        return _bea(tmp_path, *json_flag, *on, *args, "-p", "Assets:Checking")
    if surface == "balance":
        args = ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={amount}")
        return _bea(tmp_path, *json_flag, *on, *args)
    if surface == "bulk":
        rows = [
            {"date": "2026-01-05", "postings": [{"account": posting, "amount": amount}, {"account": "Assets:Checking"}]}
        ]
        return _bea(tmp_path, *json_flag, *on, "add", "transactions", "--from", "-", stdin=json.dumps(rows))
    if surface == "price":
        args = ("add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={amount}")
        return _bea(tmp_path, *json_flag, *on, *args)
    if surface == "custom":
        # Not a budget, which is stored positive outside Income.
        args = ("add", "custom", "--date", "2026-01-06", "-t", "estimate", "-v", f"amount:{amount}")
        return _bea(tmp_path, *json_flag, *on, *args)
    balance = f"Assets:Checking {amount}"
    args = ("init", "books", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", balance)
    return _bea(tmp_path, "--no-input", *json_flag, *args)


def _written(folder: Path, surface: str, ledger: str = EUR) -> str:
    """What `bea` wrote in `folder`: the new ledger, or what it appended to `ledger`."""
    if surface == "init":
        return (folder / "books" / "main.bean").read_text(encoding="utf-8")
    text = (folder / "main.bean").read_text(encoding="utf-8")
    assert text.startswith(ledger)
    return text[len(ledger) :]


def _suggested(advice: str) -> list[str]:
    """What the advice says to write: the amount with its code, then the number alone when it offers one."""
    return re.findall(r"write '([^']*)'|or '([^']*)' alone", advice)


@pytest.mark.parametrize("surface", SURFACES)
@pytest.mark.parametrize("form", list(COMMA_FORMS))
def test_the_cli_suggests_the_typed_amount_and_pasting_it_writes(tmp_path: Path, surface: str, form: str) -> None:
    number = COMMA_FORMS[form]
    alone = number if surface in ("posting", "init") else None
    advice = _advice(form, f"{number} EUR", alone=alone)
    exit_code = 1 if surface == "bulk" else 2

    text = _comma_run(tmp_path / "text", surface, form)
    assert text.returncode == exit_code, text.stderr
    assert advice in text.stderr
    assert "A comma is read only" not in text.stderr and "Invalid token" not in text.stderr
    assert text.stderr.count("Beancount amounts take a commodity code") == 1, text.stderr

    answered = _comma_run(tmp_path / "json", surface, form, "--json")
    assert answered.returncode == exit_code, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    said = [error["message"], *(error.get("details") or [])]
    assert sum(advice in line for line in said) == 1, said

    if surface == "init":
        assert not (tmp_path / "text" / "books").exists() and not (tmp_path / "json" / "books").exists()
    else:
        assert _written(tmp_path / "text", surface) == _written(tmp_path / "json", surface) == ""

    # Pasted back, each suggestion writes the typed amount. A balance asserts
    # what a transaction the day before brought in.
    funded = EUR + f'2026-01-05 * "Pay"\n  Assets:Checking  {number} EUR\n  Expenses:Food\n'
    ledger = funded if surface == "balance" else EUR
    for index, (written, bare) in enumerate(_suggested(advice)):
        pasted = _comma_run(tmp_path / f"pasted{index}", surface, written or bare, ledger=ledger)
        if surface == "price" and number.startswith("-"):
            # A price cannot be negative; the refusal names the amount the suggestion was read as.
            assert f"Negative prices are not allowed: {number} EUR." in pasted.stderr
            continue
        assert pasted.returncode == 0, pasted.stderr
        wrote = _written(tmp_path / f"pasted{index}", surface, ledger)
        assert re.search(rf"(?<![\d.-]){re.escape(number)} EUR\b", wrote), wrote


@pytest.mark.parametrize("surface", ["posting", "bulk"])
@pytest.mark.parametrize(
    ("typed", "posting", "refused", "number", "wrote"),
    [
        ("2 VTI {€1.234,50}", "Assets:Broker", "€1.234,50", "1234.50", r"2 VTI \{1234\.50 EUR"),
        ("10 GBP @ €1,15", "Expenses:Food", "€1,15", "1.15", r"10 GBP @ 1\.15 EUR"),
    ],
)
def test_a_cost_or_price_suggests_the_typed_number(
    tmp_path: Path, surface: str, typed: str, posting: str, refused: str, number: str, wrote: str
) -> None:
    advice = _advice(refused, f"{number} EUR")
    run = _comma_run(tmp_path / "typed", surface, typed, posting=posting)
    assert run.returncode == (1 if surface == "bulk" else 2), run.stderr
    assert advice in run.stderr
    assert _written(tmp_path / "typed", surface) == ""
    pasted = _comma_run(tmp_path / "pasted", surface, typed.replace(refused, f"{number} EUR"), posting=posting)
    assert pasted.returncode == 0, pasted.stderr
    assert re.search(wrote, _written(tmp_path / "pasted", surface))


def _prompted_init(tmp_path: Path, *answers: str) -> tuple[int, str]:
    """`bea init books` in a terminal, giving the checking opening balance each answer in turn."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("BEA_") and key != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    pid, fd = pty.fork()
    if pid == 0:  # pragma: no cover - replaced by exec in the child
        os.chdir(tmp_path)
        argv = ["init", "books", "--currency", "EUR", "--date", "2026-01-01"]
        os.execve(sys.executable, [sys.executable, "-m", "cli.main", *argv], env)
    screen = b""
    pending = list(answers)
    deadline = time.time() + 90
    try:
        while True:
            ready, _, _ = select.select([fd], [], [], 0.2)
            if ready:
                try:
                    screen += os.read(fd, 65536)
                except OSError:
                    pass
            if pending and screen.count(b"Checking opening balance") > len(answers) - len(pending):
                os.write(fd, pending.pop(0).encode() + b"\r")
            finished, status = os.waitpid(pid, os.WNOHANG)
            if finished:
                break
            assert time.time() < deadline, f"init did not finish: {screen!r}"
    finally:
        os.close(fd)
    return os.waitstatus_to_exitcode(status), screen.decode("utf-8", "replace")


@pytest.mark.parametrize("form", list(COMMA_FORMS))
def test_the_prompt_suggests_the_typed_number_and_takes_it(tmp_path: Path, form: str) -> None:
    number = COMMA_FORMS[form]
    code, screen = _prompted_init(tmp_path, form, number)
    assert code == 0, screen
    shown = " ".join(screen.split())
    assert f"Invalid amount {form!r}: write the number without its currency sign, such as {number!r}." in shown
    assert "A comma is read only" not in shown and "ASCII digits" not in shown
    assert re.search(rf"Assets:Checking +{re.escape(number)} EUR", _written(tmp_path, "init"))
