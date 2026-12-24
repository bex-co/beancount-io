"""The advice for a move that leaves its lots' dates out gives each new posting its own lot's date (w1/701).

The refusal (w1/555) handed the moved lots out oldest first, whatever order
the entry listed them in and whatever cost each new posting stated. With the
newer lot first, the 150.00 USD lot bought in February was told January.
Followed with total costs, that wrote at exit 0 with the two dates swapped;
with costs per unit it ended in "Transaction does not balance". A new posting
now gets the lot its cost names, else the next one in the order the lots
leave, and one answer names every posting to rewrite.
"""

from __future__ import annotations

import itertools
import json
import re
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

OPENED = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Old
2025-01-01 open Assets:New
2025-01-01 open Assets:Third
2025-01-01 open Assets:Cash
2025-01-01 open Income:Gains
2025-01-01 open Expenses:Fees
"""
JAN, FEB, MAR = "2025-01-10", "2025-02-10", "2025-03-10"

# For each lot that leaves: its posting, then each new posting with what to write for it.
Block = tuple[str, dict[str, list[str]]]


def _ledger(*lots: tuple[str, str, str], booking: str = "") -> str:
    """A ledger whose Assets:Old holds `lots`, each its units, cost per unit and date."""
    opened = OPENED.replace("open Assets:Old\n", f"open Assets:Old{booking and f' "{booking}"'}\n")
    return opened + "".join(
        f'{day} * "Buy"\n  Assets:Old  {units} VTI {{{cost} USD}}\n  Assets:Cash\n' for units, cost, day in lots
    )


TWO = _ledger(("10", "100.00", JAN), ("10", "150.00", FEB))
SAME_COST = _ledger(("10", "100.00", JAN), ("10", "100.00", FEB))
THREE = _ledger(("10", "100.00", JAN), ("10", "150.00", FEB), ("10", "200.00", MAR))

# Newest lot first, as w1/701 found them. The twin of each lists the oldest first.
CASES: dict[str, tuple[str, list[Block]]] = {
    "totals": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:New 10 VTI {{1500.00 USD}}": [f"Assets:New 10 VTI {{{{1500.00 USD, {FEB}}}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:New 10 VTI {{1000.00 USD}}": [f"Assets:New 10 VTI {{{{1000.00 USD, {JAN}}}}}"]},
            ),
        ],
    ),
    "per-unit": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:New 10 VTI {150.00 USD}": [f"Assets:New 10 VTI {{150.00 USD, {FEB}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:New 10 VTI {100.00 USD}": [f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"]},
            ),
        ],
    ),
    "split": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:Old 20 VTI {75.00 USD}": [f"Assets:Old 20 VTI {{75.00 USD, {FEB}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:Old 20 VTI {50.00 USD}": [f"Assets:Old 20 VTI {{50.00 USD, {JAN}}}"]},
            ),
        ],
    ),
    "lots-by-date": (
        TWO,
        [
            (
                f"Assets:Old -10 VTI {{{FEB}}}",
                {"Assets:New 10 VTI {150.00 USD}": [f"Assets:New 10 VTI {{150.00 USD, {FEB}}}"]},
            ),
            (
                f"Assets:Old -10 VTI {{{JAN}}}",
                {"Assets:New 10 VTI {100.00 USD}": [f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"]},
            ),
        ],
    ),
    "no-cost-stated": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:New 10 VTI {}": [f"Assets:New 10 VTI {{150.00 USD, {FEB}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:New 10 VTI {USD}": [f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"]},
            ),
        ],
    ),
    "one-cost-two-dates": (
        SAME_COST,
        [
            (
                f"Assets:Old -10 VTI {{100.00 USD, {FEB}}}",
                {"Assets:New 10 VTI {100.00 USD}": [f"Assets:New 10 VTI {{100.00 USD, {FEB}}}"]},
            ),
            (
                f"Assets:Old -10 VTI {{100.00 USD, {JAN}}}",
                {"Assets:New 10 VTI {{1000.00 USD}}": [f"Assets:New 10 VTI {{{{1000.00 USD, {JAN}}}}}"]},
            ),
        ],
    ),
    "three-lots": (
        THREE,
        [
            (
                "Assets:Old -10 VTI {200.00 USD}",
                {"Assets:New 10 VTI {{2000.00 USD}}": [f"Assets:New 10 VTI {{{{2000.00 USD, {MAR}}}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:New 10 VTI {100.00 USD}": [f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"]},
            ),
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:New 10 VTI {150.00 USD}": [f"Assets:New 10 VTI {{150.00 USD, {FEB}}}"]},
            ),
        ],
    ),
    "reverse-split": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {"Assets:Old 5 VTI {300.00 USD}": [f"Assets:Old 5 VTI {{300.00 USD, {FEB}}}"]},
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:Old 5 VTI {{1000.00 USD}}": [f"Assets:Old 5 VTI {{{{1000.00 USD, {JAN}}}}}"]},
            ),
        ],
    ),
    "a-lot-shared-by-two-postings": (
        TWO,
        [
            (
                "Assets:Old -10 VTI {150.00 USD}",
                {
                    "Assets:New 4 VTI {150.00 USD}": [f"Assets:New 4 VTI {{150.00 USD, {FEB}}}"],
                    "Assets:Third 6 VTI {{900.00 USD}}": [f"Assets:Third 6 VTI {{{{900.00 USD, {FEB}}}}}"],
                },
            ),
            (
                "Assets:Old -10 VTI {100.00 USD}",
                {"Assets:New 10 VTI {100.00 USD}": [f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"]},
            ),
        ],
    ),
}


def _entry(blocks: list[Block]) -> tuple[list[str], dict[int, list[str]]]:
    """The postings of an entry, and what to write for each new one, by its number."""
    postings: list[str] = []
    legs: dict[int, list[str]] = {}
    for source, news in blocks:
        postings.append(source)
        for new, written in news.items():
            postings.append(new)
            legs[len(postings)] = written
    return postings, legs


def _undated(postings: list[str]) -> list[int]:
    """The numbers of the postings that add units at a cost with no date."""
    return [
        number
        for number, posting in enumerate(postings, 1)
        if "{" in posting and " -" not in posting and not re.search(r"\d{4}-\d\d-\d\d", posting)
    ]


def _advised(message: str, postings: list[str]) -> dict[int, list[str]]:
    """What a refusal's text says to write for each posting; its first sentence is about the first undated one."""
    said = re.findall(
        r"(?:Posting (\d+) leaves its lot's date out too: write|to keep (?:it|their dates|the lots?'s? dates?):) "
        r"('[^']*'(?:, '[^']*')*)\.",
        message,
    )
    first = _undated(postings)[0]
    return {int(number or first): re.findall(r"'([^']*)'", legs) for number, legs in said}


def _rewritten(postings: list[str], legs: dict[int, list[str]]) -> list[str]:
    return [leg for number, posting in enumerate(postings, 1) for leg in legs.get(number, [posting])]


def _add(ledger: Path, postings: list[str], *flags: str) -> Any:
    typed = [part for posting in postings for part in ("-p", posting)]
    argv = [*flags, "--no-input", "--file", str(ledger), "add", "transaction", "Move", "--date", "2025-06-01", *typed]
    return bea(argv, ledger.parent)


def _lots(ledger: Path) -> tuple[dict[tuple[str, str], Decimal], dict[tuple[str, str], Decimal]]:
    """What the last transaction's VTI lots cost, by date and currency: those that left, and those that arrived."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    left: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    arrived: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    for posting in entries[-1].postings:
        if posting.cost is not None:
            side = left if posting.units.number < 0 else arrived
            side[str(posting.cost.date), posting.cost.currency] += abs(posting.units.number) * posting.cost.number
    return dict(left), dict(arrived)


def _assert_kept(ledger: Path) -> None:
    left, arrived = _lots(ledger)
    assert left.keys() == arrived.keys()
    # A cost per unit such as 666.67 / 20 is stored to 28 digits.
    assert all(abs(left[lot] - arrived[lot]) < Decimal("1e-18") for lot in left), (left, arrived)


@pytest.mark.parametrize("oldest_first", [False, True], ids=["newest-first", "oldest-first"])
@pytest.mark.parametrize("name", CASES)
def test_each_new_posting_is_told_its_own_lots_date(tmp_path: Path, name: str, oldest_first: bool) -> None:
    text, blocks = CASES[name]
    postings, legs = _entry(blocks[::-1] if oldest_first else blocks)
    ledger = write_ledger(tmp_path, text)

    refused = _add(ledger, postings)
    assert refused.returncode == 2, refused.stderr
    message = " ".join(refused.stderr.split())
    assert _advised(message, postings) == legs
    assert "unbalanced" not in message  # Every cost is a moved lot's.
    as_json = _add(ledger, postings, "--json")
    assert as_json.returncode == 2, as_json.stderr
    assert _advised(json.loads(as_json.stderr)["error"]["message"], postings) == legs
    assert ledger.read_text() == text

    written = _add(ledger, _rewritten(postings, legs))
    assert written.returncode == 0, written.stderr
    _assert_kept(ledger)
    report = bea(["--file", str(ledger), "report", "capital-gains"], tmp_path)
    assert report.returncode == 0, report.stderr
    assert "No sales" in report.stdout + report.stderr


def _row_posting(posting: str) -> dict[str, Any]:
    """A posting as a bulk row holds it, whose `amount` takes no total cost."""
    account, amount = posting.split(" ", 1)
    if (total := re.fullmatch(r"(\S+) (\S+) \{\{(\S+) (\S+)\}\}", amount)) is None:
        return {"account": account, "amount": amount}
    number, commodity, cost, currency = total.groups()
    units = {"number": number, "currency": commodity}
    return {"account": account, "units": units, "cost": {"number_total": cost, "currency": currency}}


@pytest.mark.parametrize("oldest_first", [False, True], ids=["newest-first", "oldest-first"])
@pytest.mark.parametrize("name", CASES)
def test_a_bulk_row_names_every_posting_and_partial_writes_the_rest(
    tmp_path: Path, name: str, oldest_first: bool
) -> None:
    text, blocks = CASES[name]
    postings, legs = _entry(blocks[::-1] if oldest_first else blocks)
    deposit = [{"account": "Assets:Cash", "amount": "5.00 USD"}, {"account": "Income:Gains", "amount": "-5.00 USD"}]
    rows = [
        {"date": "2025-06-01", "narration": "Move", "postings": [_row_posting(posting) for posting in postings]},
        {"date": "2025-06-02", "narration": "Deposit", "postings": deposit},
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    ledger = write_ledger(tmp_path, text)
    argv = ["--json", "--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source), "--partial"]

    partial = bea(argv, tmp_path)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([1], [0])
    said = [
        re.fullmatch(r"Row 1, postings\.(\d+)\.cost: .* to keep it: '([^']*)'\. To date the lot .*", detail)
        for detail in error["details"]
    ]
    assert [(int(match[1]) + 1, [match[2]]) for match in said if match] == list(legs.items())
    assert len(said) == len(legs)
    added = ledger.read_text()[len(text) :]
    assert '"Deposit"' in added and '"Move"' not in added


def _ask(ledger: Path, postings: list[str]) -> str | None:
    """The refusal of an entry, in process; None when it is written."""
    lines = "".join(f"  {posting}\n" for posting in postings)
    try:
        appending.answer(ledger, f'2025-06-01 * "Move"\n{lines}')
    except protocol.UsageError as refused:
        return str(refused)
    return None


def _follow(ledger: Path, postings: list[str], how: str) -> None:
    """Rewrite the postings as the refusal says until the entry writes: all at once, or only the first or last named."""
    for _ in range(8):
        message = _ask(ledger, postings)
        if message is None:
            return
        legs = _advised(message, postings)
        assert sorted(legs) == _undated(postings), message
        chosen = {"all": legs, "first": dict([min(legs.items())]), "last": dict([max(legs.items())])}[how]
        postings = _rewritten(postings, chosen)
    raise AssertionError(f"still refused: {message}")


SPLITS = {"move": Decimal(1), "2-for-1": Decimal(2), "3-for-2": Decimal("1.5"), "1-for-2": Decimal("0.5")}


def _costs(style: str, units: Decimal, cost: Decimal) -> str:
    """The cost of new units as typed; one per unit that does not end is rounded, as a statement prints it."""
    total = {"per unit": False, "total": True}.get(style)
    if total is None:
        return "{}"
    return f"{{{{{cost:.2f} USD}}}}" if total else f"{{{cost / units:.4f} USD}}"


@pytest.mark.parametrize("style", ["per unit", "total", "none"])
@pytest.mark.parametrize("split", SPLITS)
@pytest.mark.parametrize(
    "costs", [("100.00", "150.00", "200.00"), ("150.00", "100.00", "100.00")], ids=["three-costs", "two-at-one-cost"]
)
def test_following_the_advice_keeps_every_lots_date_and_cost(
    tmp_path: Path, costs: tuple[str, ...], split: str, style: str
) -> None:
    ratio, checked = SPLITS[split], 0
    into = "Assets:New" if split == "move" else "Assets:Old"
    for count in (1, 2, 3):
        held = list(zip(("10", "4", "20"), costs, (JAN, FEB, MAR), strict=True))[:count]
        text = _ledger(*held)
        for order, together in itertools.product(itertools.permutations(held), (True, False)):
            sources = [f"Assets:Old -{units} VTI {{{cost} USD, {day}}}" for units, cost, day in order]
            news = []
            for units, cost, _ in order:
                got = Decimal(units) * ratio
                news.append(f"{into} {got:f} VTI {_costs(style, got, Decimal(units) * Decimal(cost))}")
            pairs = list(itertools.chain.from_iterable(zip(sources, news, strict=True)))
            for how in ("all", "first", "last"):
                ledger = write_ledger(tmp_path, text)
                _follow(ledger, pairs if together else [*sources, *news], how)
                assert ledger.read_text() != text
                _assert_kept(ledger)
                checked += 1
    assert checked == (1 + 2 + 6) * 2 * 3


SOLD_FEB, SOLD_JAN = "Assets:Old -10 VTI {150.00 USD}", "Assets:Old -10 VTI {100.00 USD}"
TO_FEB, TO_JAN = f"Assets:New 10 VTI {{150.00 USD, {FEB}}}", f"Assets:New 10 VTI {{100.00 USD, {JAN}}}"


@pytest.mark.parametrize(
    ("postings", "legs", "note"),
    [
        # Only a cost that is no moved lot's is called wrong, against the lot the others leave to it.
        (
            [SOLD_FEB, "Assets:New 10 VTI {149.99 USD}", SOLD_JAN, "Assets:New 10 VTI {100.00 USD}"],
            {2: [TO_FEB], 4: [TO_JAN]},
            "10 VTI at 149.99 USD come to 1499.90 USD, not the 1500.00 USD the moved units cost, "
            "so the cost per unit as stated would leave the transaction unbalanced.",
        ),
        (
            [SOLD_FEB, "Assets:New 10 VTI {{1499.99 USD}}", SOLD_JAN, "Assets:New 10 VTI {{1000.00 USD}}"],
            {2: [TO_FEB], 4: [f"Assets:New 10 VTI {{{{1000.00 USD, {JAN}}}}}"]},
            "10 VTI come to 1499.99 USD in all, not the 1500.00 USD the moved units cost, "
            "so the cost as stated would leave the transaction unbalanced.",
        ),
        # A posting that already names its lot's date leaves the other lot to the one that does not.
        ([SOLD_FEB, TO_FEB, SOLD_JAN, "Assets:New 10 VTI {}"], {4: [TO_JAN]}, None),
        # Both lots into one posting at their average cost.
        ([SOLD_FEB, SOLD_JAN, "Assets:New 20 VTI {125.00 USD}"], {3: [TO_JAN, TO_FEB]}, None),
        # A 3-for-1 split whose new units arrive in two accounts: neither share of the lot's cost ends.
        (
            [SOLD_JAN, "Assets:Old 20 VTI {}", "Assets:Third 10 VTI {}"],
            {
                2: [f"Assets:Old 20 VTI {{{{666.67 USD, {JAN}}}}}"],
                3: [f"Assets:Third 10 VTI {{{{333.33 USD, {JAN}}}}}"],
            },
            None,
        ),
        # A total that does not divide evenly into a lot's new units, named second (w1/556).
        (
            [SOLD_FEB, "Assets:Old 30 VTI {50.00 USD}", SOLD_JAN, "Assets:Old 30 VTI {33.3333 USD}"],
            {
                2: [f"Assets:Old 30 VTI {{50.00 USD, {FEB}}}"],
                4: [f"Assets:Old 29 VTI {{33.33 USD, {JAN}}}", f"Assets:Old 1 VTI {{33.43 USD, {JAN}}}"],
            },
            "1000.00 USD over 30 VTI does not divide evenly",
        ),
        # A commission in cash beside the move.
        (
            [
                SOLD_FEB,
                "Assets:New 10 VTI {150.00 USD}",
                SOLD_JAN,
                "Assets:New 10 VTI {100.00 USD}",
                "Expenses:Fees 5.00 USD",
                "Assets:Cash -5.00 USD",
            ],
            {2: [TO_FEB], 4: [TO_JAN]},
            None,
        ),
        # Shares given up as a fee, or bought, beside the move are no part of it.
        (
            [SOLD_FEB, "Assets:New 10 VTI {150.00 USD}", "Assets:Old -2 VTI {100.00 USD}", "Expenses:Fees 200.00 USD"],
            {2: [TO_FEB]},
            None,
        ),
    ],
    ids=[
        "cost-of-no-lot",
        "total-of-no-lot",
        "one-already-dated",
        "average-cost",
        "split-into-two-accounts",
        "uneven-total",
        "commission",
        "fee-in-shares",
    ],
)
def test_the_advice_holds_whatever_stands_beside_the_lots(
    tmp_path: Path, postings: list[str], legs: dict[int, list[str]], note: str | None
) -> None:
    ledger = write_ledger(tmp_path, TWO)
    message = _ask(ledger, postings)
    assert message is not None
    assert _advised(message, postings) == legs
    assert note in message if note else "unbalanced" not in message
    assert ledger.read_text() == TWO
    assert _ask(ledger, _rewritten(postings, legs)) is None
    if not any("Expenses" in posting and "200.00" in posting for posting in postings):
        _assert_kept(ledger)


def test_shares_bought_beside_the_move_keep_their_own_date(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, TWO)
    bought = ["Assets:New 5 VTI {200.00 USD}", "Assets:Cash -1000.00 USD"]
    message = _ask(ledger, [SOLD_FEB, "Assets:New 10 VTI {150.00 USD}", *bought])
    assert message is not None
    assert "The moved units were acquired on 2025-02-10: 10 VTI {150.00 USD, 2025-02-10} from Assets:Old." in message
    assert f"to keep it: '{TO_FEB}'. To date the lot 2025-06-01 on purpose" in message
    assert _ask(ledger, [SOLD_FEB, TO_FEB, *bought]) is None
    left, arrived = _lots(ledger)
    assert left == {(FEB, "USD"): 1500}
    assert arrived == {(FEB, "USD"): 1500, ("2025-06-01", "USD"): 1000}


def test_under_none_booking_the_lots_that_leave_are_dated_too(tmp_path: Path) -> None:
    text = _ledger(("10", "100.00", JAN), ("10", "150.00", FEB), booking="NONE")
    ledger = write_ledger(tmp_path, text)
    postings = [SOLD_FEB, "Assets:New 10 VTI {{1500.00 USD}}", SOLD_JAN, "Assets:New 10 VTI {{1000.00 USD}}"]
    message = _ask(ledger, postings)
    assert message is not None
    legs = _advised(message, postings)
    assert legs == {
        2: [f"Assets:New 10 VTI {{{{1500.00 USD, {FEB}}}}}"],
        4: [f"Assets:New 10 VTI {{{{1000.00 USD, {JAN}}}}}"],
    }
    sources = re.findall(r"'([^']*)' opens a VTI short dated 2025-06-01 beside the lot instead: '([^']*)'", message)
    assert sources == [
        (SOLD_FEB, f"Assets:Old -10 VTI {{150.00 USD, {FEB}}}"),
        (SOLD_JAN, f"Assets:Old -10 VTI {{100.00 USD, {JAN}}}"),
    ]
    dated = dict(sources)
    assert _ask(ledger, [dated.get(posting, posting) for posting in _rewritten(postings, legs)]) is None
    _assert_kept(ledger)


def test_one_refusal_says_everything_there_is_to_rewrite(tmp_path: Path) -> None:
    text, blocks = CASES["per-unit"]
    ledger = write_ledger(tmp_path, text)
    refused = _add(ledger, _entry(blocks)[0])
    assert " ".join(refused.stderr.split()) == (
        "Error: --posting 2 'Assets:New 10 VTI {150.00 USD}' adds VTI at a cost with no date while the same "
        "transaction moves VTI out of its lots without a price, so booking would date the new lot 2025-06-01, the "
        "transaction's own day, and a sale would count its holding period from that day. The moved units were "
        "acquired on 2025-01-10 and 2025-02-10: 10 VTI {150.00 USD, 2025-02-10} from Assets:Old, 10 VTI {100.00 "
        "USD, 2025-01-10} from Assets:Old. Write the posting with the lot's date to keep it: 'Assets:New 10 VTI "
        "{150.00 USD, 2025-02-10}'. Posting 4 leaves its lot's date out too: write 'Assets:New 10 VTI {100.00 USD, "
        "2025-01-10}'. To date the lot 2025-06-01 on purpose, write that date in its cost. Nothing was written."
    )
