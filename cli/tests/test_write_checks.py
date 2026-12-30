"""Each refusal `bea` makes before a write is a check of its own, and one list says which wins (w2/m61).

`test_write_refusals_pinned.py` reads what the commands answer. These run the checks themselves, on a write that is
only loaded.
"""

from __future__ import annotations

import inspect
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load
from bea_engine.ledger import checks, error_report
from bea_engine.ledger.write import LedgerSnapshot

BOOKS = """\
2020-01-01 open Assets:Cash
2020-01-01 open Assets:Broker
2020-01-01 open Assets:Other
2020-01-01 open Income:Gains
2024-01-10 * "Lot"
  Assets:Broker  10 VTI {100.00 USD}
  Assets:Cash
"""
BROKEN = f"{BOOKS}2024-05-01 balance Assets:Cash 1.00 USD\n"
# A plugin that leaves a value of a type no entry may hold.
MISTYPED = f'option "insert_pythonpath" "TRUE"\nplugin "untagged"\n{BOOKS}'
UNTAGGED = """\
__plugins__ = ("run",)


def run(entries, options):
    return [entry._replace(tags=None) if getattr(entry, "narration", "") == "Lot" else entry for entry in entries], []
"""

LUNCH = ("Assets:Other 7 USD", "Assets:Cash -7 USD")
UNKNOWN = ("Assets:Nope 1 USD", "Assets:Cash -1 USD")
EARLY = ("Assets:Broker -5 HOOL {20.00 USD} @ 25 USD", "Assets:Cash 125.00 USD", "Income:Gains")


def judged(folder: Path, *postings: str, books: str = BOOKS, bought: str = "", **asked: Any) -> checks.Judged:
    """A transaction to add at the end of `books`, loaded and not judged yet."""
    (folder / "untagged.py").write_text(UNTAGGED)
    file = folder / "main.bean"
    snapshot = None
    if bought:
        (folder / "bought.bean").write_text(bought)
        books += 'include "bought.bean"\n'
    file.write_text(books)
    if bought:
        snapshot = LedgerSnapshot.capture(file)
    candidate = folder / "candidate.bean"
    candidate.write_text(books + '2024-06-01 * "Row"\n' + "".join(f"  {posting}\n" for posting in postings))
    appended = dict.fromkeys(("appended_costs", "appended_prices", "appended_fills", "appended_moves"), True)
    return checks.Judged(candidate, file, snapshot=snapshot, **appended, **asked)


# The same day's purchase stands lower in its file than the sale does in the root, so the sale books first.
BOUGHT = ";\n" * 40 + '2024-06-01 * "Buy"\n  Assets:Broker  5 HOOL {20.00 USD}\n  Assets:Cash\n'
# And a contract sold that day, which is bought back in the root.
SHORTED = ";\n" * 40 + '2024-06-01 * "Sell"\n  Assets:Broker  -1 PUT150 {20.00 USD}\n  Assets:Cash\n'

#: A write that each check refuses, and the class or the words that it is refused with.
REFUSED: dict[Callable[[checks.Judged], None], tuple[tuple[str, ...], dict[str, Any], str]] = {
    checks.refuse_self_costs: (("Assets:Other 5 USD {}", "Income:Gains -5 USD"), {}, "SelfCostRejected"),
    checks.refuse_undated_moves: (
        ("Assets:Broker -10 VTI {100.00 USD, 2024-01-10}", "Assets:Other 10 VTI {100.00 USD}"),
        {},
        "UndatedMoveRejected",
    ),
    checks.refuse_late_lots: (
        ("Assets:Broker 1 VTI {100.00 USD, 2031-01-01}", "Assets:Cash -100.00 USD"),
        {},
        "LateLotRejected",
    ),
    checks.refuse_early_sales: (EARLY, {"bought": BOUGHT}, "EarlySaleRejected"),
    checks.refuse_early_covers: (
        ("Assets:Broker 1 PUT150 {20.00 USD} @ 15.00 USD", "Assets:Cash -15.00 USD", "Income:Gains"),
        {"bought": SHORTED},
        "EarlyCoverRejected",
    ),
    checks.refuse_currency_less_costs: (
        ("Assets:Other 1 ABC {250.00}", "Income:Gains"),
        {},
        "CurrencyLessCostRejected",
    ),
    checks.refuse_uncosted_legs: (
        ("Assets:Broker -5 VTI @ 120 USD", "Assets:Cash 600 USD"),
        {},
        "UncostedLegRejected",
    ),
    checks.refuse_wrong_types_it_had: (LUNCH, {"books": MISTYPED}, "The ledger already has 1 error(s)"),
    checks.refuse_errors_it_had: (LUNCH, {"books": BROKEN}, "The ledger already has 1 error"),
    checks.refuse_invalid_ledger: (UNKNOWN, {}, "The change would leave the ledger invalid"),
    checks.refuse_new_errors: (
        UNKNOWN,
        {"books": BROKEN, "allow_errors": True},
        "The change would introduce 1 new ledger error(s)",
    ),
}


def refuses(check: Callable[[checks.Judged], None], proposal: checks.Judged) -> str:
    """The class and the message of what a check raises, or nothing."""
    try:
        check(proposal)
    except checks.CandidateRejected as refusal:
        return f"{type(refusal).__name__}: {refusal}"
    return ""


def test_every_check_has_its_place_in_the_order() -> None:
    def judges(value: Any) -> bool:
        if not inspect.isfunction(value) or value.__module__ != checks.__name__:
            return False
        shape = inspect.signature(value)
        return [*shape.parameters] == ["proposal"] and shape.return_annotation == "None"

    written = [value for value in vars(checks).values() if judges(value)]
    assert sorted(checks.CHECKS, key=repr) == sorted(written, key=repr)


def test_every_hint_has_its_place_in_the_order() -> None:
    def takes_words(value: Any) -> bool:
        return inspect.isfunction(value) and [*inspect.signature(value).parameters] == ["report", "said"]

    written = [value for value in vars(error_report).values() if takes_words(value)]
    assert sorted(error_report.HINTS, key=repr) == sorted(written, key=repr)


@pytest.mark.parametrize("check", checks.CHECKS, ids=lambda check: check.__name__)
def test_a_check_refuses_on_its_own(check: Callable[[checks.Judged], None], tmp_path: Path) -> None:
    postings, asked, words = REFUSED[check]
    assert words in refuses(check, judged(tmp_path, *postings, **asked))


@pytest.mark.parametrize("check", checks.CHECKS, ids=lambda check: check.__name__)
def test_a_check_lets_a_sound_write_pass(check: Callable[[checks.Judged], None], tmp_path: Path) -> None:
    assert refuses(check, judged(tmp_path, *LUNCH)) == ""


def test_a_check_keeps_nothing_of_a_run(tmp_path: Path) -> None:
    postings = ("Assets:Other 10 NEW {5.00 USD}", "Assets:Cash -50.00 USD")
    proposal = judged(tmp_path, *postings, "Assets:Other -4 NEW {} @ 6 USD", "Assets:Cash 24 USD")
    refused = refuses(checks.refuse_uncosted_legs, proposal)
    assert "UncostedLegRejected" in refused
    assert refuses(checks.refuse_uncosted_legs, proposal) == refused


@pytest.mark.parametrize("allow_errors", [False, True])
def test_the_checks_share_one_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, allow_errors: bool) -> None:
    loads: list[Path] = []
    load = managed_load.load_file

    def counted(path: Path, *args: Any, **rest: Any) -> Any:
        loads.append(path)
        return load(path, *args, **rest)

    monkeypatch.setattr(managed_load, "load_file", counted)
    # `--allow-errors` tells old errors from new ones by a second load, which a sound write has no use for (w2/145).
    proposal = judged(tmp_path, *LUNCH, allow_errors=allow_errors)
    for check in checks.CHECKS:
        check(proposal)
    assert len(loads) == 1
