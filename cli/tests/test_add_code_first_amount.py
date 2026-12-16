"""An amount written with its commodity code first is named as one, with the spelling to write (w1/604).

Bank statements and invoices print the code first: `EUR 12.50`, `CHF
1'234.50`. `--posting`, `add balance --amount` and a bulk `amount` relayed
Beancount's `syntax error, unexpected NUMBER, expecting end of file or EOL or
ATAT or AT` (`unexpected CURRENCY` for `-EUR 12.50`), `add price --amount` and
`add custom -v amount:` called `'EUR'` the invalid amount, and `init
--opening-balance 'Assets:Checking EUR 100'` called `'100'` an invalid
operating currency. Each now quotes the amount as typed and the spelling to
write, number first, with the `{}` or `@` it sits in. Exit codes stay, nothing
is written, and the amount is never reordered silently.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine import amounts as engine_amounts
from bea_engine import protocol
from bea_engine.ledger import adding
from cli import amounts as frontend_amounts

ROOT = Path(__file__).resolve().parents[1]
EUR = (
    'option "operating_currency" "EUR"\n'
    "2026-01-01 open Assets:Checking EUR\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Food\n"
)
HEAD = "Beancount writes the commodity after the number;"


def _advice(typed: str, written: str) -> str:
    return f"{typed!r}: {HEAD} write {written!r}."


def _ledger(tmp_path: Path, text: str = EUR) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(text, encoding="utf-8")
    return path


def _refused(ledger: Path, directive: str, request: dict, error: type[Exception] = protocol.UsageError) -> list[str]:
    before = ledger.read_text(encoding="utf-8")
    with pytest.raises(error) as refusal:
        adding.answer(ledger, directive, request)
    assert ledger.read_text(encoding="utf-8") == before
    return list(getattr(refusal.value, "details", None) or [])


def _posting(ledger: Path, posting: str) -> list[str]:
    request = {"date": "2026-01-05", "narration": "Lunch", "postings": [posting, "Assets:Checking"]}
    return _refused(ledger, "transaction", request)


# ------------------------------------------------------------------ engine ---


@pytest.mark.parametrize(
    ("posting", "typed", "written"),
    [
        ("Expenses:Food EUR 12.50", "EUR 12.50", "12.50 EUR"),
        ("Expenses:Food -EUR 12.50", "-EUR 12.50", "-12.50 EUR"),
        ("Expenses:Food EUR -12.50", "EUR -12.50", "-12.50 EUR"),
        ("Expenses:Food −EUR 12.50", "−EUR 12.50", "-12.50 EUR"),
        ("Expenses:Food EUR  12.50", "EUR  12.50", "12.50 EUR"),
        # A cost or a price is quoted with the braces or the `@` it sits in.
        ("Assets:Broker 2 VTI {EUR 100}", "{EUR 100}", "{100 EUR}"),
        ("Assets:Broker 2 VTI {{EUR 200}}", "{{EUR 200}}", "{{200 EUR}}"),
        ("Expenses:Food 10 GBP @ EUR 1.15", "@ EUR 1.15", "@ 1.15 EUR"),
        ("Expenses:Food 10 GBP @@ EUR 11.50", "@@ EUR 11.50", "@@ 11.50 EUR"),
        # Not the whole cost: the amount alone.
        ("Assets:Broker 2 VTI {EUR 100, 2026-01-01}", "EUR 100", "100 EUR"),
        # The parser stops at the first of two.
        ("Assets:Broker 2 VTI {EUR 100} @ EUR 110", "{EUR 100}", "{100 EUR}"),
        # The number is the one bea reads as the typed amount: one line, not the comma rule first.
        ("Expenses:Food EUR 12,50", "EUR 12,50", "12.50 EUR"),
        ("Expenses:Food EUR 1.234,50", "EUR 1.234,50", "1234.50 EUR"),
        ("Expenses:Food EUR 1,234.50", "EUR 1,234.50", "1,234.50 EUR"),
        ("Expenses:Food CHF 1'234.50", "CHF 1'234.50", "1234.50 CHF"),
    ],
)
def test_a_posting_names_the_order(tmp_path: Path, posting: str, typed: str, written: str) -> None:
    assert _posting(_ledger(tmp_path), posting) == [f"--posting 1: {_advice(typed, written)}"]


@pytest.mark.parametrize(
    ("posting", "detail"),
    [
        # Not a code and a number alone: the parser's message stays.
        (
            "Expenses:Food EUR 12.50 lunch",
            [
                "syntax error, unexpected NUMBER, expecting end of file or EOL or ATAT or AT",
                "Invalid token: 'lunch'",
            ],
        ),
        ("Expenses:Food twelve USD", ["Invalid token: 'twelve'"]),
        ("Expenses:Food 12.50 EUR 3", ["syntax error, unexpected NUMBER, expecting end of file or EOL or ATAT or AT"]),
        # w1/601's miscased code and w1/602's currency sign keep their own advice.
        (
            "Expenses:Food 12.50 usd",
            [
                "'usd' is not one commodity; use capital letters and digits, optionally with ' . _ - inside, "
                "such as USD, VFINX, NT.TO or /6J. Did you mean 'USD'?"
            ],
        ),
        (
            "Expenses:Food $12.50",
            [
                "'$12.50': Beancount amounts take a commodity code after the number, not a currency sign; "
                "write '12.50 CURRENCY' with the commodity's code, such as USD or CAD."
            ],
        ),
    ],
)
def test_other_postings_keep_their_message(tmp_path: Path, posting: str, detail: list[str]) -> None:
    assert _posting(_ledger(tmp_path), posting) == [f"--posting 1: {line}" for line in detail]


@pytest.mark.parametrize(
    ("amount", "written"),
    [
        ("EUR 12.50", "12.50 EUR"),
        ("-EUR 12.50", "-12.50 EUR"),
        ("EUR -12.50", "-12.50 EUR"),
        ("EUR 12,50", "12.50 EUR"),
    ],
)
def test_a_balance_amount_names_the_order(tmp_path: Path, amount: str, written: str) -> None:
    request = {"date": "2026-01-06", "account": "Assets:Checking", "amount": amount}
    assert _refused(_ledger(tmp_path), "balance", request) == [f"--amount: {_advice(amount, written)}"]


@pytest.mark.parametrize(
    ("amount", "typed", "written"),
    [
        ("EUR 12.50", "EUR 12.50", "12.50 EUR"),
        ("-EUR 12.50", "-EUR 12.50", "-12.50 EUR"),
        ("2 VTI {EUR 100}", "{EUR 100}", "{100 EUR}"),
        ("10 GBP @ EUR 1.15", "@ EUR 1.15", "@ 1.15 EUR"),
    ],
)
def test_a_bulk_amount_names_the_order(tmp_path: Path, amount: str, typed: str, written: str) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "postings": [{"account": "Assets:Broker", "amount": amount}, {"account": "Assets:Checking"}],
        }
    ]
    details = _refused(_ledger(tmp_path), "transactions", {"rows": rows}, protocol.LedgerError)
    (detail,) = [line for line in details if line.startswith("Row 1")]
    assert f"Could not parse amount {amount!r} as a posting fragment: {_advice(typed, written)} Use 'NUMBER" in detail


@pytest.mark.parametrize(
    "text",
    [
        "EUR 12.50",
        "-EUR 12.50",
        "EUR -12.50",
        "−EUR 12.50",
        "Expenses:Food EUR 12.50",
        "2 VTI {EUR 100} @ EUR 110",
        "EUR 1.234,50",
        "CHF 1'234.50",
        "EUR .5",
        # None of these is a code typed before a number bea reads.
        "-EUR -12.50",
        "EUR12.50",
        "EUR 1,2,3",
        "CHF 1'234,50",
        "EUR 2026-01-01",
        '"EUR 12" x',
        "Assets:US 100",
        "12.50 USD lunch",
    ],
)
def test_the_frontend_and_engine_twins_agree(text: str) -> None:
    found = frontend_amounts.code_first_amounts(text)
    assert found == engine_amounts.code_first_amounts(text)
    for amount in found:
        assert text[amount.start : amount.end] == amount.typed
        assert frontend_amounts.code_first_advice(amount.typed, amount.written) == engine_amounts.code_first_advice(
            amount.typed, amount.written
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


def _run(
    folder: Path, surface: str, amount: str, *json_flag: str, posting: str = "Expenses:Food", ledger: str = EUR
) -> subprocess.CompletedProcess[str]:
    """Type `amount` into one surface of `bea`, on a fresh copy of `ledger` in `folder`."""
    folder.mkdir()
    on = ("-f", str(_ledger(folder, ledger)))
    if surface == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", f"{posting} {amount}")
        return _bea(folder, *json_flag, *on, *args, "-p", "Assets:Checking")
    if surface == "balance":
        args = ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={amount}")
        return _bea(folder, *json_flag, *on, *args)
    if surface == "bulk":
        rows = [
            {"date": "2026-01-05", "postings": [{"account": posting, "amount": amount}, {"account": "Assets:Checking"}]}
        ]
        return _bea(folder, *json_flag, *on, "add", "transactions", "--from", "-", stdin=json.dumps(rows))
    if surface == "price":
        args = ("add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={amount}")
        return _bea(folder, *json_flag, *on, *args)
    if surface == "custom":
        # Not a budget, which is stored positive outside Income.
        args = ("add", "custom", "--date", "2026-01-06", "-t", "estimate", "-v", f"amount:{amount}")
        return _bea(folder, *json_flag, *on, *args)
    balance = f"Assets:Checking {amount}"
    args = ("init", "books", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", balance)
    return _bea(folder, "--no-input", *json_flag, *args)


def _written(folder: Path, surface: str, ledger: str = EUR) -> str:
    """What `bea` wrote in `folder`: the new ledger, or what it appended to `ledger`."""
    if surface == "init":
        return (folder / "books" / "main.bean").read_text(encoding="utf-8")
    text = (folder / "main.bean").read_text(encoding="utf-8")
    assert text.startswith(ledger)
    return text[len(ledger) :]


#: Each amount as typed, and the number it is written with.
FORMS = {"EUR 12.50": "12.50", "-EUR 12.50": "-12.50", "EUR -12.50": "-12.50"}
SURFACES = ["posting", "balance", "bulk", "price", "custom", "init"]


@pytest.mark.parametrize("surface", SURFACES)
@pytest.mark.parametrize("form", list(FORMS))
def test_the_cli_names_the_order_and_pasting_the_spelling_writes(tmp_path: Path, surface: str, form: str) -> None:
    number = FORMS[form]
    advice = _advice(form, f"{number} EUR")
    exit_code = 1 if surface == "bulk" else 2

    text = _run(tmp_path / "text", surface, form)
    assert text.returncode == exit_code, text.stderr
    assert advice in text.stderr
    for raw in ("syntax error", "Invalid amount 'EUR'", "Invalid amount '-EUR'", "Invalid operating currency"):
        assert raw not in text.stderr

    answered = _run(tmp_path / "json", surface, form, "--json")
    assert answered.returncode == exit_code, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    assert error["exit_code"] == exit_code
    said = [error["message"], *(error.get("details") or [])]
    assert sum(advice in line for line in said) == 1, said

    if surface == "init":
        assert not (tmp_path / "text" / "books").exists() and not (tmp_path / "json" / "books").exists()
    else:
        assert _written(tmp_path / "text", surface) == _written(tmp_path / "json", surface) == ""

    # Pasted back, the suggestion writes the typed amount. A balance asserts
    # what a transaction the day before brought in.
    (suggested,) = re.findall(r"write '([^']*)'", advice)
    funded = EUR + f'2026-01-05 * "Pay"\n  Assets:Checking  {number} EUR\n  Expenses:Food\n'
    ledger = funded if surface == "balance" else EUR
    pasted = _run(tmp_path / "pasted", surface, suggested, ledger=ledger)
    if surface == "price" and number.startswith("-"):
        # A price cannot be negative; the refusal names the amount the suggestion was read as.
        assert f"Negative prices are not allowed: {number} EUR." in pasted.stderr
        return
    assert pasted.returncode == 0, pasted.stderr
    assert re.search(rf"(?<![\d.-]){re.escape(number)} EUR\b", _written(tmp_path / "pasted", surface, ledger))


@pytest.mark.parametrize("surface", ["posting", "bulk"])
@pytest.mark.parametrize(
    ("typed", "posting", "refused", "suggested", "wrote"),
    [
        ("2 VTI {EUR 100}", "Assets:Broker", "{EUR 100}", "{100 EUR}", r"2 VTI \{100 EUR"),
        ("10 GBP @ EUR 1.15", "Expenses:Food", "@ EUR 1.15", "@ 1.15 EUR", r"10 GBP @ 1\.15 EUR"),
    ],
)
def test_a_cost_or_price_names_the_order_and_pasting_it_writes(
    tmp_path: Path, surface: str, typed: str, posting: str, refused: str, suggested: str, wrote: str
) -> None:
    run = _run(tmp_path / "typed", surface, typed, posting=posting)
    assert run.returncode == (1 if surface == "bulk" else 2), run.stderr
    assert _advice(refused, suggested) in run.stderr
    assert _written(tmp_path / "typed", surface) == ""
    pasted = _run(tmp_path / "pasted", surface, typed.replace(refused, suggested), posting=posting)
    assert pasted.returncode == 0, pasted.stderr
    assert re.search(wrote, _written(tmp_path / "pasted", surface))


@pytest.mark.parametrize(
    ("surface", "typed", "said"),
    [
        # Not a code and a number: today's refusal of the shape.
        *((surface, "twelve EUR", "Invalid amount 'twelve'.") for surface in ("price", "custom", "init")),
        # w1/601's miscased code (`init` reads its currency as `--currency` does)
        # and w1/602's currency sign keep their advice.
        *((surface, "12.50 eur", "'eur' is not one commodity") for surface in ("price", "custom")),
        *((surface, "$12.50", "not a currency sign") for surface in ("price", "custom", "init")),
    ],
)
def test_other_amounts_keep_their_refusal(tmp_path: Path, surface: str, typed: str, said: str) -> None:
    run = _run(tmp_path / "typed", surface, typed)
    assert run.returncode == 2, run.stderr
    assert said in run.stderr
    assert HEAD not in run.stderr
