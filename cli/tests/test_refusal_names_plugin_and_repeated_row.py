"""A refused write names the plugin that refuses it, and the row another one repeats (w1/716).

Under `noduplicates`, two equal coffees in one import were refused with "first
entered at main.bean:5" on a ledger of 3 lines, and nothing said that a plugin
was the reason. One more plugin error in six named its plugin only where the
error sat on a line already in the file (w5/666).
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing, managed_load, protocol
from bea_engine.ledger import adding, appending, updating
from cli.main import app
from tests.conftest import write_ofx
from tests.report_helpers import bea, run_env

NODUP = 'plugin "beancount.plugins.noduplicates"\n'
ANY = "2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Uncategorized\n"
OPENS = ANY.replace("Bank", "Bank USD")
COFFEE = '2026-02-01 ! "COFFEE BAR"\n  Assets:Bank  -3.50 USD\n  Expenses:Uncategorized  3.50 USD\n'
SAID = (
    'Duplicate transaction on 2026-02-01 "COFFEE BAR" (Assets:Bank -3.50 USD; Expenses:Uncategorized 3.50 USD); '
    "{first}. Delete or change one of them."
)
REFUSES = " The ledger's plugin beancount.plugins.noduplicates refuses a second identical transaction; to keep both, "
#: What a row is told when the first copy is another row, and when it is in the ledger.
OF_IMPORT = SAID + REFUSES + "give one of them another description."
OF_BATCH = SAID + REFUSES + "give one of them another narration."
NEW_IN_IMPORT = SAID + REFUSES + "give the new one another description."
NEW_IN_BATCH = SAID + REFUSES + "give the new one another narration."
APPEND = "Proposed append (not written): "
MAPPING = "date=Date,amount=Amount,narration=Description"


@pytest.fixture(autouse=True)
def _own_plugins() -> Iterator[None]:
    """Each test's own plugin modules, loaded from its own folder."""
    before = set(sys.modules)
    yield
    for name in set(sys.modules) - before:
        if name in ("rules", "copies_repeats"):
            del sys.modules[name]


def _books(tmp_path: Path, text: str, **others: str) -> Path:
    for name, content in others.items():
        (tmp_path / f"{name}.bean").write_text(content)
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _import(ledger: Path, *descriptions: str, **options: Any) -> dict[str, Any]:
    """Import one 3.50 USD charge of 2026-02-01 per description."""
    source = ledger.parent / "bank.csv"
    source.write_text("Date,Description,Amount\n" + "".join(f"2026-02-01,{text},-3.50\n" for text in descriptions))
    options = {"duplicates": "include", "apply": True} | options
    return importing.answer(ledger, source, csv_mapping=MAPPING, csv_account="Assets:Bank", **options)


def _row(narration: str = "COFFEE BAR", number: str = "3.50", flag: str = "!") -> dict[str, Any]:
    postings = [
        {"account": "Assets:Bank", "amount": f"-{number} USD"},
        {"account": "Expenses:Uncategorized", "amount": f"{number} USD"},
    ]
    return {"date": "2026-02-01", "flag": flag, "narration": narration, "postings": postings}


def _refused(call: Any, *args: Any, **options: Any) -> list[str]:
    """The detail lines of a write that must be refused, with nothing written."""
    ledger = args[0]
    before = {path: path.read_bytes() for path in ledger.parent.glob("*.bean")}
    with pytest.raises(protocol.LedgerError) as raised:
        call(*args, **options)
    assert {path: path.read_bytes() for path in ledger.parent.glob("*.bean")} == before
    return [line.replace(f"{ledger.parent}/", "") for line in raised.value.details]


def _no_line_past_the_end(ledger: Path, lines: list[str]) -> None:
    for name, line in re.findall(r"(\w+\.bean):(\d+)", " ".join(lines)):
        assert int(line) <= len((ledger.parent / name).read_text().splitlines()), lines


@pytest.mark.parametrize("into", [None, "sub"])
def test_an_import_names_the_row_each_equal_row_repeats_until_none_does(tmp_path: Path, into: str | None) -> None:
    ledger = _books(tmp_path, NODUP + 'include "sub.bean"\n' + OPENS, sub="")
    options = {"into": Path("sub.bean")} if into else {}
    same = OF_IMPORT.format(first="the same as row 1 of this import")

    assert _refused(_import, ledger, *["COFFEE BAR"] * 3, **options) == [f"Row 2: {same}", f"Row 3: {same}"]
    # Following the advice for one row leaves the other, which is told the same.
    assert _refused(_import, ledger, "COFFEE BAR", "COFFEE BAR 2", "COFFEE BAR", **options) == [f"Row 3: {same}"]
    assert _import(ledger, "COFFEE BAR", "COFFEE BAR 2", "COFFEE BAR 3", **options)["written"] == 3
    assert managed_load.load_file(ledger)[1] == []


def test_skipping_the_repeat_still_imports_the_first(tmp_path: Path) -> None:
    ledger = _books(tmp_path, NODUP + OPENS)

    assert _import(ledger, "COFFEE BAR", "COFFEE BAR", duplicates="skip")["written"] == 1


@pytest.mark.parametrize("place", ["the root", "an included file", "after an --into file"])
def test_a_copy_already_in_the_ledger_keeps_its_line(tmp_path: Path, place: str) -> None:
    """Whichever file sorts first: an included copy far down its file was called the second one."""
    far = "; a line\n" * 40
    options: dict[str, Any] = {}
    if place == "the root":
        ledger, first = _books(tmp_path, NODUP + OPENS + COFFEE), "main.bean:4"
    elif place == "an included file":
        ledger, first = _books(tmp_path, NODUP + 'include "sub.bean"\n' + OPENS, sub=far + COFFEE), "sub.bean:41"
    else:
        ledger, first = _books(tmp_path, NODUP + 'include "sub.bean"\n' + OPENS + far + COFFEE, sub=""), "main.bean:45"
        options["into"] = Path("sub.bean")
    entered = f"first entered at {first}"
    new = NEW_IN_IMPORT.format(first=entered)

    assert _refused(_import, ledger, "COFFEE BAR", "COFFEE BAR", **options) == [f"Row 1: {new}", f"Row 2: {new}"]
    batch = {"rows": [_row("LUNCH"), _row(), _row()]}
    named = f"{APPEND}{NEW_IN_BATCH.format(first=entered)}"
    said = [f"Row 2: {named}", f"Row 3: {named}"]
    assert _refused(adding.answer, ledger, "transactions", batch, **options) == said
    with pytest.raises(protocol.LedgerError, match="Added 1 of 3 transactions; 2 rows were rejected") as partly:
        adding.answer(ledger, "transactions", batch | {"partial": True}, **options)
    assert [line.replace(f"{tmp_path}/", "") for line in partly.value.details] == said
    assert _import(ledger, "COFFEE BAR 2", **options)["written"] == 1


def test_a_bulk_add_names_the_row_by_its_place_in_the_input(tmp_path: Path) -> None:
    ledger = _books(tmp_path, NODUP + OPENS)
    batch = {"rows": [_row("LUNCH"), _row(), _row(), _row()]}
    said = f"{APPEND}{OF_BATCH.format(first='the same as row 2 of this batch')}"

    assert _refused(adding.answer, ledger, "transactions", batch) == [f"Row 3: {said}", f"Row 4: {said}"]
    with pytest.raises(protocol.LedgerError) as partly:
        adding.answer(ledger, "transactions", batch | {"partial": True})
    assert partly.value.details == [f"Row 3: {said}", f"Row 4: {said}"]
    assert partly.value.result == {"written": 2, "written_rows": [0, 1], "rejected_rows": [2, 3]}
    assert ledger.read_text().count("COFFEE BAR") == 1


def test_a_batch_refused_for_an_old_line_too_still_names_the_row(tmp_path: Path) -> None:
    """The broken assertion belongs to no row, so it keeps its own line after the row's (w1/767)."""
    ledger = _books(tmp_path, NODUP + OPENS + "2026-03-01 balance Assets:Bank 0 USD\n")

    lines = _refused(_import, ledger, "COFFEE BAR", "COFFEE BAR")

    assert lines[0] == f"Row 2: {OF_IMPORT.format(first='the same as row 1 of this import')}"
    assert lines[1].startswith("main.bean:4: Balance failed")
    _no_line_past_the_end(ledger, lines)


@pytest.mark.parametrize("allow_errors", [False, True])
def test_a_repeat_the_ledger_already_had_stays_the_ledgers(tmp_path: Path, allow_errors: bool) -> None:
    """The new copy sorts between the two old ones, which are then neither new nor the write's."""
    includes = 'include "a.bean"\ninclude "b.bean"\n'
    ledger = _books(tmp_path, NODUP + includes + OPENS, a=COFFEE, b="; a line\n" * 40 + COFFEE)
    old = f"b.bean:41: {SAID.format(first='first entered at a.bean:1')}"
    batch = {"rows": [_row()]}

    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", batch, allow_errors=allow_errors)

    details = [line.replace(f"{tmp_path}/", "") for line in raised.value.details]
    standing = [line.replace(f"{tmp_path}/", "") for line in raised.value.ledger_errors]
    new = f"{APPEND}{NEW_IN_BATCH.format(first='first entered at a.bean:1')}"
    if allow_errors:
        assert str(raised.value) == "The change would introduce 1 new ledger error(s); nothing was written."
        assert (details, standing) == ([f"Row 1: {new}"], [old])
        note = {"date": "2026-02-02", "account": "Assets:Bank", "comment": "seen"}
        warnings = adding.answer(ledger, "note", note, allow_errors=True)["warnings"]
        assert [line.replace(f"{tmp_path}/", "") for line in warnings] == [old]
    else:
        assert details == [f"Row 1: {new}", old]


@pytest.mark.parametrize(
    ("kind", "line"),
    [("note", '2026-02-01 note Assets:Bank "x"\n'), ("balance", "2026-02-01 balance Assets:Bank 0 USD\n")],
)
def test_other_equal_directives_are_told_of_the_plugin(tmp_path: Path, kind: str, line: str) -> None:
    ledger = _books(tmp_path, NODUP + OPENS)
    refuses = f"The ledger's plugin beancount.plugins.noduplicates refuses a second identical {kind}."
    said = f"{APPEND}Duplicate {kind} on 2026-02-01; {{first}}. Delete or change one of them. {refuses}"

    both = _refused(appending.answer, ledger, line * 2)
    ledger.write_text(ledger.read_text() + line)
    again = _refused(appending.answer, ledger, line)

    assert both == [said.format(first=f"the same as another {kind} in this write")]
    assert again == [said.format(first="first entered at main.bean:4")]


def test_equal_opens_and_prices_in_one_write(tmp_path: Path) -> None:
    """Beancount's own complaint about the second open is no plugin's, and two equal prices are allowed."""
    ledger = _books(tmp_path, NODUP + OPENS)

    lines = _refused(appending.answer, ledger, "2026-01-01 open Assets:New\n" * 2)

    assert lines == [
        f"{APPEND}Duplicate open on 2026-01-01; the same as another open in this write. Delete or change one of them. "
        "The ledger's plugin beancount.plugins.noduplicates refuses a second identical open.",
        f"{APPEND}Duplicate open directive for Assets:New",
    ]
    assert appending.answer(ledger, "2026-02-01 price EUR 1 USD\n" * 2)["written"] == 2


def test_asks_write_names_no_row_it_does_not_have(tmp_path: Path) -> None:
    ledger = _books(tmp_path, NODUP + OPENS)

    lines = _refused(appending.answer, ledger, f"{COFFEE}\n{COFFEE}", dry_run=True)

    assert lines == [f"{APPEND}{OF_BATCH.format(first='the same as another transaction in this write')}"]


MIXED = "2026-01-01 open Assets:Mixed\n2026-01-01 open Assets:Cash\n2026-01-01 open Income:Gains\n"
BOUGHT = '2026-01-02 * "buy"\n  Assets:Mixed  10 HOOL {5 USD}\n  Assets:Cash  -50 USD\n'
#: For each plugin: its config, the ledger, what is added, and what the plugin says of it.
REFUSALS = {
    "onecommodity": (
        "",
        MIXED + '2026-01-02 * "a"\n  Assets:Mixed  1 AAA\n  Income:Gains  -1 AAA\n',
        '2026-02-01 * "b"\n  Assets:Mixed  1 BBB\n  Assets:Cash  -1 BBB\n',
        "More than one currency in account 'Assets:Mixed'",
    ),
    "sellgains": (
        "",
        MIXED + BOUGHT,
        '2026-02-01 * "s"\n  Assets:Mixed  -10 HOOL {5 USD} @ 6 USD\n  Assets:Cash  61 USD\n  Income:Gains  -11 USD\n',
        "Invalid price vs. proceeds/gains",
    ),
    "commodity_attr": (
        " \"{'name': None}\"",
        MIXED,
        "2026-01-01 commodity AAA\n",
        "Missing attribute 'name' for Commodity directive AAA",
    ),
    "check_average_cost": (
        "",
        MIXED.replace("Assets:Mixed", 'Assets:Mixed "NONE"') + BOUGHT,
        '2026-02-01 * "s"\n  Assets:Mixed  -5 HOOL {3 USD}\n  Assets:Cash  15 USD\n',
        "Cost basis on reducing posting is too far from the average cost",
    ),
    "coherent_cost": (
        "",
        MIXED + BOUGHT,
        '2026-02-01 * "b"\n  Assets:Cash  1 HOOL\n  Income:Gains  -1 HOOL\n',
        "Currency 'HOOL' is used both with and without cost",
    ),
}


@pytest.mark.parametrize("plugin", REFUSALS)
def test_a_plugins_refusal_of_a_new_entry_names_the_plugin(tmp_path: Path, plugin: str) -> None:
    config, body, text, said = REFUSALS[plugin]
    ledger = _books(tmp_path, f'plugin "beancount.plugins.{plugin}"{config}\n{body}')
    named = f"The ledger's plugin beancount.plugins.{plugin} reports this error."

    for allow_errors in (False, True):
        lines = _refused(appending.answer, ledger, text, allow_errors=allow_errors)
        assert len(lines) == 2 and lines[0].startswith(APPEND + said) and lines[1] == named, lines


def test_a_batch_names_the_plugin_of_each_row(tmp_path: Path) -> None:
    ledger = _books(tmp_path, 'plugin "beancount.plugins.onecommodity"\n' + ANY + COFFEE)
    euro = _row("EURO")
    for posting in euro["postings"]:
        posting["amount"] = posting["amount"].replace("USD", "EUR")

    lines = _refused(adding.answer, ledger, "transactions", {"rows": [_row("LUNCH"), euro]})

    named = "; The ledger's plugin beancount.plugins.onecommodity reports this error."
    assert len(lines) == 1 and lines[0].startswith(f"Row 2: {APPEND}More than one currency"), lines
    assert lines[0].endswith(named)


def test_the_plugins_pedantic_runs_are_named_themselves(tmp_path: Path) -> None:
    ledger = _books(tmp_path, 'plugin "beancount.plugins.pedantic"\n2026-01-01 commodity USD\n' + ANY + COFFEE)
    euro = '2026-02-02 * "E"\n  Assets:Bank  1 EUR\n  Expenses:Uncategorized  -1 EUR\n'

    [repeated] = _refused(appending.answer, ledger, COFFEE)
    lines = _refused(appending.answer, ledger, "2026-01-01 commodity EUR\n" + euro)

    assert repeated == f"{APPEND}{NEW_IN_BATCH.format(first='first entered at main.bean:5')}"
    assert "The ledger's plugin beancount.plugins.onecommodity reports this error." in lines
    assert "pedantic" not in " ".join(lines)


#: Refuses a transaction with no `receipt`; `noline` reports it against no line, as a plugin of one's own may.
RULES = """\
from collections import namedtuple
from beancount.core import data

__plugins__ = ["rules"]
RuleError = namedtuple("RuleError", "source message entry")


def rules(entries, options, config=None):
    late = [e for e in entries if isinstance(e, data.Transaction) and "receipt" not in e.meta]
    if config == "noline":
        return entries, [RuleError(data.new_metadata("<budget>", 0), "needs a receipt", None) for e in late]
    return entries, [RuleError(e.meta, "needs a receipt", e) for e in late]
"""
PLAIN = "\n\nfrom beancount.loader import LoadError as RuleError\n"
PATHED = 'option "insert_pythonpath" "TRUE"\n'
RECEIPTED = COFFEE.replace('BAR"\n', 'BAR"\n  receipt: "r1"\n')


def test_a_plugin_of_ones_own_is_named_by_its_name_alone(tmp_path: Path) -> None:
    (tmp_path / "rules.py").write_text(RULES)
    ledger = _books(tmp_path, PATHED + 'plugin "rules"\n' + OPENS)
    said = [f"{APPEND}needs a receipt", "The ledger's plugin rules reports this error."]

    assert _refused(appending.answer, ledger, COFFEE) == said
    assert _refused(appending.answer, ledger, COFFEE, allow_errors=True) == said

    ledger.write_text(PATHED + 'plugin "rules" "noline"\n' + OPENS)
    trigger = "The proposed append (not written) triggers this error from plugin rules."
    assert _refused(appending.answer, ledger, COFFEE) == ["<budget>:0: needs a receipt", trigger]


@pytest.mark.parametrize("mode", ["", 'option "plugin_processing_mode" "raw"\n'], ids=["default", "raw"])
def test_an_error_of_beancounts_own_is_never_a_plugins(tmp_path: Path, mode: str) -> None:
    """In raw mode the ledger's plugin runs first, right after the errors of booking."""
    (tmp_path / "rules.py").write_text(RULES)
    ledger = _books(tmp_path, mode + PATHED + 'plugin "rules"\n' + OPENS)
    unbalanced = "Transaction does not balance: (-1.00 USD)"

    lone = _refused(appending.answer, ledger, RECEIPTED.replace("  3.50 USD", "  2.50 USD"))
    both = _refused(appending.answer, ledger, COFFEE.replace("  3.50 USD", "  2.50 USD"))
    unknown = _refused(appending.answer, ledger, RECEIPTED.replace("Assets:Bank", "Assets:Nope"))

    assert lone == [f"{APPEND}{unbalanced}"]
    named = "The ledger's plugin rules reports this error."
    assert sorted(both) == sorted([f"{APPEND}{unbalanced}", f"{APPEND}needs a receipt", named])
    assert both[both.index(f"{APPEND}needs a receipt") + 1] == named
    assert "plugin" not in " ".join(unknown) and "unknown account 'Assets:Nope'" in unknown[0]


def test_a_plugin_that_fails_is_blamed_for_its_own_failure_alone(tmp_path: Path) -> None:
    (tmp_path / "rules.py").write_text(RULES)
    ledger = _books(tmp_path, PATHED + 'plugin "no_such_plugin"\nplugin "rules"\n' + OPENS)

    lines = _refused(appending.answer, ledger, COFFEE)

    assert lines[0].startswith('main.bean:2: Cannot import plugin "no_such_plugin"')
    assert lines[1:] == [f"{APPEND}needs a receipt", "The ledger's plugin rules reports this error."]


def test_a_repeat_a_plugin_of_ones_own_reports_with_its_own_class(tmp_path: Path) -> None:
    (tmp_path / "copies_repeats.py").write_text(
        "from beancount.core import compare\n"
        '__plugins__ = ["copies"]\n'
        "class Copied:\n"
        "    def __init__(self, error):\n"
        "        self.source, self.message, self.entry = error.source, error.message, error.entry\n"
        "def copies(entries, options):\n"
        "    return entries, [Copied(e) for e in compare.hash_entries(entries, exclude_meta=True)[1]]\n"
    )
    include = 'include "sub.bean"\n'
    far = "; a line\n" * 40 + COFFEE.replace("BAR", "FAR")
    ledger = _books(tmp_path, PATHED + 'plugin "copies_repeats"\n' + include + OPENS, sub=far)
    rows = [_row(), _row(), _row("COFFEE FAR")]

    lines = _refused(adding.answer, ledger, "transactions", {"rows": rows})

    assert [line.partition(": ")[0] for line in lines] == ["Row 2", "Row 3"]
    assert "; the same as row 1 of this batch. " in lines[0]
    assert "; first entered at sub.bean:41. " in lines[1]
    assert all("The ledger's plugin copies_repeats refuses a second identical transaction" in line for line in lines)


@pytest.mark.parametrize(
    ("plugin", "body", "text", "said"),
    [
        (
            "leafonly",
            OPENS + "2026-01-01 open Expenses:Uncategorized:Bar\n",
            COFFEE,
            [
                "main.bean:3: Non-leaf account 'Expenses:Uncategorized' has postings on it",
                "The proposed append (not written) triggers this error from plugin beancount.plugins.leafonly.",
            ],
        ),
        (
            "nounused",
            "",
            "2026-01-01 open Assets:New\n",
            [
                f"{APPEND}Unused account 'Assets:New'",
                "This ledger's nounused plugin reports an account until something uses it. Stage the open with "
                "--allow-errors, then add the account's first transaction.",
            ],
        ),
    ],
)
def test_a_refusal_that_named_its_plugin_is_worded_as_before(
    tmp_path: Path, plugin: str, body: str, text: str, said: list[str]
) -> None:
    assert _refused(appending.answer, _books(tmp_path, f'plugin "beancount.plugins.{plugin}"\n{body}'), text) == said


def test_check_commodity_and_the_checks_of_a_close_name_theirs_once(tmp_path: Path) -> None:
    undeclared = _refused(
        appending.answer, _books(tmp_path, 'plugin "beancount.plugins.check_commodity"\n' + ANY), COFFEE
    )
    held = _refused(
        appending.answer,
        _books(tmp_path, 'plugin "beancount.plugins.check_drained"\n' + OPENS + COFFEE),
        "2026-03-01 close Assets:Bank\n",
    )
    closing = COFFEE.replace("  Expenses", "    closing: TRUE\n  Expenses")
    left = _refused(appending.answer, _books(tmp_path, 'plugin "beancount.plugins.check_closing"\n' + OPENS), closing)

    assert undeclared[0].startswith(f"{APPEND}Missing Commodity directive for 'USD'")
    assert len(undeclared) == 2 and undeclared[1].startswith("Plugin check_commodity requires a commodity directive")
    assert len(held) == 2 and held[1].startswith("This zero assertion is added by check_drained for the close of")
    assert len(left) == 2 and left[1].startswith("This assertion is generated by plugin check_closing;")


def test_an_update_is_a_change_not_an_append(tmp_path: Path) -> None:
    body = OPENS + COFFEE + COFFEE.replace("BAR", "BAZ")
    ledger = _books(tmp_path, NODUP + body)
    renamed = {"id": "main.bean:7", "narration": "COFFEE BAR"}
    trigger = "The proposed change (not written) triggers this error from plugin beancount.plugins.noduplicates."
    said = [f"main.bean:7: {SAID.format(first='first entered at main.bean:4')}", trigger]

    for apply in (False, True):
        assert _refused(updating.answer, ledger, "transaction", renamed, apply=apply) == said
    preview = updating.answer(ledger, "transactions", {"rows": [renamed]})
    assert [line.replace(f"{tmp_path}/", "") for line in preview["rows"][0]["details"]] == said


#: Loads a ledger three times: afresh, from the cache, and with the cache an older bea left.
CACHED = """\
import json, sys
from pathlib import Path

import beancount.loader as loader

loader.PICKLE_CACHE_THRESHOLD = 0.0
from bea_engine import managed_load
from bea_engine.ledger.write import pickle_cache_of

cache = pickle_cache_of(Path(sys.argv[1]))  # binds bea's resolver, and the threshold above
parsed, original = [], loader._load
loader._load = lambda *args, **kwargs: parsed.append(1) or original(*args, **kwargs)
for load in ("fresh", "cached", "older"):
    if load == "older":
        kept = cache.read_bytes()
        cache.write_bytes(kept.replace(managed_load._ENGINE_CACHE_MARK, b"\\nbea-engine-load 9\\n"))
        assert cache.read_bytes() != kept
    parsed.clear()
    _, errors, options = managed_load.load_file(sys.argv[1])
    whose = managed_load.returning_plugins(errors, options)
    print(json.dumps([bool(parsed), [whose.get(id(error)) for error in errors]]))
"""


def test_a_cached_load_says_whose_each_error_is(tmp_path: Path) -> None:
    # An error of a class only the plugin knows is never cached, so this one's is Beancount's.
    (tmp_path / "rules.py").write_text(RULES.replace("RuleError = namedtuple", "Own = namedtuple") + PLAIN)
    body = OPENS + COFFEE * 2 + "2026-02-02 close Assets:No\n"
    ledger = _books(tmp_path, PATHED + 'plugin "rules"\n' + NODUP + body)
    driver = tmp_path / "driver.py"
    driver.write_text(CACHED)
    env = {key: value for key, value in run_env(tmp_path).items() if not key.startswith("BEANCOUNT_")}

    done = subprocess.run(
        [sys.executable, str(driver), str(ledger)],
        env=env | {"HOME": str(tmp_path)},
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert done.returncode == 0, done.stderr
    whose = ["rules", "rules", "beancount.plugins.noduplicates", None]
    assert [json.loads(line) for line in done.stdout.splitlines()] == [[True, whose], [False, whose], [True, whose]]


@pytest.mark.parametrize("json_mode", [False, True])
def test_the_command_says_it_in_text_and_json(tmp_path: Path, json_mode: bool) -> None:
    ledger = _books(tmp_path, NODUP + OPENS)
    (tmp_path / "bank.csv").write_text(
        "Date,Description,Amount\n2026-02-01,COFFEE BAR,-3.50\n2026-02-01,COFFEE BAR,-3.50\n"
    )
    argv = ["--file", "main.bean", "import", "bank.csv", "--csv", MAPPING, "--account", "Assets:Bank", "--apply"]
    said = f"Row 2: {OF_IMPORT.format(first='the same as row 1 of this import')}"
    before = ledger.read_bytes()

    asked = bea(argv, tmp_path)
    done = bea([*(["--json"] if json_mode else []), *argv, "--duplicates", "include"], tmp_path)

    assert asked.returncode == 4 and "Choose --duplicates skip/include" in asked.stderr
    assert done.returncode == 1 and ledger.read_bytes() == before
    if json_mode:
        error = json.loads(done.stdout or done.stderr)["error"]
        assert error["details"] == [said]
        assert [row["status"] for row in error["result"]["rows"]] == ["new", "invalid"]
    else:
        assert said in " ".join(done.stderr.split())


def test_an_ofx_statement_names_the_row_too(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str
) -> None:
    """The bank's two references are metadata, which `noduplicates` does not compare."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger = _books(tmp_path, NODUP + OPENS)
    rows = [("DEBIT", "20260201", "-3.50", f"TXN-{number}", "COFFEE BAR", None) for number in (1, 2)]
    statement = write_ofx(tmp_path / "bank.ofx", rows)
    said = f"Row 2: {OF_IMPORT.format(first='the same as row 1 of this import')}"
    argv = ["--json", "--no-input", "--file", str(ledger), "import", str(statement), "--account", "Assets:Bank"]

    done = CliRunner().invoke(app, [*argv, "--duplicates", "include", "--apply"])

    assert done.exit_code == 1 and json.loads(done.stderr)["error"]["details"] == [said], done.output
