"""Financial reports with explicit periods, accounting signs, and valuation.

Computation runs in `bea-engine` (`report` / `balance`); this module is the
option surface and the human/JSON rendering. Amounts arrive as strings, dates
as ISO, and trees as ordinary dicts — nothing here imports Beancount or Fava.
"""

from __future__ import annotations

import itertools
import re
import shlex
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, localcontext
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any

import typer

from cli import context, output, report_csv
from cli.completion import fixed_values
from cli.engine import launch
from cli.errors import UsageError
from cli.paths import expand_path
from cli.single_value import SingleValueCommand
from cli.utils import (
    RawPath,
    account_filter,
    atomic_write,
    bea_command,
    beancount_string,
    refuse_blank_filter,
    single_line,
    strip_padding,
    writes_through_descriptor,
)

report_app = typer.Typer(help="Financial reports from a local ledger", no_args_is_help=True, rich_markup_mode=None)


class ReportInterval(StrEnum):
    monthly = "monthly"
    quarterly = "quarterly"
    yearly = "yearly"
    weekly = "weekly"
    daily = "daily"
    # Periods of the ledger's `custom "fava-option" "fiscal-year-end"`, as
    # Fava 1.31 groups them; the engine refuses them on a calendar year end.
    fiscal_year = "fiscal_year"
    fiscal_quarter = "fiscal_quarter"


class ReportFormat(StrEnum):
    text = "text"
    csv = "csv"


class HoldingsGrouping(StrEnum):
    account = "account"
    commodity = "commodity"


#: The engine's `CONVERSIONS`, the words `--conversion` takes besides a
#: currency. Completion offers them, and a currency still types freely (w1/483).
CONVERSIONS = ("units", "at_cost", "at_value")
ConversionOpt = Annotated[
    str | None,
    typer.Option(
        "--conversion",
        "-x",
        help="Currency or units/at_cost/at_value; defaults to the single operating currency, otherwise units",
        autocompletion=fixed_values(CONVERSIONS),
    ),
]
TimeOpt = Annotated[
    str | None,
    typer.Option(
        "--time",
        "-t",
        help='Time filter: 2026, 2026-Q3, 2026-08, month, month-1 (last month), or "2026-01 - 2026-06"',
    ),
]
AccountOpt = Annotated[
    str | None, typer.Option("--account", "-a", help="Account filter: a parent account or a regular expression")
]
SaleAccountOpt = Annotated[
    str | None,
    typer.Option(
        "--account",
        "-a",
        help="Account filter: a parent account or a regular expression. Selects the account that held what was sold, "
        "not the one that took the gain or the cash.",
    ),
]
FromDateOpt = Annotated[str | None, typer.Option("--from-date", help="Capital-gains sales on or after YYYY-MM-DD.")]
ToDateOpt = Annotated[str | None, typer.Option("--to-date", help="Capital-gains sales on or before YYYY-MM-DD.")]
CashFlowAccountOpt = Annotated[
    str | None,
    typer.Option(
        "--account",
        "-a",
        help="Account filter: a parent account or a regular expression. Refused (exit 2) when it keeps only some "
        "legs of a transaction in the period, since the cash it moved would no longer match the rows.",
    ),
]
CashFlowFromOpt = Annotated[str | None, typer.Option("--from-date", help="Cash-flow entries on or after YYYY-MM-DD.")]
CashFlowToOpt = Annotated[str | None, typer.Option("--to-date", help="Cash-flow entries on or before YYYY-MM-DD.")]
IntervalOpt = Annotated[
    ReportInterval,
    typer.Option(
        "--interval",
        "-i",
        help="Reporting interval; fiscal_year and fiscal_quarter follow the ledger's fiscal-year-end option",
    ),
]
GroupByOpt = Annotated[HoldingsGrouping, typer.Option("--group-by", help="Holdings grouping: account or commodity")]
FormatOpt = Annotated[
    ReportFormat | None,
    typer.Option("--format", help="Output format: text (default) or csv. csv prints the figures --json carries."),
]
OutputOpt = Annotated[
    str | None,
    typer.Option("--output", "-o", click_type=RawPath(), help="With csv, write the table to this file, not stdout"),
]
SpreadsheetSafeOpt = Annotated[
    bool,
    typer.Option(
        "--spreadsheet-safe",
        help="With csv, prefix text cells starting with = + - @ tab or CR with ' so spreadsheets "
        "do not run them as formulas",
    ),
]
AllowErrorsOpt = Annotated[
    bool,
    typer.Option(
        "--allow-errors",
        help="Show partial data with errors on stderr; opts strict reads into partial answers",
    ),
]


_FALLBACK_FRACTIONAL_DIGITS = 2
"""Fractional digits for a currency the engine's `display_precision` does not name.

With no display context to infer from, human tables fall back to cents —
the same floor they use everywhere else — so a conversion can never print
an unbounded repeating expansion. The reports that take `--conversion` get
the target named by the engine, at these digits widened until each nonzero
figure keeps two significant digits (w1/390), so `0.000129 BTC` reads
`0.00013 BTC` rather than `0.00 BTC`. JSON callers keep the exact value.
"""


def _quantize(number: Decimal, currency: str, precision: Mapping[str, int] | None) -> Decimal:
    """Round a text-report amount to the currency's display precision, half up.

    The precision is the finest the ledger itself uses for the currency
    (honoring `option "display_precision"`); money rounds half up, the way a
    person reading a total expects. Maximum, not most-common: a ledger of
    whole dollars with one cents purchase keeps its cents, while a converted
    `4.9050` still caps at the two decimals the ledger uses. A currency the
    ledger never names renders with the fallback cents. Non-finite values
    pass through unrounded. JSON is untouched: it keeps the full-precision
    decimal string.
    """
    if precision is None or not number.is_finite():
        return number
    fractional = precision.get(currency, _FALLBACK_FRACTIONAL_DIGITS)
    with localcontext() as ctx:
        ctx.prec = max(ctx.prec, len(number.as_tuple().digits) + fractional)
        return number.quantize(Decimal(1).scaleb(-fractional), rounding=ROUND_HALF_UP)


def _as_decimal(number: Decimal | str | int | None) -> Decimal | None:
    if number is None:
        return None
    if isinstance(number, Decimal):
        return number
    return Decimal(str(number))


def _amounts(
    balance: Mapping[str, Any], conversion: str | None = None, precision: Mapping[str, int] | None = None
) -> str:
    def render(currency: str, number: Any) -> str:
        value = _as_decimal(number)
        if value is None:
            return f"Unavailable {currency}"
        shown = _quantize(value, currency, precision)
        # `quantize` keeps the sign of what it rounded away: -0.40 at whole
        # dollars is `Decimal("-0")`, which would print as `-0 USD`. A
        # rounded zero has no sign.
        if shown.is_zero():
            shown = shown.copy_abs()
        # The floor is the currency's own precision: a zero-fraction ledger
        # prints whole dollars, while unknown currencies keep the fallback
        # floor the quantize just rounded them to.
        minimum = 2 if precision is None else precision.get(currency, _FALLBACK_FRACTIONAL_DIGITS)
        return f"{shown:,.{max(minimum, -int(shown.as_tuple().exponent))}f} {currency}"

    return "  ".join(render(currency, number) for currency, number in sorted(balance.items())) or "—"


def _figure(number: Any, currency: str, precision: Mapping[str, int]) -> Decimal | None:
    """One amount as text prints it; None where it reads Unavailable or is not a number."""
    value = _as_decimal(number)
    if value is None or not value.is_finite():
        return None
    return _quantize(value, currency, precision)


def _negated(balance: Mapping[str, Any]) -> dict[str, Decimal | None]:
    """A balance with every sign flipped; rounding half up is symmetric, so it prints flipped too."""
    signed = {currency: _as_decimal(number) for currency, number in balance.items()}
    return {currency: None if value is None else -value for currency, value in signed.items()}


def _footed(
    total: Mapping[str, Any] | None, parts: Iterable[Mapping[str, Any] | None], precision: Mapping[str, int]
) -> dict[str, Any]:
    """A line defined as the sum of others, as the sum of what those others print (w1/358).

    Each text figure rounds on its own, half up, so a total rounded from its
    exact value could miss the lines it sums by a cent: `10.005` and
    `-20.00` print `10.01` and `-20.00`, while their `-9.995` printed
    `-10.00`. Summing the printed parts, per currency, makes the statement
    foot; a part the line subtracts goes in `_negated`. A line reading
    Unavailable stays as it is, and so does a currency where a part reads
    Unavailable or no part names it. A currency only the parts name joins
    when what they print does not net to zero. JSON and CSV keep the exact
    figures.
    """
    total = total or {}
    if any(_figure(number, currency, precision) is None for currency, number in total.items()):
        return dict(total)
    named = [part for part in parts if part]
    footed: dict[str, Any] = {}
    for currency in set(total).union(*named):
        figures = [_figure(part[currency], currency, precision) for part in named if currency in part]
        known = [figure for figure in figures if figure is not None]
        if not known or len(known) < len(figures):
            if currency in total:
                footed[currency] = total[currency]
            continue
        value = sum(known, Decimal(0))
        if currency in total or value:
            footed[currency] = value
    return footed


def _balance_of(amount: Mapping[str, Any] | None) -> dict[str, Any] | None:
    """One `{number, currency}` object as a one-currency balance, for `_footed`; None stays None."""
    return None if amount is None else {str(amount["currency"]): amount["number"]}


def _same(left: Mapping[str, Any], right: Mapping[str, Any]) -> bool:
    """Whether two balances hold the same figures, however each spells them."""
    return left.keys() == right.keys() and all(_as_decimal(left[key]) == _as_decimal(right[key]) for key in left)


def _money(
    amount: dict[str, Any] | None, conversion: str | None = None, precision: Mapping[str, int] | None = None
) -> str:
    """One `{number, currency}` object through the shared amount renderer."""
    if amount is None:
        return "—"
    return _amounts({str(amount["currency"]): amount["number"]}, conversion, precision)


def _valued(amount: dict[str, Any], group: dict[str, Any], conversion: str, precision: Mapping[str, int]) -> str:
    """A market value labelled when either quote behind it is stale.

    The value compounds the commodity quote with the conversion leg; one
    stale leg taints the cell. The heading already names the stale source,
    so the cell only says *that* it is stale (w22/m3/t004).
    """
    cell = _money(amount, conversion, precision)
    legs = [group.get("price_source"), group.get("conversion_source")]
    if any(isinstance(leg, dict) and leg.get("freshness") == "stale" for leg in legs):
        cell += " (stale)"
    return cell


def _print_tree(
    node: dict[str, Any],
    depth: int = 0,
    *,
    conversion: str | None = None,
    precision: Mapping[str, int] | None = None,
) -> None:
    # Escaped like every table cell (w5/148): a raw bidi override in a
    # component reordered the rest of the row on a bidi-aware terminal (w5/331).
    label = single_line(node["account"].rsplit(":", 1)[-1] if depth else node["account"])
    # Padded by display column, not code point: a CJK account component is
    # two columns per character and would otherwise push its amount right.
    row = output.pad("  " * depth + label, 46)
    typer.echo(f"  {row}  {_amounts(node['balance_children'], conversion, precision)}")
    for child in node["children"]:
        _print_tree(child, depth + 1, conversion=conversion, precision=precision)


def _nonzero(balance: Mapping[str, Any]) -> bool:
    return any(_as_decimal(number) != 0 for number in balance.values())


def _residual_lines(
    adjustment: Mapping[str, Any], plug: Mapping[str, Any], rounding: Mapping[str, Any], precision: Mapping[str, int]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """The valuation and rounding lines as text prints them, from the footed plug (w1/447).

    `plug` is the valuation line that nets the printed lines (w1/358). In a
    currency whose exact adjustment is zero nothing was valued or translated,
    so the cent that display rounding leaves there joins the rounding line,
    printed figure plus cent, as cash flow's rounding line takes it; the
    valuation line keeps its zero. Where the exact adjustment is not zero the
    plug stays on the valuation line. The two lines net the same either way.
    """
    valuation, residual = dict(plug), dict(rounding)
    for currency, number in plug.items():
        cent, exact = _as_decimal(number), _as_decimal(adjustment.get(currency, 0))
        shown = _figure(rounding.get(currency, 0), currency, precision)
        if not cent or exact is None or exact != 0 or shown is None:
            continue
        residual[currency] = shown + cent
        if currency in adjustment:
            valuation[currency] = Decimal(0)
        else:
            del valuation[currency]
    return valuation, residual


#: The line that totals the accounts the `Not shown:` note names: in Beancount
#: signs, as the sections are, never as a residual (w3-routine/685).
_UNROOTED_LINE = "Accounts outside the roots:"


def _print_trial_balance(data: dict[str, Any]) -> None:
    """The five trees, with the valuation adjustment and rounding lines that net them after Equity (w1/287).

    Each line shows only when it holds something: a ledger with no holdings or
    priced exchanges nets without the first, one whose transactions balance
    exactly without the second (w1/304), and JSON and CSV still carry the zero.
    The two lines printed are what nets the printed lines, so a text trial
    balance foots to zero digit for digit (w1/358); a cent display rounding
    leaves goes on the rounding line where nothing was valued (w1/447). What
    the accounts outside the five roots hold is a third line, which the
    stderr note names (w3-routine/685).
    """
    conversion = str(data["conversion"])
    _heading("Trial Balance", data)
    precision = _precision(data)
    names = ("assets", "liabilities", "equity", "income", "expenses")
    adjustment = data.get("valuation_adjustment")
    exact = data.get("rounding_residual") or {}
    unrooted = data.get("unrooted_balance") or {}
    plug: dict[str, Any] = {}
    rounding: dict[str, Any] = dict(exact)
    if adjustment is not None:
        # Withheld (None), the adjustment nets nothing, so nothing is plugged.
        roots = [_negated(data[name]["balance_children"]) for name in names if data[name] is not None]
        footed = _footed(adjustment, [*roots, _negated(exact), _negated(unrooted)], precision)
        plug, rounding = _residual_lines(adjustment, footed, exact, precision)
    lines = [
        # A footed line that is not zero shows even where its exact figure is zero.
        ("Valuation/translation adjustment:", plug, _nonzero(adjustment or {}) or _nonzero(plug)),
        ("Rounding residual:", rounding, _nonzero(exact) or _nonzero(rounding)),
        (_UNROOTED_LINE, unrooted, _nonzero(unrooted)),
    ]
    for name in names:
        tree = data[name]
        if tree is None:
            continue
        typer.echo("")
        _print_tree(tree, conversion=conversion, precision=precision)
        if name != "equity":
            continue
        for label, balance, shown in lines:
            if shown:
                typer.echo(f"  {label:<46}  {_amounts(balance, conversion, precision)}")


def _filter_text(metadata: dict[str, Any]) -> str:
    """The account filter as typed: several `balance` terms each quoted, so two never read as one."""
    terms = metadata.get("account_filters") or []
    if len(terms) > 1:
        return " or ".join(repr(single_line(term)) for term in terms)
    return single_line(metadata.get("account_filter") or "all")


def _heading(
    title: str,
    metadata: dict[str, Any],
    *,
    profit_line: bool = False,
    convention: str | None = None,
    csv: bool = False,
) -> None:
    """The report heading and the notes about its data.

    With `csv`, stdout is the table alone: the title lines are dropped and
    every advisory, including the partial-valuation line, goes to stderr.
    """
    if not csv:
        output.utf8_stdout()
        period = metadata["period"]
        dates = f"{period['start']} through {metadata['as_of']}" if period["start"] else "no dated activity"
        typer.echo(f"{title} — {dates}")
        typer.echo(f"Valuation: {metadata['conversion']}; account: {_filter_text(metadata)}")
        # Only reports that print an explicit profit figure may promise its sign;
        # the balance sheet's earnings line carries the opposite (credit) sign and
        # explains itself where it is printed. Cash flow brings its own convention:
        # its rows are cash impact, only its bottom lines are balances. Budget and
        # capital gains print no balance at all, so they state theirs instead.
        convention = convention or "Account balances use Beancount signs (credits negative)"
        typer.echo(f"{convention}; profit is positive for a gain." if profit_line else f"{convention}.")
    for source in metadata.get("price_sources", []):
        if source["freshness"] != "recent" or source["error"]:
            # The error is a sentence of its own; one full stop, not `..` (w5/484).
            detail = f"; {source['error'].rstrip('.')}" if source["error"] else ""
            output.note(
                f"Price source {source['alias']}: {source['freshness']}; "
                f"latest price {source.get('latest_price_date') or 'unknown'}; "
                f"revision {source['revision'] or 'none'}{detail}."
            )
    if metadata.get("excluded_date"):
        output.note(
            f"Entries dated {metadata['excluded_date']} are not included: "
            "a report period cannot reach the calendar's last day."
        )
    unrooted = metadata.get("unrooted_accounts") or []
    if unrooted:
        output.note(
            f"Not shown: {len(unrooted)} account(s) outside the root ledger's account roots: "
            f'{", ".join(unrooted)}. Beancount applies an included file\'s option "name_*" only while '
            "it parses that file, so no report section holds them; query still lists their balances."
        )
    if metadata.get("account_filter_empty"):
        periods = metadata.get("account_filter_periods") or []
        hint = f" For the period {periods[0]}, pass -t {shlex.quote(periods[0])}." if periods else ""
        output.note(f"No accounts match {_filter_text(metadata)}.{hint}")
    if metadata["missing_prices"]:
        unavailable = "reads Unavailable" if not csv else "has an empty amount"
        (output.note if csv else typer.echo)(
            f"Partial valuation: some prices are missing; a total that cannot be valued {unavailable}."
        )
        for line in metadata["missing_price_summary"]:
            output.note(line)


#: What starts a `--time` period: the test fava's date parser applies before it
#: reads `-` or `to` as a range separator (a year, `FY2026`, `(`, a variable).
_PERIOD_START = re.compile(
    r"\d{4}|fy\d{4}|\(|(fiscal_year|fiscal_quarter|year|quarter|month|week|day)\b", re.IGNORECASE
)

#: The dashes smart punctuation and typesetting put where a range has ` - `
#: (U+2010 to U+2015, and the minus sign U+2212). `--time` reads only `-`.
_TYPESET_DASHES = frozenset("\u2010\u2011\u2012\u2013\u2014\u2015\u2212")


def _refuse_split_range(terms: list[str], time: str | None) -> None:
    """Refuse a `--time` range the shell split into `bea balance` terms (w1/475).

    Unquoted, `-t 2026-01 - 2026-03` left `-` and `2026-03` as account terms:
    the balance covered January alone, filtered by them, and exited 0, where
    every `bea report` command refuses the same words (exit 2). A lone `-` or
    `to` between two ends of a period (`--time` counts as the first) is that
    range, whatever accounts the ledger holds; alone it stays a substring.
    A lone en or em dash there is the same range as pasted from a document
    (w1/635), and the range to pass spells it with the hyphen `--time` reads.
    """
    terms = [term.strip() for term in terms]
    for index, separator in enumerate(terms[:-1]):
        start = time.strip() if time is not None else (terms[index - 1] if index else "")
        typeset = separator in _TYPESET_DASHES
        if not (typeset or separator.casefold() in ("-", "to")):
            continue
        if _PERIOD_START.match(start) and _PERIOD_START.match(terms[index + 1]):
            period = f"{start} {separator} {terms[index + 1]}"
            accepted = f"{start} - {terms[index + 1]}" if typeset else period
            raise UsageError(
                f"{period} is one --time range, split by the shell into separate words; "
                f"quote the range{' with a plain hyphen' if typeset else ''}: -t {shlex.quote(accepted)}"
            )


def _ask(
    kind: str,
    *,
    conversion: str | None,
    time: str | None,
    account: str | None = None,
    interval: ReportInterval | None = None,
    accounts: list[str] | None = None,
    group_by: HoldingsGrouping | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    allow_errors: bool,
) -> tuple[Any, dict[str, Any]]:
    """Ask the engine for one report payload and surface tolerated load errors."""
    account = account_filter("--account", account)
    refuse_blank_filter("--conversion", conversion)
    refuse_blank_filter("--time", time)
    refuse_blank_filter("--from-date", from_date)
    refuse_blank_filter("--to-date", to_date)
    for position, term in enumerate(accounts or [], start=1):
        # A positional has no flag to drop: "drop accounts" named the Typer
        # parameter, which no user can type (w5/305).
        if not term.strip():
            raise UsageError(f"ACCOUNT argument {position} is empty; remove it, or pass an account name or substring.")
    _refuse_split_range(accounts or [], time)
    # The terms checked are the terms matched: `" Assets:Cash"` matched no account (w5/626).
    accounts = [strip_padding(term) for term in accounts] if accounts else accounts
    ctx = context.current()
    file = ctx.entry_file()
    argv: list[str]
    if kind == "balances":
        argv = ["balance", "--file", str(file)]
    else:
        argv = ["report", "--file", str(file), "--kind", kind]
        if account is not None:
            argv += ["--account", account]
        if interval is not None:
            argv += ["--interval", interval.value]
        if group_by is not None:
            argv += ["--group-by", group_by.value]
    if conversion is not None:
        argv += ["--conversion", conversion]
    if time is not None:
        argv += ["--time", time]
    if from_date is not None:
        argv += ["--from-date", from_date]
    if to_date is not None:
        argv += ["--to-date", to_date]
    if allow_errors or not ctx.strict_reads():
        argv.append("--allow-errors")
    if kind == "balances" and accounts:
        # Terms last and after `--`: a term the user passed after `--`
        # (`-Balances`, `-f other.bean`) reached the engine as its own option,
        # failing the call or reporting another ledger (w5/503).
        argv += ["--", *accounts]

    data = launch.helper_json(argv)
    output.render_ledger_errors([str(error) for error in data.get("ledger_errors", [])], allow=True)
    return file, data


def _interval_title(data: Mapping[str, Any]) -> str:
    """`Monthly`, or `Fiscal year` for `fiscal_year`: the interval as a table heading starts."""
    return str(data["interval"]).replace("_", " ").capitalize()


def _precision(data: dict[str, Any]) -> dict[str, int]:
    raw = data.get("display_precision") or {}
    return {str(currency): int(digits) for currency, digits in raw.items()}


@dataclass(frozen=True)
class CsvOutput:
    """Where a report's CSV goes; `None` from `_csv_output` means the text report."""

    destination: Path | None
    spreadsheet_safe: bool


def _csv_output(fmt: ReportFormat | None, output_file: str | None, spreadsheet_safe: bool) -> CsvOutput | None:
    """Resolve and validate the CSV options before the ledger is read.

    A `.csv` destination implies the format, as for `bea query`. The options
    that only mean something with CSV are refused otherwise rather than
    ignored, and `--json` already names its own output.
    """
    ctx = context.current()
    if output_file in output.STDOUT_PATHS:
        output_file = None
    if output_file is not None:
        output.refuse_workbook_destination(output_file)
    implied_csv = output_file is not None and Path(output_file).suffix.casefold() == ".csv"
    if fmt is None and implied_csv and not ctx.json_output:
        fmt = ReportFormat.csv
    if ctx.json_output:
        if fmt is not None:
            raise UsageError(
                f"--json and --format {fmt.value} cannot be combined: --json already selects JSON output. "
                "Drop --format or drop --json."
            )
        if output_file is not None or spreadsheet_safe:
            raise UsageError("--output and --spreadsheet-safe apply to --format csv, not to --json output.")
        return None
    if fmt is not ReportFormat.csv:
        if output_file is not None or spreadsheet_safe:
            raise UsageError("--output and --spreadsheet-safe apply to --format csv: pass --format csv.")
        return None
    destination = None
    if output_file is not None and not writes_through_descriptor(output_file):
        destination = expand_path(Path(output_file), "--output").resolve()
        output.check_output_destination(destination)
        output.require_writable_destination(destination)
    elif output_file is not None:
        destination = Path(output_file)
    return CsvOutput(destination, spreadsheet_safe)


def _emit_csv(kind: str, file: Any, data: dict[str, Any], target: CsvOutput) -> None:
    """Write the report's CSV table to stdout or the requested file."""
    _heading("", data, csv=True)
    for line in data.get("warnings") or []:
        output.note(line)
    text = report_csv.render(kind, data, spreadsheet_safe=target.spreadsheet_safe)
    if target.destination is None:
        # Cells hold the ledger's strings: exact on a pipe, inert on a terminal (w1/491).
        output.write_ledger_text(text)
        return
    if not writes_through_descriptor(target.destination):
        output.refuse_ledger_alias(target.destination, file, spelling=target.destination)
    atomic_write(target.destination, text, export=True)


# Rendering hints for the text tables; JSON and CSV carry exact numbers.
_TEXT_ONLY_KEYS = frozenset(
    {
        "display_precision",
        "average_cost_precision",
        "cost_precision",
        "earnings_parts",
        "undone_purchases",
        "unpriced_kinds",
    }
)


def _emit_json(file: Any, data: dict[str, Any]) -> None:
    payload = {key: value for key, value in data.items() if key not in _TEXT_ONLY_KEYS}
    output.emit(payload, target=output.file_target(file))


@report_app.command("overview", cls=SingleValueCommand)
def overview(
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    account: AccountOpt = None,
    interval: IntervalOpt = ReportInterval.monthly,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Assets, liabilities, income, expenses, and net worth."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "overview", conversion=conversion, time=time, account=account, interval=interval, allow_errors=allow_errors
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("overview", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading("Financial Overview", data)
    precision = _precision(data)
    totals = dict(data["totals"])
    totals["net_worth"] = _footed(totals["net_worth"], [totals["assets"], totals["liabilities"]], precision)
    for title, balance in totals.items():
        typer.echo(f"  {title.replace('_', ' ').title() + ':':<16} {_amounts(balance, conversion, precision)}")
    typer.echo(f"\n{_interval_title(data)} breakdown")
    # Join flow and balance series by their valuation date. The balance series
    # span the whole filtered period; a flow series stops one bucket earlier
    # when the filter clipped the last interval into a quiet fragment, so the
    # dates are the union and a missing cell renders empty.
    by_date = {name: {point["date"]: point["balance"] for point in series} for name, series in data["series"].items()}
    dates = sorted({date for series in by_date.values() for date in series})
    output.table(
        ["DATE", "ASSETS", "LIABILITIES", "INCOME (CREDIT)", "EXPENSES"],
        [
            [
                str(date),
                *(
                    _amounts(by_date[name].get(date, {}), conversion, precision)
                    for name in ("assets", "liabilities", "income", "expenses")
                ),
            ]
            for date in dates
        ],
    )


@report_app.command("income-statement", cls=SingleValueCommand)
def income_statement(
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    account: AccountOpt = None,
    interval: IntervalOpt = ReportInterval.monthly,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Income, expenses, and profit by interval."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "income-statement",
        conversion=conversion,
        time=time,
        account=account,
        interval=interval,
        allow_errors=allow_errors,
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("income-statement", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading("Income Statement", data, profit_line=True)
    precision = _precision(data)
    trees = [tree for tree in (data["income"], data["expenses"]) if tree is not None]
    for tree in trees:
        typer.echo("")
        _print_tree(tree, conversion=conversion, precision=precision)

    def profit(total: Mapping[str, Any], *parts: Mapping[str, Any]) -> str:
        # Net profit is -(income + expenses) as printed beside it (w1/358).
        return _amounts(_footed(total, map(_negated, parts), precision), conversion, precision)

    typer.echo(f"\nNet Profit: {profit(data['net_profit'], *(tree['balance_children'] for tree in trees))}")
    typer.echo(f"\n{_interval_title(data)} breakdown")
    output.table(
        ["PERIOD END", "INCOME", "EXPENSES", "NET PROFIT"],
        [
            [
                str(period["date"]),
                _amounts(period["income"], conversion, precision),
                _amounts(period["expenses"], conversion, precision),
                profit(period["net_profit"], period["income"], period["expenses"]),
            ]
            for period in data["periods"]
        ],
    )


@report_app.command("balance-sheet", cls=SingleValueCommand)
def balance_sheet(
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    account: AccountOpt = None,
    interval: IntervalOpt = ReportInterval.monthly,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Assets, liabilities, and equity.

    Includes current earnings and valuation adjustments.
    """
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "balance-sheet",
        conversion=conversion,
        time=time,
        account=account,
        interval=interval,
        allow_errors=allow_errors,
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("balance-sheet", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading("Balance Sheet", data)
    precision = _precision(data)
    sections = {name: data[name]["balance_children"] for name in ("assets", "liabilities", "equity") if data[name]}
    for name in sections:
        typer.echo("")
        _print_tree(data[name], conversion=conversion, precision=precision)
    # Each derived line is footed from the lines printed for it (w1/358):
    # earnings from the income and expenses the income statement prints.
    earnings = _footed(data["current_earnings"], data.get("earnings_parts") or [], precision)
    typer.echo(f"  {'Current-period earnings (credit):':<46}  {_amounts(earnings, conversion, precision)}")
    if data.get("equity_reconciled"):
        exact = data["rounding_residual"] or {}
        # Not equity: the accounts the `Not shown:` note names, which the
        # sections leave out and neither residual line holds (w3-routine/685).
        unrooted = data.get("unrooted_balance") or {}
        # The two lines are what nets the printed lines, the rounding line
        # taking the display cent where nothing was valued (w1/447); total
        # equity sums them.
        others = map(_negated, [*sections.values(), earnings, exact, unrooted])
        valuation = data["valuation_adjustment"] or {}
        adjustment, rounding = _residual_lines(valuation, _footed(valuation, others, precision), exact, precision)
        label = "Valuation/translation adjustment (credit):"
        typer.echo(f"  {label:<46}  {_amounts(adjustment, conversion, precision)}")
        # What the ledger's tolerance accepted, shown when there was some (w1/304).
        if _nonzero(exact) or _nonzero(rounding):
            typer.echo(f"  {'Rounding residual (credit):':<46}  {_amounts(rounding, conversion, precision)}")
        equity_parts = [sections.get("equity"), earnings, adjustment, rounding]
        equity_total = _footed(data["equity_total"], equity_parts, precision)
        typer.echo(f"  {'Total equity (credit):':<46}  {_amounts(equity_total, conversion, precision)}")
        if _nonzero(unrooted):
            typer.echo(f"  {_UNROOTED_LINE:<46}  {_amounts(unrooted, conversion, precision)}")
    # The credit lines above carry the opposite sign to the income statement's
    # Net Profit, which is the same quantity. Say so, and say what it equals.
    profit = _amounts(_footed(data["net_profit"], [_negated(earnings)], precision), conversion, precision)
    typer.echo(f"\nCredit lines above are negative for a gain; the same period's Net Profit is {profit}.")
    worth = _footed(data["net_worth"], [sections.get("assets"), sections.get("liabilities")], precision)
    typer.echo(f"Net Worth: {_amounts(worth, conversion, precision)}")
    typer.echo(f"\n{_interval_title(data)} net worth")

    def series_cell(point: Mapping[str, Any]) -> str:
        # The as-of row is the headline's figure, and prints as the headline does.
        same = str(point["date"]) == str(data["as_of"]) and _same(point["balance"], data["net_worth"])
        return _amounts(worth if same else point["balance"], conversion, precision)

    output.table(
        ["DATE", "NET WORTH"],
        [[str(point["date"]), series_cell(point)] for point in data["net_worth_series"]],
    )


@report_app.command("trial-balance", cls=SingleValueCommand)
def trial_balance(
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    account: AccountOpt = None,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """All five account types, with signed balances."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask("trial-balance", conversion=conversion, time=time, account=account, allow_errors=allow_errors)
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("trial-balance", file, data, csv_target)
        return
    _print_trial_balance(data)


@report_app.command("holdings", cls=SingleValueCommand)
def holdings(
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    account: AccountOpt = None,
    group_by: GroupByOpt = HoldingsGrouping.account,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """What the ledger holds: units, cost, and market value."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "holdings",
        conversion=conversion,
        time=time,
        account=account,
        group_by=group_by,
        allow_errors=allow_errors,
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("holdings", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading("Holdings", data)
    precision = _precision(data)
    groups = data["groups"]
    if not groups:
        typer.echo("No holdings.")
        return
    by_account = data["group_by"] == "account"
    headers = ["ACCOUNT" if by_account else "ACCOUNTS", "COMMODITY", "UNITS", "AVG COST", "COST BASIS", "MARKET VALUE"]
    output.table(
        headers,
        [
            [
                group["account"] if by_account else ", ".join(group["accounts"]),
                group["commodity"],
                _money(group["units"], conversion, precision),
                _per_unit_cost(group["average_cost"], conversion, precision, digits),
                _money(group["cost_basis"], conversion, precision),
                _valued(group["market_value"], group, conversion, precision),
            ]
            for group, digits in zip(groups, data["average_cost_precision"], strict=True)
        ],
    )
    # Each total sums the figures printed in its column above (w1/360).
    totals = {
        column: _footed(data["totals"][column], [_balance_of(group[column]) for group in groups], precision)
        for column in ("cost_basis", "market_value")
    }
    typer.echo("")
    basis = _amounts(totals["cost_basis"], conversion, precision)
    if data.get("cost_basis_complete") is False:
        # A position bought with a price but no cost has no known basis; the
        # total leaves it out rather than counting it as zero (w1/253).
        basis += " (excludes positions without a cost basis)"
    typer.echo(f"  {'Cost basis:':<16} {basis}")
    typer.echo(f"  {'Market value:':<16} {_amounts(totals['market_value'], conversion, precision)}")


def _per_unit_cost(amount: dict[str, Any] | None, conversion: str, precision: Mapping[str, int], digits: int) -> str:
    """A per-unit cost (holdings' AVG COST, the register's COST), kept to the digits its lots were costed in.

    The posting precision is for amounts held; a per-unit figure rounded to
    it read a 0.0042 USD lot as 0.00 USD, and a 0.30 USD lot in a
    whole-dollar ledger as 0 USD (w1/267). `digits` is the engine's hint: the
    digits the lot costs are written with, where a total, compound or
    interpolated cost that does not divide evenly counts for nothing, so
    `{{100 USD}}` over 3 shows 33.33 USD (w1/324). A weighted average that
    does not divide evenly still rounds, to the finer of the two precisions.
    """
    if amount is None:
        return "—"
    currency = str(amount["currency"])
    finer = {**precision, currency: max(digits, precision.get(currency, _FALLBACK_FRACTIONAL_DIGITS))}
    return _money(amount, conversion, finer)


@report_app.command("register", cls=SingleValueCommand)
def register(
    account: Annotated[str, typer.Argument(help="Account to list; names the register's subtree")],
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Dated postings with a running balance for one account."""
    if not account.strip():
        raise UsageError("ACCOUNT argument is empty; pass the account to list, such as Assets:Checking.")
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask("register", conversion=conversion, time=time, account=account, allow_errors=allow_errors)
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("register", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading("Register", data)
    precision = _precision(data)
    rows = data["rows"]
    if not rows:
        typer.echo("No entries.")
        return
    # Any row posted below the requested account names its account, even when
    # every row hit the same descendant (w1/260). The closing row names the
    # root, which is no posting account of its own.
    requested = str(data["account"]).casefold()
    show_account = any(row["account"].casefold() != requested for row in rows if row["entry"] != "closing")
    headers = ["DATE", *(["ACCOUNT"] if show_account else []), "DESCRIPTION", "AMOUNT", "COST", "BALANCE"]
    output.table(
        headers,
        [
            _row_cells(row, conversion, precision, show_account, digits)
            for row, digits in zip(rows, data["cost_precision"], strict=True)
        ],
    )


def _row_cells(
    row: dict[str, Any], conversion: str, precision: Mapping[str, int], show_account: bool, cost_digits: int
) -> list[str]:
    """One register row's cells; the account column appears when rows sit below the requested account."""
    if row["entry"] == "balance":
        # The assertion moves nothing, so its figure sits in the description
        # with AMOUNT blank, and a failed one says so on its own row (w1/289).
        # One raw plugin mode never checked claims neither (w1/641).
        asserted = _money(row["asserted"], conversion, precision)
        if row["checked"] is False:
            description = f"Balance assertion (not checked): {asserted}"
        elif row["difference"] is None:
            description = f"Balance check: {asserted}"
        else:
            description = f"Balance check failed: {asserted} asserted"
    elif row["entry"] == "closing":
        description = "Valued at the as-of date"
    else:
        description = " ".join(part for part in (row["payee"], row["narration"]) if part)
    cost = row["cost"]
    cost_cell = ""
    if cost is not None:
        cost_cell = _per_unit_cost(cost, conversion, precision, cost_digits)
        # The label tells apart lots with the same cost and date (w1/407).
        lot = [str(cost["date"])] if cost["date"] else []
        if cost.get("label") is not None:
            lot.append(beancount_string(str(cost["label"])))
        if lot:
            cost_cell += f" ({', '.join(lot)})"
    cells = [str(row["date"])]
    if show_account:
        cells.append(row["account"])
    cells += [
        description,
        _money(row["amount"], conversion, precision) if row["amount"] is not None else "",
        cost_cell,
        _amounts(row["balance"], conversion, precision),
    ]
    return cells


@report_app.command("capital-gains", cls=SingleValueCommand)
def capital_gains(
    time: TimeOpt = None,
    account: SaleAccountOpt = None,
    from_date: FromDateOpt = None,
    to_date: ToDateOpt = None,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Realized gain and loss per sale lot."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "capital-gains",
        conversion=None,
        time=time,
        account=account,
        from_date=from_date,
        to_date=to_date,
        allow_errors=allow_errors,
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    if csv_target is not None:
        _emit_csv("capital-gains", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    # No figure here is an account balance, and a gain reads positive, the
    # opposite of its booked Income:Gains posting (w1/332).
    _heading("Capital Gains", data, convention="Gain is proceeds minus basis: positive for a gain, negative for a loss")
    precision = _precision(data)
    rows = data["rows"]
    unpriced = data.get("unpriced_reductions") or []
    if not rows:
        # A bare "No sales." under a reduction that booked a gain without a
        # price read as nothing realized (w1/308), and so did one for the
        # account that took the gain (w1/768).
        for line in data.get("warnings") or ["No priced sales." if unpriced else "No sales."]:
            typer.echo(single_line(line))
        _unpriced_notes(unpriced, data.get("undone_purchases") or [], data.get("unpriced_kinds") or [])
        return
    output.table(
        ["SOLD", "ACCOUNT", "COMMODITY", "ACQUIRED", "HELD", "QTY", "PROCEEDS", "BASIS", "GAIN"],
        [
            [
                str(row["sold"]),
                row["account"],
                row["commodity"],
                _acquired(row),
                _held(row),
                _money(row["quantity"], conversion, precision),
                _money(row["proceeds"], conversion, precision),
                _money(row["basis"], conversion, precision),
                _money(row["gain"], conversion, precision),
            ]
            for row in rows
        ],
    )
    # Each bucket sums the GAIN figures printed for its rows (w1/360).
    buckets = {"one_year_or_less": False, "more_than_one_year": True, "holding_unknown": None}
    totals = {
        bucket: _footed(
            data["totals"][bucket],
            [_balance_of(row["gain"]) for row in rows if row["long_held"] is long_held],
            precision,
        )
        for bucket, long_held in buckets.items()
    }
    typer.echo("")
    typer.echo(f"  {'One year or less:':<20} {_amounts(totals['one_year_or_less'], conversion, precision)}")
    typer.echo(f"  {'More than one year:':<20} {_amounts(totals['more_than_one_year'], conversion, precision)}")
    if data["totals"]["holding_unknown"]:
        typer.echo(f"  {'Holding unknown:':<20} {_amounts(totals['holding_unknown'], conversion, precision)}")
    if any(_taken_back(row) for row in rows):
        typer.echo("")
        typer.echo("A row with a negative QTY takes an undone sale back, and is held as long as that sale was.")
    _dated_after_note(data.get("lots_dated_after_sale") or [])
    _unpriced_notes(unpriced, data.get("undone_purchases") or [], data.get("unpriced_kinds") or [])


def _taken_back(row: dict[str, Any]) -> bool:
    """Whether a row, or an entry left out for want of a price, takes an undone sale back (w1/733)."""
    return Decimal(str(row["quantity"]["number"])) < 0


def _dated_after_note(dated_after: list[dict[str, Any]]) -> None:
    """Name each sale of a lot dated after it, whose holding period is unknown rather than negative (w1/549)."""
    if not dated_after:
        return
    # A sale booked across several lots is one entry: name its line once.
    sales = list(dict.fromkeys(f"{item['file']}:{item['line']}" for item in dated_after))
    if len(sales) == 1:
        note = (
            f"1 sale reduces a lot dated after it, so its holding period is unknown: {sales[0]} "
            "(correct the lot's date where the lot was acquired)."
        )
    else:
        note = (
            f"{len(sales)} sales reduce lots dated after them, so their holding periods are unknown: "
            f"{', '.join(sales)} (correct each lot's date where the lot was acquired)."
        )
    typer.echo("")
    typer.echo(note)


def _unpriced_notes(unpriced: list[dict[str, Any]], undone_purchases: list[str], kinds: list[str | None]) -> None:
    """Name each entry the totals leave out for want of a price (w1/308), with the way to price it.

    A sale that booked its gain needs its price, and an undone sale the price
    of the sale it takes back. An undone purchase is no sale: with a price it
    would be reported as one that never happened (w1/733). A sale at cost is
    written the same way, so the text names both. Where the commodity comes
    back in, `kinds` says what the entry did, since a price on units of which
    most only moved would report them all as sold (w1/763).
    """
    sold: list[str] = []
    bought: list[str] = []
    undone: list[str] = []
    by_kind: dict[str | None, list[str]] = {"bought_back": [], "in_part": [], "distribution": []}
    for item, kind in itertools.zip_longest(unpriced, kinds):
        place = f"{item['file']}:{item['line']}"
        if _taken_back(item):
            undone.append(place)
        elif place in undone_purchases:
            bought.append(place)
        else:
            by_kind.get(kind, sold).append(place)
    for places, one, several in (
        (
            sold,
            "1 lot reduction without a price is not counted: {} (add @ PRICE to report it as a sale).",
            "{} lot reductions without a price are not counted: {} (add @ PRICE to report them as sales).",
        ),
        (
            by_kind["bought_back"],
            "1 lot reduction without a price books a gain or a loss that is not counted: {} (if the lot was sold and "
            "bought back, add @ PRICE, the price it was sold at, to the posting that gives it up).",
            "{} lot reductions without a price book a gain or a loss that is not counted: {} (where a lot was sold and "
            "bought back, add @ PRICE, the price it was sold at, to the posting that gives it up).",
        ),
        (
            by_kind["in_part"],
            "1 lot reduction without a price books a gain or a loss on a part of it that is not counted: {} (a price "
            "there would report all of it as sold: record the split or the move whole, any fraction included, then "
            "sell that part @ PRICE in an entry of its own).",
            "{} lot reductions without a price book a gain or a loss on a part of them that is not counted: {} (a "
            "price there would report all of them as sold: record the split or the move whole, any fraction included, "
            "then sell that part @ PRICE in an entry of its own).",
        ),
        (
            by_kind["distribution"],
            "1 distribution above the cost of its lot books a gain that is not counted: {} (add @ PRICE, the cash "
            "received per unit, to the posting that gives the lot up).",
            "{} distributions above the cost of their lots book a gain that is not counted: {} (add @ PRICE, the cash "
            "received per unit, to each posting that gives a lot up).",
        ),
        (
            bought,
            "1 lot reduction without a price books no gain and is not counted: {} (leave it as it is if it undoes "
            "a purchase; if it is a sale at cost, add its cost as @ PRICE).",
            "{} lot reductions without a price book no gain and are not counted: {} (leave those that undo a "
            "purchase as they are; add its cost as @ PRICE to each sale at cost).",
        ),
        (
            undone,
            "1 undone sale without a price is not taken back above: {} (add @ PRICE, the price it was sold at).",
            "{} undone sales without a price are not taken back above: {} (add @ PRICE, the price each was sold at).",
        ),
    ):
        if not places:
            continue
        # A sale booked across several lots is one entry: name its line once.
        where = ", ".join(dict.fromkeys(places))
        typer.echo("")
        typer.echo(one.format(where) if len(places) == 1 else several.format(len(places), where))


def _acquired(row: dict[str, Any]) -> str:
    """The acquisition date, then the lot's label when it has one, as `list transaction` spells it (w1/407).

    Two lots with the same cost and date, such as two grants vested on one
    day, are told apart only by their labels.
    """
    parts = [] if row["acquired"] is None else [str(row["acquired"])]
    if row.get("label") is not None:
        parts.append(beancount_string(str(row["label"])))
    return " ".join(parts)


def _held(row: dict[str, Any]) -> str:
    """Holding period as days with its one-year bucket; unknown when undated."""
    if row["held_days"] is None:
        return "unknown"
    unit = "day" if row["held_days"] == 1 else "days"
    return f"{row['held_days']} {unit} ({'long' if row['long_held'] else 'short'})"


@report_app.command("cash-flow", cls=SingleValueCommand)
def cash_flow(
    time: TimeOpt = None,
    account: CashFlowAccountOpt = None,
    from_date: CashFlowFromOpt = None,
    to_date: CashFlowToOpt = None,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Operating, investing, and financing flows."""
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "cash-flow",
        conversion=None,
        time=time,
        account=account,
        from_date=from_date,
        to_date=to_date,
        allow_errors=allow_errors,
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    no_cash = not data["cash_accounts"]
    if no_cash and not data.get("account_filter_empty"):
        # With no cash account no transaction is cash activity, so the empty
        # statement is not a quiet period: say why and how to fix it (w1/319).
        output.note(_no_cash_accounts_note(data))
    if csv_target is not None:
        _emit_csv("cash-flow", file, data, csv_target)
        return
    conversion = str(data["conversion"])
    _heading(
        "Cash Flow",
        data,
        convention="Row amounts are cash impact (positive for an inflow); "
        "opening/closing balances use Beancount signs (credits negative)",
    )
    precision = _precision(data)
    sections = data["sections"]
    activities = ("operating", "investing", "financing")
    if not no_cash and not any(sections[activity] for activity in activities):
        typer.echo("No cash flows in this period.")
    for activity in activities:
        rows = sections[activity]
        if not rows:
            continue
        typer.echo("")
        typer.echo(activity.title())
        output.table(
            ["ACCOUNT", "AMOUNT"],
            [[row["account"], _amounts(row["amounts"], conversion, precision)] for row in rows],
        )
    # Each total sums the printed lines above it, and the rounding line is what
    # takes the printed opening and net change to the printed closing (w1/358).
    totals = {
        activity: _footed(data["totals"][activity], [row["amounts"] for row in sections[activity]], precision)
        for activity in activities
    }
    net_change = _footed(data["net_change"], totals.values(), precision)
    residual = data.get("rounding_residual") or {}
    rounding = _footed(residual, [data["closing"], _negated(data["opening"]), _negated(net_change)], precision)
    typer.echo("")
    for activity in activities:
        if sections[activity]:
            typer.echo(f"  {f'Total {activity}:':<20} {_amounts(totals[activity], conversion, precision)}")
    typer.echo(f"  {'Net change in cash:':<20} {_amounts(net_change, conversion, precision)}")
    if residual or _nonzero(rounding):
        # Cost rounding the ledger's own tolerances accepted (w5/1071).
        typer.echo(f"  {'Rounding residual:':<20} {_amounts(rounding, conversion, precision)}")
    typer.echo(f"  {'Opening cash:':<20} {_amounts(data['opening'], conversion, precision)}")
    typer.echo(f"  {'Closing cash:':<20} {_amounts(data['closing'], conversion, precision)}")
    cash_accounts = [entry["account"] for entry in data["cash_accounts"]]
    if cash_accounts:
        typer.echo(f"\nCash accounts: {', '.join(cash_accounts)}")
    by_root = [
        row["account"]
        for activity in ("investing", "financing")
        for row in sections[activity]
        if row["role_source"] == "heuristic"
    ]
    if by_root:
        # Money clients owe reads as investing by its root, so the statement says
        # which rows no declaration put there, as the dashboard's does (w1/729).
        typer.echo(f"Non-operating rows placed by account root, not a declared cash-flow-role: {', '.join(by_root)}")
    for invalid in data["invalid_role_values"]:
        output.note(f"{invalid['account']}: unknown cash-flow-role value {invalid['value']!r}; using the default.")


_CASH_RULE = (
    'an Assets account named like Cash, Checking, Savings or Bank, or one whose open declares cash-flow-role: "cash"'
)


def _no_cash_accounts_note(data: dict[str, Any]) -> str:
    """Why an empty cash set leaves the statement empty, and the fix.

    `--account` narrows the cash set too, so under a filter the ledger may
    still have cash accounts: the note then names the filter, not the ledger.
    No `bea` command adds metadata to an existing open, so the fix is an edit.
    """
    if data.get("account_filter"):
        return (
            f"No cash account matches {_filter_text(data)}: a cash account is {_CASH_RULE}. "
            'Widen --account to keep one, or add cash-flow-role: "cash" under the open of each bank or wallet account.'
        )
    return (
        f"No account counts as cash: none is {_CASH_RULE}. "
        'Add cash-flow-role: "cash" under the open of each bank or wallet account, then run the report again.'
    )


@report_app.command("budget", cls=SingleValueCommand)
def budget(
    time: TimeOpt = None,
    account: AccountOpt = None,
    interval: IntervalOpt = ReportInterval.monthly,
    fmt: FormatOpt = None,
    output_file: OutputOpt = None,
    spreadsheet_safe: SpreadsheetSafeOpt = False,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Budget, actual, and variance per account and period.

    Budgets are Fava's `custom "budget"` directives. A currency with no budget
    shows "no budget" and no variance, never zero.
    """
    csv_target = _csv_output(fmt, output_file, spreadsheet_safe)
    file, data = _ask(
        "budget", conversion=None, time=time, account=account, interval=interval, allow_errors=allow_errors
    )
    if context.current().json_output:
        _emit_json(file, data)
        return
    for error in data["budget_errors"]:
        # The engine names the line, the account and what it refused.
        output.note(error)
    if csv_target is not None:
        _emit_csv("budget", file, data, csv_target)
        return
    _heading(
        "Budget",
        data,
        convention="Actual is spending for expenses and earnings for income (both positive); "
        "variance is actual minus budget, so a positive expense variance is overspending",
    )
    if not data["has_budgets"]:
        # An account the ledger opens, in its currency: the command is one
        # `bea add custom` accepts as written (w1/410), aimed at the ledger
        # this report read rather than whatever cwd discovery finds (w1/451).
        # With no expense account open yet, the `bea add open` it needs comes
        # first, or the budget would be refused (w1/466).
        example, bea = data["budget_example"], bea_command(Path(file))
        currency = example["currency"] or "CURRENCY"
        declare = shlex.join(
            ["add", "custom", "--date", str(example["date"]), "-t", "budget"]
            + ["-v", f"account:{example['account']}", "-v", "text:monthly", "-v", f"amount:300.00 {currency}"]
        )
        opening = example["open"]
        if opening is None:
            typer.echo(f"No budgets. Declare one with: {bea} {declare}")
        else:
            flags = ["add", "open", "--date", str(opening["date"]), "--account", opening["account"]]
            flags += ["--currency", opening["currency"]] if opening["currency"] else []
            typer.echo("No budgets, and no expense account is open yet. Open one, then declare a budget on it:")
            typer.echo(f"  {bea} {shlex.join(flags)}")
            typer.echo(f"  {bea} {declare}")
        if example["currency"] is None:
            typer.echo("Replace CURRENCY with the currency you spend in: this ledger names none yet.")
    precision = _precision(data)
    if not data["periods"]:
        typer.echo("No dated activity.")
    for period in data["periods"]:
        typer.echo(f"\n{period['begin']} through {period['end']}")
        if not period["rows"]:
            typer.echo("  Nothing budgeted or spent.")
            continue
        cells = []
        for row in period["rows"]:
            currency = row["currency"]

            def show(number: Any, currency: str = currency) -> str:
                return _money({"number": number, "currency": currency}, None, precision)

            if row["status"] == "covered":
                # Its budget is on an ancestor the filter leaves out (w1/318).
                budget_cell = f"in {row['covered_by']}"
            else:
                budget_cell = "no budget" if row["budget"] is None else show(row["budget"])
            cells.append(
                [
                    row["account"] + (" (unbudgeted)" if row["status"] == "unbudgeted" else ""),
                    budget_cell,
                    show(row["actual"]),
                    "—" if row["variance"] is None else show(row["variance"]),
                ]
            )
        output.table(["ACCOUNT", "BUDGET", "ACTUAL", "VARIANCE"], cells)


def balance(
    accounts: Annotated[list[str] | None, typer.Argument(help="Account substrings; case-insensitive")] = None,
    conversion: ConversionOpt = None,
    time: TimeOpt = None,
    allow_errors: AllowErrorsOpt = False,
) -> None:
    """Balances for matching accounts.

    With no filter, prints the trial balance.
    """
    file, data = _ask("balances", conversion=conversion, time=time, accounts=accounts, allow_errors=allow_errors)
    if context.current().json_output:
        _emit_json(file, data)
        return
    # `_heading` already said "No accounts match …" from `account_filter_empty`.
    _print_trial_balance(data)
