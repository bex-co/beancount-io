"""`bea import` does not let a pad count the closing day's own transactions twice (w1/725).

The follow-up to w1/339: a statement's closing balance is the balance at the
end of its last day, and Beancount checks an assertion at the start of its
day. `add balance --pad-from` refuses to pad exactly that day's transactions.
An importer's `balance` row beside its `pad` went through the batch validation,
which the pad passes: a card at -520.00 USD was padded by -20.00 and ended at
-540.00, exit 0. A pad waiting in the ledger did the same, also for `add
balance`.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest

from bea_engine import importing
from cli.main import app
from tests.test_import_balance_pad_flips_debt_sign import (
    CARD,
    GROCER,
    IMPORTER,
    OPENS,
    PAD,
    RAW,
    SAME_DAY,
    UNUSED,
    WAITING,
    _balance,
    _booked,
    _import,
    _net_worth,
    _run,
    runner,
)

# The card owes 500.00 USD when 2026-02-01 starts, and 520.00 with SAME_DAY when it ends.
CLOSING = _balance("-520.00 USD")
NEXT_DAY = _balance("-520.00 USD", "2026-02-02")
CAFE = SAME_DAY.replace("GROCER", "CAFE").replace("20.00 USD", "5.00 EUR")
REFUND = '2026-02-01 * "REFUND"\n  Liabilities:Card  20.00 USD\n  Expenses:Food  -20.00 USD\n'
BANK = OPENS + _booked("Assets:Bank", "500.00 USD")
BROKER = OPENS + "2025-01-01 open Assets:Broker\n"
LOT = '2025-06-01 * "Buy"\n  Assets:Broker  10 ACME {100.00 USD}\n  Assets:Bank\n'
SAME_DAY_LOT = LOT.replace("2025-06-01", "2026-02-01").replace("10 ACME", "5 ACME")


def _on_bank(text: str) -> str:
    return text.replace("Liabilities:Card", "Assets:Bank")


def _statuses(result: Any) -> list[str]:
    return [row["status"] for row in json.loads(result.stdout)["data"]["rows"]]


def _why(account: str, held: str, closing: str, asserted: str = "") -> str:
    return (
        f"{account} holds {held} at the start of 2026-02-01 and {closing} at its end: that day's own postings reach "
        f"{asserted or closing}. Balance assertions run at the start of the day, before that day's transactions, so "
    )


@pytest.mark.parametrize(
    ("ledger", "rows", "flags", "refused"),
    [
        (CARD, SAME_DAY + PAD + CLOSING, (), ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 3, 2)),
        (CARD, CLOSING + PAD + SAME_DAY, (), ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 1, 2)),
        (CARD + SAME_DAY, PAD + CLOSING, (), ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 2, 1)),
        (CARD + PAD, SAME_DAY + CLOSING, WAITING,
         ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 2, None)),
        (CARD + SAME_DAY + PAD, CLOSING, WAITING,
         ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 1, None)),
        (BANK, _on_bank(SAME_DAY + PAD) + _balance("480.00 USD", account="Assets:Bank"), (),
         ("Assets:Bank", "500.00 USD", "480.00 USD", "-20.00 USD", 3, 2)),
        (CARD, SAME_DAY.replace("Card", "Card:Travel") + PAD + CLOSING, (),
         ("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-20.00 USD", 3, 2)),
        (CARD, SAME_DAY.replace("  20.00 USD", "") + SAME_DAY.replace("GROCER", "BAKER") + PAD
         + _balance("-540.00 USD"), (), ("Liabilities:Card", "-500.00 USD", "-540.00 USD", "-40.00 USD", 4, 3)),
        (CARD, CAFE + PAD + _balance("-5.00 EUR"), (),
         ("Liabilities:Card", "0 EUR", "-5.00 EUR", "-5.00 EUR", 3, 2)),
        (BROKER + LOT, SAME_DAY_LOT + PAD.replace("Liabilities:Card", "Assets:Broker")
         + _balance("15 ACME", account="Assets:Broker"), (), ("Assets:Broker", "10 ACME", "15 ACME", "5 ACME", 3, 2)),
    ],
    ids=[
        "pad-in-the-batch", "newest-first", "days-row-in-the-ledger", "waiting-pad", "nothing-but-the-balance",
        "asset", "subaccount", "two-rows-that-day", "second-currency", "lots-at-cost",
    ],
)  # fmt: skip
def test_a_closing_balance_on_its_own_day_is_refused(
    tmp_path: Path,
    bea_config_dir: Path,
    ledger: str,
    rows: str,
    flags: tuple[str, ...],
    refused: tuple[str, str, str, str, int, int | None],
) -> None:
    account, held, closing, inserted, number, pad_row = refused

    preview = _import(tmp_path, ledger, rows, *flags, account=account)
    applied = _import(tmp_path, ledger, rows, *flags, "--apply", account=account)

    assert preview.exit_code == 0, preview.output
    data = json.loads(preview.stdout)["data"]
    row = data["rows"][number - 1]
    assert (row["status"], row["include"]) == ("invalid", False)
    where = f"in row {pad_row}" if pad_row else f"at {tmp_path / 'main.bean'}:{ledger.count(chr(10))}"
    left = "leave out that pad" if pad_row else "delete that pad before importing"
    assert row["reason"].startswith(
        f"{_why(account, held, closing)}the pad {where} (2026-01-31 from Equity:Opening) would insert {inserted} to "
        f"reach {closing} and count them twice. Have the importer return {closing} dated 2026-02-02 (the following "
        f"day){'' if pad_row else ','} and {left}: {UNUSED}. If {account} really holds {closing} at the start of "
        "2026-02-01, leave "
    )
    if pad_row is not None:
        pad = data["rows"][pad_row - 1]
        assert (pad["status"], pad["include"]) == ("invalid", False)
        assert pad["reason"] == (
            f"This pad has nothing to fill without the balance in row {number}, which is refused, and Beancount "
            "reports an unused pad as an error."
        )
    invalid = [found for found in data["rows"] if found["status"] == "invalid"]
    assert len(invalid) == (1 if pad_row is None else 2)
    assert data["validation_errors"] == [f"Row {found['row']}: {found['reason']}" for found in invalid]
    assert (data["invalid"], data["ready"]) == (len(invalid), len(data["rows"]) - len(invalid))

    assert applied.exit_code == 1, applied.output
    error = json.loads(applied.stderr)["error"]
    assert error["message"] == "Import would leave the ledger invalid; nothing was written."
    assert error["details"] == data["validation_errors"]
    assert error["result"]["written"] == 0
    assert (tmp_path / "main.bean").read_text() == ledger


def test_a_figure_within_tolerance_of_the_days_end_is_refused(tmp_path: Path, bea_config_dir: Path) -> None:
    result = _import(tmp_path, CARD, SAME_DAY + PAD + _balance("-520.25 ~ 0.50 USD"))

    reason = json.loads(result.stdout)["data"]["rows"][2]["reason"]
    assert reason.startswith(_why("Liabilities:Card", "-500.00 USD", "-520.00 USD", "-520.25 ~ 0.50 USD"))
    assert "Have the importer return -520.25 ~ 0.50 USD dated 2026-02-02" in reason


@pytest.mark.parametrize("waiting", [False, True], ids=["pad-in-the-batch", "waiting-pad"])
def test_each_way_out_that_the_refusal_names_works(tmp_path: Path, bea_config_dir: Path, waiting: bool) -> None:
    ledger, pad, flags = (CARD + PAD, "", WAITING) if waiting else (CARD, PAD, ())
    refused = _import(tmp_path, ledger, SAME_DAY + pad + CLOSING, *flags, "--apply")
    command = re.search(r" and run bea (.* --force)\.$", json.loads(refused.stderr)["error"]["details"][-1])
    assert command is not None

    following = _import(tmp_path, CARD, SAME_DAY + NEXT_DAY, "--apply")
    assert following.exit_code == 0, following.output
    assert _net_worth(tmp_path) == {"USD": "-520.00"}

    # The card owed 520.00 before that day: the rest is imported, then the balance is forced.
    rest = _import(tmp_path, ledger, SAME_DAY, *flags, "--apply")
    assert rest.exit_code == 0, rest.output
    argv = shlex.split(command.group(1))
    forced = runner.invoke(app, argv if argv[0] == "--file" else ["--file", str(tmp_path / "main.bean"), *argv])
    assert forced.exit_code == 0, forced.output
    assert _net_worth(tmp_path) == {"USD": "-540.00"}


@pytest.mark.parametrize(
    ("ledger", "rows", "worth"),
    [
        (CARD, SAME_DAY + PAD + _balance("-530.00 USD"), "-550.00"),
        (CARD, SAME_DAY + PAD + _balance("-510.00 USD"), "-530.00"),
        (CARD, GROCER + PAD + _balance("-540.00 USD"), "-540.00"),
        (CARD, PAD + CLOSING, "-520.00"),
        (CARD, SAME_DAY.replace("02-01", "02-02") + PAD + CLOSING, "-540.00"),
        (CARD + SAME_DAY.replace("Card", "Loan"), PAD + CLOSING, "-540.00"),
        # The subaccount's figure is not one the parent's own row of that day reaches.
        (CARD, SAME_DAY + (PAD + _balance("-20.00 USD")).replace("Card", "Card:Travel"), "-540.00"),
        (CARD, SAME_DAY + REFUND + PAD + CLOSING, "-520.00"),
        (CARD, SAME_DAY + NEXT_DAY, "-520.00"),
        (RAW + CARD, SAME_DAY + PAD + CLOSING, "-520.00"),
        # The ledger's own later balance holds only with the 20.00 its pad inserts: the card did owe 520.00 then.
        (CARD + SAME_DAY + PAD + _balance("-540.00 USD", "2026-02-10"), CLOSING, "-540.00"),
        # What the account's own pad of that day inserts is for the balance after it, and explains nothing here.
        (CARD, PAD + CLOSING + PAD.replace("01-31", "02-01") + _balance("-540.00 USD", "2026-03-01"), "-540.00"),
    ],
    ids=[
        "more-than-the-day", "part-of-the-day", "row-before-the-day", "no-row", "row-after-the-day", "another-account",
        "parents-row", "the-day-nets-to-zero", "following-day-without-a-pad", "raw-mode", "later-balance-agrees",
        "own-pad-that-day",
    ],
)  # fmt: skip
def test_a_gap_the_days_rows_do_not_explain_is_written(
    tmp_path: Path, bea_config_dir: Path, ledger: str, rows: str, worth: str
) -> None:
    result = _import(tmp_path, ledger, rows, "--apply")

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert data["written"] == len(data["rows"])
    assert "count them twice" not in result.output
    # Raw mode leaves the assertion failing, as its own warning says.
    overview = runner.invoke(
        app, ["--json", "--file", str(tmp_path / "main.bean"), "report", "overview", "--allow-errors"]
    )
    assert json.loads(overview.stdout)["data"]["totals"]["net_worth"] == {"USD": worth}


@pytest.mark.parametrize(
    ("rows", "statuses"),
    [
        (SAME_DAY + PAD + CLOSING + _balance("-7.00 EUR"), ["new", "new", "invalid", "new"]),
        (SAME_DAY + PAD + _balance("-7.00 EUR") + CLOSING, ["new", "new", "new", "invalid"]),
        (SAME_DAY + PAD + CLOSING + _balance("0.00 EUR"), ["new", "invalid", "invalid", "new"]),
        (SAME_DAY + CAFE + PAD + CLOSING + _balance("-5.00 EUR"), ["new", "new", "invalid", "invalid", "invalid"]),
    ],
    ids=["other-gap-is-real", "other-gap-first", "other-is-right", "both"],
)
def test_two_currencies_under_one_pad_are_judged_apart(
    tmp_path: Path, bea_config_dir: Path, rows: str, statuses: list[str]
) -> None:
    result = _import(tmp_path, CARD, rows)

    assert _statuses(result) == statuses
    usd = next(row for row in json.loads(result.stdout)["data"]["rows"] if "-520.00 USD" in row["entry"])
    assert usd["reason"].startswith(_why("Liabilities:Card", "-500.00 USD", "-520.00 USD"))
    kept = statuses[rows.split("2026-").index(PAD.removeprefix("2026-")) - 1] == "new"
    assert ("and leave out that pad" in usd["reason"]) is not kept
    if kept:
        fixed = _import(tmp_path, CARD, rows.replace(CLOSING, NEXT_DAY), "--apply")
        assert fixed.exit_code == 0, fixed.output
        assert _run(tmp_path, "check").exit_code == 0


def test_a_used_pad_in_the_ledger_is_told_the_day(tmp_path: Path, bea_config_dir: Path) -> None:
    """It filled EUR and would fill USD as well. The day is what is wrong, so nothing offers to pad it."""
    ledger = CARD + "2026-01-10 pad Liabilities:Card Equity:Opening\n" + _balance("-5.00 EUR", "2026-01-12")

    result = _import(tmp_path, ledger, SAME_DAY + CLOSING, "--apply")

    assert result.exit_code == 1, result.output
    (reason,) = json.loads(result.stderr)["error"]["details"]
    assert reason.startswith("Row 2: " + _why("Liabilities:Card", "-500.00 USD", "-520.00 USD"))
    assert "Have the importer return -520.00 USD dated 2026-02-02 (the following day). If " in reason
    assert "--pad-from" not in reason
    fixed = _import(tmp_path, ledger, SAME_DAY + NEXT_DAY, "--apply")
    assert fixed.exit_code == 0, fixed.output


@pytest.mark.parametrize(
    ("rows", "duplicates", "statuses", "code"),
    [
        # In the ledger already: counted once, whether the row is held back, skipped or left out as recorded.
        (SAME_DAY + PAD + CLOSING, "review", ["possible_duplicate", "invalid", "invalid"], 4),
        (SAME_DAY + PAD + CLOSING, "skip", ["possible_duplicate", "invalid", "invalid"], 1),
        (SAME_DAY + PAD + _balance("-540.00 USD"), "review", ["possible_duplicate", "new", "new"], 4),
        (SAME_DAY + PAD + _balance("-540.00 USD"), "skip", ["possible_duplicate", "new", "new"], 0),
        # Written a second time, both count.
        (SAME_DAY + PAD + _balance("-540.00 USD"), "include", ["possible_duplicate", "invalid", "invalid"], 1),
    ],
    ids=["held-back", "skipped", "held-back-real-gap", "skipped-real-gap", "written-again"],
)
def test_a_row_the_ledger_holds_counts_once(
    tmp_path: Path, bea_config_dir: Path, rows: str, duplicates: str, statuses: list[str], code: int
) -> None:
    ledger = CARD + SAME_DAY

    preview = _import(tmp_path, ledger, rows, "--duplicates", duplicates)
    applied = _import(tmp_path, ledger, rows, "--duplicates", duplicates, "--apply")

    assert _statuses(preview) == statuses
    assert applied.exit_code == code, applied.output
    assert ((tmp_path / "main.bean").read_text() == ledger) is (code != 0)


def test_a_blocked_row_does_not_count(tmp_path: Path, bea_config_dir: Path) -> None:
    """Its account is not open, so nothing is written for it: the gap is real until it is."""
    blocked = SAME_DAY.replace("Expenses:Food", "Expenses:New")

    result = _import(tmp_path, CARD, blocked + PAD + CLOSING)
    assert _statuses(result) == ["blocked", "new", "new"]

    opened = _import(tmp_path, CARD + "2025-01-01 open Expenses:New\n", blocked + PAD + CLOSING)
    assert _statuses(opened) == ["new", "invalid", "invalid"]


def test_what_the_accounts_own_pad_of_that_day_inserts_hides_nothing(tmp_path: Path, bea_config_dir: Path) -> None:
    """That pad fills the balance after this one, so the day's rows still reach -520.00 without it."""
    march = PAD.replace("01-31", "02-01") + _balance("-600.00 USD", "2026-03-01")

    result = _import(tmp_path, CARD, SAME_DAY + PAD + CLOSING + march)

    assert _statuses(result) == ["new", "invalid", "invalid", "new", "new"]
    fixed = _import(tmp_path, CARD, SAME_DAY + NEXT_DAY + march.replace("02-01 pad", "02-02 pad"), "--apply")
    assert fixed.exit_code == 0, fixed.output
    assert _net_worth(tmp_path) == {"USD": "-600.00"}


def test_each_later_statement_is_judged_by_the_balance_the_books_keep(tmp_path: Path, bea_config_dir: Path) -> None:
    """The first is refused, so what its pad inserted is no part of the next: only the second is a real gap."""
    february = "2026-02-10 pad Liabilities:Card Equity:Opening\n" + _balance("-600.00 USD", "2026-02-15")
    march = (
        SAME_DAY.replace("2026-02-01", "2026-03-01")
        + "2026-02-20 pad Liabilities:Card Equity:Opening\n"
        + _balance("-620.00 USD", "2026-03-01")
    )

    result = _import(tmp_path, CARD, SAME_DAY + PAD + CLOSING + february + march)

    assert _statuses(result) == ["new", "invalid", "invalid", "new", "new", "new", "invalid", "invalid"]
    reason = json.loads(result.stdout)["data"]["rows"][7]["reason"]
    assert reason.startswith("Liabilities:Card holds -600.00 USD at the start of 2026-03-01 and -620.00 USD at its end")
    assert "the pad in row 7 (2026-02-20 from Equity:Opening) would insert -20.00 USD" in reason
    rows = SAME_DAY + NEXT_DAY + february + march.split("2026-02-20")[0] + _balance("-620.00 USD", "2026-03-02")
    fixed = _import(tmp_path, CARD, rows, "--apply")
    assert fixed.exit_code == 0, fixed.output
    assert _net_worth(tmp_path) == {"USD": "-620.00"}


def test_the_table_and_its_errors_name_the_rows(tmp_path: Path, bea_config_dir: Path) -> None:
    result = _import(tmp_path, CARD, SAME_DAY + PAD + CLOSING, json_output=False)

    assert result.exit_code == 0, result.output
    said = " ".join(result.output.split())
    assert "Row 2: This pad has nothing to fill without the balance in row 3" in said
    assert "Row 3: Liabilities:Card holds -500.00 USD at the start of 2026-02-01 and -520.00 USD at its end" in said
    assert "The import would leave the ledger invalid; fix the errors above before --apply." in said


@pytest.mark.parametrize(
    ("rows", "loads"),
    [
        (SAME_DAY + PAD + CLOSING, 1),
        (GROCER + PAD + CLOSING, 0),
        (GROCER + PAD + _balance("-530.00 USD"), 0),
        (SAME_DAY + CLOSING.replace("Card", "Loan") + PAD.replace("Card", "Loan"), 0),
        (CAFE + PAD + CLOSING, 0),
        (SAME_DAY + NEXT_DAY, 0),
    ],
    ids=["moved-that-day", "met-already", "moved-before", "another-account-moved", "another-currency-moved", "no-pad"],
)
def test_the_ledger_is_loaded_again_only_for_a_day_that_moves_the_account(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, rows: str, loads: int
) -> None:
    """On a ledger of 20,000 transactions that load takes seconds."""
    (tmp_path / "main.bean").write_text(CARD)
    (tmp_path / "s.bank").write_text(f"; Liabilities:Card\n{rows}")
    (tmp_path / "rows.py").write_text(IMPORTER)
    made: list[int] = []
    load = importing._entries_after
    monkeypatch.setattr(importing, "_entries_after", lambda *args, **named: made.append(1) or load(*args, **named))

    importing.answer(tmp_path / "main.bean", tmp_path / "s.bank", config=tmp_path / "rows.py")

    assert len(made) == loads


@pytest.mark.parametrize("force", [False, True], ids=["refused", "forced"])
def test_add_balance_does_not_let_a_waiting_pad_count_the_day_twice(
    tmp_path: Path, bea_config_dir: Path, force: bool
) -> None:
    """`--pad-from` refused it (w1/339). A pad the books already hold filled a plain assertion with no word."""
    ledger = CARD + SAME_DAY + PAD
    (tmp_path / "main.bean").write_text(ledger)
    command = ["add", "balance", "--account", "Liabilities:Card", "--amount", "-520.00 USD", "--date", "2026-02-01"]

    result = runner.invoke(
        app,
        ["--json", "--no-input", "--file", str(tmp_path / "main.bean"), *command]
        + ["--allow-errors", *(["--force"] if force else [])],
    )

    if force:
        assert result.exit_code == 0, result.output
        assert _net_worth(tmp_path) == {"USD": "-540.00"}
        return
    assert result.exit_code == 2, result.output
    error = json.loads(result.stderr)["error"]
    pad_at = f"{tmp_path / 'main.bean'}:{ledger.count(chr(10))}"
    assert error["message"] == (
        f"{_why('Liabilities:Card', '-500.00 USD', '-520.00 USD')}the pad at {pad_at} (2026-01-31 from Equity:Opening) "
        "would insert -20.00 USD and count them twice. For a statement's closing balance, use the following day's "
        "date: --date 2026-02-02 needs no pad. Pass --force to assert it on this date anyway. Nothing was written."
    )
    grocer, first = error["details"]
    assert grocer.endswith("GROCER: -20.00 USD")
    assert first == f"Before asserting it on 2026-02-02, delete the pad at {pad_at}: {UNUSED}."
    assert (tmp_path / "main.bean").read_text() == ledger

    (tmp_path / "main.bean").write_text(CARD + SAME_DAY)
    following = _run(tmp_path, *command[:-1], "2026-02-02")
    assert following.exit_code == 0, following.output
    assert _net_worth(tmp_path) == {"USD": "-520.00"}


@pytest.mark.parametrize(
    ("ledger", "amount", "code"),
    [
        # The day's purchase reaches -520.00, whatever the pad of that day adds for the balance in March.
        (CARD + SAME_DAY + PAD.replace("01-31", "02-01") + _balance("-600.00 USD", "2026-03-01"), "-520.00 USD", 2),
        # Nothing was bought that day: the -20.00 there is what that pad inserts, so the gap is real.
        (CARD + PAD.replace("01-31", "02-01") + _balance("-520.00 USD", "2026-03-01")
         + _balance("-5.00 EUR", "2026-03-01"), "-520.00 USD", 0),
    ],
    ids=["double-count", "real-gap"],
)  # fmt: skip
def test_add_balance_does_not_read_a_pad_of_that_day_as_its_posting(
    tmp_path: Path, bea_config_dir: Path, ledger: str, amount: str, code: int
) -> None:
    (tmp_path / "main.bean").write_text(ledger)
    command = ["add", "balance", "--account", "Liabilities:Card", "--amount", amount, "--date", "2026-02-01"]

    result = _run(tmp_path, *command, "--pad-from", "Equity:Opening", "--pad-date", "2026-01-31", "--allow-errors")

    assert result.exit_code == code, result.output
    assert ("count them twice" in " ".join(result.output.split())) is (code == 2)
