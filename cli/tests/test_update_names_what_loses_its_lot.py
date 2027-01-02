"""An update that takes a lot from another transaction names that one, and never calls it rewritten (w1/736).

Moving a purchase from Coinbase to Kraken left the transfer to the Ledger wallet with no lot to move. The refusal
called that transfer "the transaction rewritten at main.beancount:17", though the update changes only line 11,
blamed the sale after it, and advised a batch that was refused too. Here each batch a refusal asks for is run as
printed.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory

from bea_engine import managed_load, protocol
from bea_engine.ledger import updating
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Coinbase
2026-01-01 open Assets:Kraken
2026-01-01 open Assets:Ledger
2026-01-01 open Assets:Vault
2026-01-01 open Income:Gains
2026-01-01 open Expenses:Gifts
2026-01-01 open Equity:Opening
2026-01-01 * "Opening"
  Assets:Bank  20000.00 USD
  Equity:Opening
"""
BUY = '2026-01-10 * "Buy BTC"\n  Assets:Coinbase  0.10 BTC {60000.00 USD}\n  Assets:Bank  -6000.00 USD\n'
MORE = '2026-02-10 * "Buy more BTC"\n  Assets:Coinbase  0.05 BTC {70000.00 USD}\n  Assets:Bank  -3500.00 USD\n'
LOT = "{60000.00 USD, 2026-01-10}"
TO_KRAKEN = "Assets:Coinbase=Assets:Kraken"
BATCH = "in the same bea update transactions batch, one row each"
PLACE = r"[\w.]+\.bean:\d+"


def _move(date: str, source: str, target: str, units: str = "0.10", lot: str = LOT) -> str:
    return f'{date} * "Move"\n  Assets:{source}  -{units} BTC {lot}\n  Assets:{target}  {units} BTC {LOT}\n'


def _sell(date: str, account: str, units: str = "0.05", lot: str = "{}") -> str:
    cash = f"{float(units) * 80000:.2f}"
    return (
        f'{date} * "Sell"\n  Assets:{account}  -{units} BTC {lot} @ 80000.00 USD\n'
        f"  Assets:Bank  {cash} USD\n  Income:Gains\n"
    )


MOVED = _move("2026-03-01", "Coinbase", "Ledger")
SOLD = _sell("2026-08-01", "Ledger")


def _write(folder: Path, content: str, **included: str) -> Path:
    for name, text in included.items():
        (folder / f"{name}.bean").write_text(text)
        content += f'include "{name}.bean"\n'
    ledger = folder / "main.bean"
    ledger.write_text(content)
    return ledger


def _at(ledger: Path, header: str) -> str:
    """The place of the first line that starts so, in the ledger or a file beside it."""
    for file in (ledger, *sorted(ledger.parent.glob("[!m]*.bean"))):
        for number, line in enumerate(file.read_text().split("\n"), 1):
            if line.startswith(header):
                return f"{file.name}:{number}"
    raise AssertionError(header)


def _said(ledger: Path, *rows: tuple[str, str], batch: bool = False, apply: bool = False) -> list[str]:
    """What a refusal says, line by line with the ledger's folder left out, or nothing for an update that writes."""
    asked = [{"id": str(ledger.parent / at), "account": account} for at, account in rows]
    try:
        if batch or len(asked) > 1:
            result = updating.answer(ledger, "transactions", {"rows": asked}, apply=apply)
            refused = [row for row in result["rows"] if row["status"] not in ("ok", "unchanged")]
            lines = [line for row in refused for line in (row["reason"], *row["details"])]
        else:
            updating.answer(ledger, "transaction", asked[0], apply=apply)
            lines = []
    except protocol.LedgerError as error:
        lines = [str(error), *error.details]
    return [line.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "") for line in lines]


def _refused(ledger: Path, *rows: tuple[str, str], batch: bool = False) -> list[str]:
    """The refusal of an update of the purchase, which names as rewritten only what its rows change."""
    said = _said(ledger, *rows, batch=batch)
    assert said, "accepted"
    assert set(re.findall(rf"rewritten at ({PLACE})", "\n".join(said))) <= {at for at, _ in rows}
    return said


def _asked(said: list[str]) -> list[tuple[str, str]]:
    """The batch rows a refusal asks for."""
    rows = []
    for line in said:
        if transfer := re.search(
            rf"under the transfer at ({PLACE}).* Retarget that transfer's legs? with '([^']+)' ", line
        ):
            rows.append((transfer[1], transfer[2]))
        elif other := re.search(rf"under the \w+ at ({PLACE}).* from (\S+): with .* Retarget that \w+ to (\S+) ", line):
            rows.append((other[1], f"{other[2]}={other[3]}"))
        elif legs := re.search(rf"Retarget its leg at ({PLACE}) with '([^']+)'", line):
            rows.append((legs[1], legs[2]))
        if single := re.search(rf"The \w+ at ({PLACE}) [^:]* also gives up .* add a row for it with '([^']+)'", line):
            rows.append((single[1], single[2]))
        elif several := re.search(r"add a row each for (.*) with '([^']+)'", line):
            rows += [(at, several[2]) for at in re.findall(PLACE, several[1])]
    return rows


def _held(ledger: Path) -> dict[str, str]:
    """The lots of BTC each account holds, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                held.setdefault(leg.account.removeprefix("Assets:"), Inventory()).add_position(leg)
    lots = {
        name: ", ".join(f"{lot.units.number} at {lot.cost.number:.0f}" for lot in sorted(inventory))
        for name, inventory in held.items()
    }
    return {name: text for name, text in lots.items() if text}


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    """The purchase is the entry rewritten, the transfer the one left with no lot, and the sale fails because of it."""
    ledger = _write(tmp_path, OPENS + BUY + MORE + MOVED + SOLD)
    update = ("update", "transaction", "--id", "main.bean:13", "--account", TO_KRAKEN)
    ran = _bea(tmp_path, "--file", str(ledger), *update)
    assert ran.returncode == 1
    text = " ".join(ran.stderr.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "").split())
    left = (
        'This write takes the lot out from under the transfer at main.bean:19 "Move" dated 2026-03-01, which moves '
        f'"-0.10 BTC {LOT}" from Assets:Coinbase: with the transaction rewritten at main.bean:13 "Buy BTC" dated '
        "2026-01-10, Assets:Coinbase no longer holds that lot on 2026-03-01, so that transfer has no such lot to "
        f"move. Retarget that transfer's leg with '{TO_KRAKEN}' {BATCH}, or leave the rewritten transaction's leg in "
        "Assets:Coinbase."
    )
    after = 'This sale fails only because the transfer at main.bean:19 "Move" dated 2026-03-01 no longer books.'
    assert text.endswith(
        f"main.bean:19: No position matches -0.10 BTC {LOT} in Assets:Coinbase; it holds (0.05 BTC {{70000.00 USD, "
        f"2026-02-10}}) {left} main.bean:23: Too many missing numbers for currency group 'USD' {after}"
    )
    assert _asked([left]) == [("main.bean:19", TO_KRAKEN)]
    ran = _bea(tmp_path, "--file", str(ledger), "--json", *update)
    assert ran.returncode == 1
    details = " ".join(json.loads(ran.stderr or ran.stdout)["error"]["details"])
    details = details.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "")
    assert left in details and after in details
    rows = tmp_path / "rows.csv"
    rows.write_text(f"id,account\nmain.bean:13,{TO_KRAKEN}\nmain.bean:19,{TO_KRAKEN}\n")
    ran = _bea(tmp_path, "--file", str(ledger), "update", "transactions", "--from", str(rows), "--apply")
    assert ran.returncode == 0, ran.stderr
    assert _held(ledger) == {"Coinbase": "0.05 at 70000", "Ledger": "0.05 at 60000"}


@pytest.mark.parametrize("batch", [False, True], ids=["alone", "batch"])
def test_an_assertion_the_transfer_held_up_says_no_more_than_that(tmp_path: Path, batch: bool) -> None:
    ledger = _write(tmp_path, OPENS + BUY + MORE + MOVED + "2026-04-01 balance Assets:Ledger 0.10 BTC\n")
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN), batch=batch)
    assert said[-1] == (
        "The existing assertion at main.bean:22 held at 0.10 BTC before this write; it fails because the transaction "
        'at main.bean:19 "Move" dated 2026-03-01 no longer books.'
    )
    assert _asked(said) == [("main.bean:19", TO_KRAKEN)]


SELECTED = "{70000.00 USD}"
SHAPES = {
    "one transfer, then a sale": (MORE + MOVED + SOLD, 1),
    "two transfers in a row": (MORE + MOVED + _move("2026-04-01", "Ledger", "Vault") + _sell("2026-08-01", "Vault"), 1),
    "the second transfer written {}": (
        MORE + MOVED + _move("2026-04-01", "Ledger", "Vault", lot="{}") + _sell("2026-08-01", "Vault"),
        1,
    ),
    "a transfer split over two wallets": (
        MORE
        + f'2026-03-01 * "Move"\n  Assets:Coinbase  -0.10 BTC {LOT}\n  Assets:Ledger  0.06 BTC {LOT}\n'
        + f"  Assets:Vault  0.04 BTC {LOT}\n"
        + _sell("2026-08-01", "Ledger")
        + _sell("2026-08-02", "Vault", "0.01"),
        1,
    ),
    "a transfer that names the date alone": (MORE + _move("2026-03-01", "Coinbase", "Ledger", lot="{2026-01-10}"), 1),
    "a transfer of the only lot written {}": (_move("2026-03-01", "Coinbase", "Ledger", lot="{}") + SOLD, 1),
    "a transfer of part, the rest sold by name": (
        MORE + _move("2026-03-01", "Coinbase", "Ledger", "0.04") + _sell("2026-04-01", "Coinbase", "0.05", LOT),
        2,
    ),
    "a transfer of part, the rest sold as a new short": (
        # The sale of the other lot leaves Coinbase empty, where Beancount takes the last one as a short.
        MORE
        + _move("2026-03-01", "Coinbase", "Ledger", "0.04")
        + _sell("2026-03-05", "Coinbase", lot=SELECTED)
        + _sell("2026-04-01", "Coinbase", "0.05", LOT),
        2,
    ),
    "two sales as new shorts": (
        MORE
        + _move("2026-03-01", "Coinbase", "Ledger", "0.04")
        + _sell("2026-03-05", "Coinbase", lot=SELECTED)
        + _sell("2026-04-01", "Coinbase", "0.02", LOT)
        + _sell("2026-05-01", "Coinbase", "0.02", LOT),
        3,
    ),
    "a short a later purchase meets": (MOVED + MORE, 1),
    "a transfer of two lots, one moved": (
        MORE
        + f'2026-03-01 * "Move"\n  Assets:Coinbase  -0.10 BTC {LOT}\n  Assets:Ledger  0.10 BTC {LOT}\n'
        + "  Assets:Coinbase  -0.05 BTC {70000.00 USD, 2026-02-10}\n"
        + "  Assets:Ledger  0.05 BTC {70000.00 USD, 2026-02-10}\n",
        1,
    ),
    "a transfer above a purchase of the same day": (
        _move("2026-01-10", "Coinbase", "Ledger", lot="{60000.00 USD}"),
        1,
    ),
    "a gift": ('2026-03-01 * "Gift"\n  Assets:Coinbase  -0.10 BTC {}\n  Expenses:Gifts\n', 1),
}


@pytest.mark.parametrize("batch", [False, True], ids=["alone", "batch"])
@pytest.mark.parametrize("shape", SHAPES)
def test_the_batch_a_refusal_asks_for_works_as_printed(tmp_path: Path, shape: str, batch: bool) -> None:
    rest, rows = SHAPES[shape]
    content = OPENS + rest + BUY if "above a purchase" in shape else OPENS + BUY + rest
    ledger = _write(tmp_path, content)
    before = _held(ledger)
    buy = (_at(ledger, '2026-01-10 * "Buy'), TO_KRAKEN)
    asked = _asked(_refused(ledger, buy, batch=batch))
    assert len(set(asked)) == rows, asked
    assert _said(ledger, buy, *asked) == []
    assert ledger.read_text() == content
    assert _said(ledger, buy, *asked, apply=True) == []
    after = _held(ledger)
    held = {name: before.get(name, "") for name in ("Ledger", "Vault")}
    assert {name: after.get(name, "") for name in held} == held


def test_a_sale_first_in_first_out_that_takes_another_lot_now_is_told_so(tmp_path: Path) -> None:
    """It loads, at another gain: the assertion on the gains is the only error, and the sale is not rewritten."""
    content = (OPENS + BUY + MORE + _sell("2026-02-20", "Coinbase")).replace(
        "open Assets:Coinbase", 'open Assets:Coinbase "FIFO"'
    )
    ledger = _write(tmp_path, content + "2026-03-01 balance Income:Gains -1000.00 USD\n")
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert said[-1] == (
        "The existing assertion at main.bean:23 held at -1000.00 USD before this write; the transaction at "
        'main.bean:19 "Sell" dated 2026-02-20, which now books differently, moves Income:Gains by +500.00 USD before '
        "it. It holds again with that batch."
    )
    assert _asked(said) == [("main.bean:19", TO_KRAKEN)]
    assert _said(ledger, ("main.bean:13", TO_KRAKEN), *_asked(said)) == []


def test_a_transfer_in_another_file_is_edited_by_hand(tmp_path: Path) -> None:
    """A batch writes one file at a time, and neither file alone gives a ledger that loads, so none is asked for."""
    ledger = _write(tmp_path, OPENS + BUY + MORE + SOLD, moves=MOVED)
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert 'under the transfer at moves.bean:1 "Move" dated 2026-03-01' in said[2]
    assert said[2].endswith(
        "A batch writes one file at a time, and this ledger loads only with every file changed, so edit them by hand: "
        "write Assets:Kraken for Assets:Coinbase at main.bean:14 and moves.bean:2, then run bea check. Or leave the "
        "rewritten transaction's leg in Assets:Coinbase."
    )
    assert _asked(said) == []
    assert _said(ledger, ("main.bean:13", TO_KRAKEN), ("moves.bean:1", TO_KRAKEN))
    for name, line in (("main.bean", 14), ("moves.bean", 2)):
        lines = (tmp_path / name).read_text().split("\n")
        lines[line - 1] = lines[line - 1].replace("Assets:Coinbase", "Assets:Kraken")
        (tmp_path / name).write_text("\n".join(lines))
    assert _held(ledger) == {"Coinbase": "0.05 at 70000", "Ledger": "0.05 at 60000"}


OTHER = '2026-02-12 * "Buy"\n  Assets:Kraken  0.10 BTC {65000.00 USD}\n  Assets:Bank  -6500.00 USD\n'


@pytest.mark.parametrize(
    ("rest", "way"),
    [
        # `{}` would name two lots at Kraken.
        (OTHER + _move("2026-03-01", "Coinbase", "Ledger", lot="{}"), "Leave this change out, or change that transfer"),
        # The coins were at Coinbase that day.
        (MORE + "2026-02-20 balance Assets:Coinbase 0.15 BTC\n" + MOVED, "Leave this change out, or change that"),
        (MORE + _move("2026-03-01", "Coinbase", "Kraken"), "The lot would be in Assets:Kraken already, so take that"),
    ],
    ids=["ambiguous there", "asserted before", "there already"],
)
def test_no_batch_is_asked_for_where_none_works(tmp_path: Path, rest: str, way: str) -> None:
    ledger = _write(tmp_path, OPENS + BUY + rest)
    transfer = _at(ledger, "2026-03-01 *")
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert f"under the transfer at {transfer}" in "\n".join(said)
    assert any(way in line for line in said)
    assert _asked(said) == []
    assert _said(ledger, ("main.bean:13", TO_KRAKEN), (transfer, TO_KRAKEN))


def test_no_batch_is_asked_for_where_the_lot_stands_in_the_way_of_another_entry(tmp_path: Path) -> None:
    """A lot given up above the line that buys it opens a short, which Beancount refuses beside the lot moved in."""
    early = (
        '2026-02-20 * "Out"\n  Assets:Kraken  -0.10 BTC {2026-02-20}\n'
        "  Assets:Vault  0.10 BTC {65000.00 USD, 2026-02-20}\n"
        '2026-02-20 * "Buy"\n  Assets:Kraken  0.10 BTC {65000.00 USD}\n  Assets:Bank  -6500.00 USD\n'
    )
    ledger = _write(tmp_path, OPENS + BUY + early + MOVED)
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert "No position matches -0.10 BTC {2026-02-20} in Assets:Kraken" in said[1]
    assert "Leave this change out, or change that transfer to match." in said[2]
    assert _asked(said) == []
    assert _said(ledger, ("main.bean:13", TO_KRAKEN), (_at(ledger, "2026-03-01 *"), TO_KRAKEN))


@pytest.mark.parametrize("target", ["Ledger=Assets:Vault", "Ledger=Assets:Kraken"])
def test_a_transfer_that_a_row_changes_is_asked_for_a_second_row(tmp_path: Path, target: str) -> None:
    """Two rows can change two accounts of one transaction (w1/808), unless both would put it on one."""
    ledger = _write(tmp_path, OPENS + BUY + MORE + MOVED)
    rows = ("main.bean:13", TO_KRAKEN), ("main.bean:19", f"Assets:{target}")
    said = _refused(ledger, *rows)
    assert said[0] == "Row 1: The change would leave the ledger invalid."
    assert len(said) == 3
    if target.endswith("Kraken"):
        assert "Leave this change out, or change that transfer to match." in said[2]
        assert "every posting on Assets:Kraken" in "\n".join(_said(ledger, *rows, ("main.bean:19", TO_KRAKEN)))
    else:
        assert _asked(said) == [("main.bean:19", TO_KRAKEN)]
        assert _said(ledger, *rows, *_asked(said), apply=True) == []
        assert _held(ledger) == {"Coinbase": "0.05 at 70000", "Vault": "0.10 at 60000"}


@pytest.mark.parametrize("target", ["Kraken=Assets:Vault", "Coinbase=Assets:Vault", "Vault=Assets:Coinbase"])
def test_no_second_row_is_asked_for_that_goes_against_the_first(tmp_path: Path, target: str) -> None:
    """One that takes the lot elsewhere, or moves a posting from or to the accounts the second row would."""
    three = MOVED + "  Assets:Vault  1 USD\n  Assets:Kraken  -1 USD\n"
    ledger = _write(tmp_path, OPENS + BUY + MORE + three)
    rows = ("main.bean:13", TO_KRAKEN), ("main.bean:19", f"Assets:{target}")
    said = "\n".join(_refused(ledger, *rows))
    assert "Leave this change out, or change that transfer to match." in said
    assert _asked([said]) == []
    assert "row 3" in "\n".join(_said(ledger, *rows, ("main.bean:19", TO_KRAKEN)))


def test_a_sale_with_two_rows_is_not_asked_for_the_one_it_has(tmp_path: Path) -> None:
    """Its lot goes along with the purchase, and its cash to another account; the split between them has no row."""
    halved = "{30000.00 USD, 2026-01-10}"
    split = f'2026-02-01 * "Split"\n  Assets:Coinbase  -0.10 BTC {LOT}\n  Assets:Coinbase  0.20 BTC {halved}\n'
    ledger = _write(tmp_path, OPENS + BUY + split + _sell("2026-08-01", "Coinbase", lot=halved))
    buy, between, sale = (_at(ledger, f'2026-0{month} * "') for month in ("1-10", "2-01", "8-01"))
    rows = (buy, TO_KRAKEN), (sale, TO_KRAKEN), (sale, "Assets:Bank=Assets:Vault")
    told = _refused(ledger, *rows)[:2]
    assert told == _refused(ledger, *rows[:2])[:2]
    assert "Retarget that split to Assets:Kraken in the same bea update transactions batch" in told[1]
    assert "the sale" not in told[1]
    assert _said(ledger, *rows, (between, TO_KRAKEN), apply=True) == []
    assert _held(ledger) == {"Kraken": "0.15 at 30000"}


def test_two_breakages_of_one_update_are_both_named(tmp_path: Path) -> None:
    """The assertion before the transfer fails for the purchase, the sale after it for the transfer."""
    ledger = _write(tmp_path, OPENS + BUY + MORE + "2026-02-20 balance Assets:Coinbase 0.15 BTC\n" + MOVED + SOLD)
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert 'under the transfer at main.bean:20 "Move" dated 2026-03-01' in said[2]
    assert said[-1] == (
        "The existing assertion at main.bean:19 held at 0.15 BTC before this write; the transaction rewritten at "
        'main.bean:13 "Buy BTC" dated 2026-01-10 moves Assets:Coinbase by -0.10 BTC before it. Leave the change out.'
    )


def test_two_rows_that_each_strand_a_transfer_are_each_told_their_own(tmp_path: Path) -> None:
    """One has no way on in a batch, which does not hide the other's."""
    ether = '2026-01-11 * "Buy ETH"\n  Assets:Coinbase  1 ETH {3000.00 USD}\n  Assets:Bank  -3000.00 USD\n'
    kept = (
        '2026-03-02 * "Move ETH"\n  Assets:Coinbase  -1 ETH {3000.00 USD}\n'
        "  Assets:Kraken  1 ETH {3000.00 USD, 2026-01-11}\n"
    )
    ledger = _write(tmp_path, OPENS + BUY + ether + MOVED + kept)
    rows = [(_at(ledger, '2026-01-10 * "Buy'), TO_KRAKEN), (_at(ledger, '2026-01-11 * "Buy'), TO_KRAKEN)]
    said = _refused(ledger, *rows)
    first, second = said.index("Row 1: " + said[0][7:]), next(i for i, line in enumerate(said) if line[:6] == "Row 2:")
    assert _asked(said[first:second]) == [(_at(ledger, "2026-03-01 *"), TO_KRAKEN)]
    assert "The lot would be in Assets:Kraken already" in said[second + 1]
    assert _said(ledger, rows[0], *_asked(said)) == []


def test_a_transfer_left_without_its_lot_that_explains_no_error_is_said_last(tmp_path: Path) -> None:
    """The assertion fails for the purchase; the transfer after it, taken as a new short, is a second breakage."""
    ledger = _write(tmp_path, OPENS + BUY + "2026-02-20 balance Assets:Coinbase 0.10 BTC\n" + MOVED)
    said = _refused(ledger, ("main.bean:13", TO_KRAKEN))
    assert said[2].startswith("The existing assertion at main.bean:16 held at 0.10 BTC before this write; the ")
    assert said[2].endswith("Leave the change out.")
    assert 'under the transfer at main.bean:17 "Move" dated 2026-03-01' in said[3]
    assert said[3].endswith("Leave this change out, or change that transfer to match.")


def test_an_entry_that_failed_before_the_update_is_not_blamed_on_it(tmp_path: Path) -> None:
    broken = '2026-02-15 * "Broken"\n  Assets:Vault  -0.10 BTC {} @ 1.00 USD\n  Assets:Bank  1.00 USD\n  Income:Gains\n'
    ledger = _write(tmp_path, OPENS + broken + BUY + MORE + MOVED)
    said = _refused(ledger, (_at(ledger, '2026-01-10 * "Buy'), TO_KRAKEN))
    own = next(i for i, line in enumerate(said) if line.startswith("main.bean:14: "))
    assert own == len(said) - 1 or said[own + 1].startswith("main.bean:")


@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_a_refusal_loads_the_ledger_and_the_change_once_each(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, apply: bool
) -> None:
    ledger = _write(tmp_path, OPENS + BUY + MORE + MOVED + SOLD)
    loads: list[Path] = []
    load = managed_load.load_file

    def counted(file: Path, *args: object, **options: object) -> object:
        loads.append(file)
        return load(file, *args, **options)

    monkeypatch.setattr(managed_load, "load_file", counted)
    assert _asked(_said(ledger, ("main.bean:13", TO_KRAKEN), apply=apply)) == [("main.bean:19", TO_KRAKEN)]
    assert len(loads) == 2
