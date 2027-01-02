"""No-code CSV import: a column mapping plus optional pattern rules as an importer.

Lives in the engine because extraction builds Beancount entries. The frontend
keeps a stdlib-only twin for header inference and remembered mappings; this
copy is what bea-engine import runs. Beangulp stays optional (ADR012).
"""

from __future__ import annotations

import calendar
import csv
import functools
import hashlib
import io
import json
import re
import shlex
import time as host_time
import unicodedata
import warnings
from collections import Counter
from collections.abc import Callable, Collection, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, NamedTuple

from bea_engine.amounts import SYMBOL_CURRENCIES as _SYMBOL_CURRENCIES
from bea_engine.amounts import require_decimal_notation
from bea_engine.ledger.text import (
    bea_command,
    decode_error_message,
    is_commodity,
    parse_account,
    regex_reads_otherwise,
    require_commodity,
)
from bea_engine.protocol import UsageError

_MAPPING_FIELDS = frozenset(
    {
        "date",
        "amount",
        "payee",
        "payer",
        "narration",
        "id",
        "currency",
        "debit",
        "credit",
        "direction",
        "category",
        "status",
        "sign",
    }
)

#: Fields whose cell is a row's text. A spreadsheet's text guard, one leading
#: `'` (NatWest writes `'BRITISH GAS`), is no part of it: kept, it went into
#: every narration, and a rule anchored at `^BRITISH GAS` never matched (w1/577).
_GUARDED_TEXT_FIELDS = frozenset({"payee", "payer", "narration"})

_THOUSAND_SEPARATOR_FILLER = re.compile(r"[\s'\u2019]")
# Invisible in every viewer, and no part of a number: zero-width space, word
# joiner, and the zero-width no-break space (a stray byte-order mark).
_ZERO_WIDTH = re.compile("[\u200b\u2060\ufeff]")
_NON_FINITE_AMOUNT = re.compile(r"[+-]?(?:nan|inf(?:inity)?)\Z", re.IGNORECASE)


def _has_python_only_spelling(core: str) -> bool:
    """Whether bank amount text uses a spelling only Python reads.

    `Decimal`, `str.isdigit` and `\\d` also read `1_000`, Arabic-Indic and
    full-width digits, which neither Beancount's grammar nor Smart Import
    reads (w0/007): the same export booked different amounts through
    `bea import --csv` and Smart Import. `require_plain_decimal` already
    refuses these spellings for typed amounts; the CSV reader refuses them
    here, so such a cell neither votes on the column's convention nor books.
    """
    return "_" in core or any(char.isdigit() and not char.isascii() for char in core)


_EU_GROUPING = re.compile(r"\d{1,3}(?:\.\d{3})+")
# Two or more strictly valid dot groups: no decimal convention writes two
# decimal points, so the cell can only be dot-grouped thousands (w5/753). The
# first group is never zero-led, as with comma grouping; `0.000.000` stays
# refused, and `--csv decimal=comma` reads it as zero.
_DOT_GROUPING_TWO = re.compile(r"[1-9]\d{0,2}(?:\.\d{3}){2,}")
# One dot and a three-digit tail: dot-grouped thousands or three decimals,
# genuinely ambiguous until the column or a currency decides (w5/753).
_DOT_THREE_TAIL = re.compile(r"\d+\.\d{3}")
# One comma followed by any digit count but three: never a thousands group
# (`-0,5`, `-0,50`, `-0,1234`), so it can only be a decimal comma.
_COMMA_DECIMAL_TAIL = re.compile(r"\A[^,]*,(?:\d{1,2}|\d{4,})\Z")
# The comma groupings point-decimal exports use: 1,234,567 and Indian 12,34,567.
# A first group is never zero-led: `0,125` is not grouping in any convention.
_COMMA_GROUPING = re.compile(r"[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3}")
# One comma and exactly three digits after it: a thousands group only when the
# whole part is a valid first group, so `0,125` and `1613,030` are decimals.
_SINGLE_COMMA_THREE = re.compile(r"\d+,\d{3}")
# Direction words a `direction=` column may hold, case-insensitive, as money
# out and money in (w5/755): English full words and abbreviations, ING's Dutch
# Af/Bij, Wise's OUT/IN, Alipay's and WeChat Pay's 支出/收入 (w1/623), and the
# German Soll/Haben the cooperative banks' (Volksbank, Raiffeisenbank) export
# marks S/H (w1/624).
_DIRECTION_PAIRS = (
    ("DEBIT", "CREDIT"),
    ("D", "C"),
    ("Dr", "Cr"),
    ("Af", "Bij"),
    ("OUT", "IN"),
    ("支出", "收入"),
    ("Soll", "Haben"),
    ("S", "H"),
)
_DEBIT_WORDS = frozenset(out.casefold() for out, _ in _DIRECTION_PAIRS)
_CREDIT_WORDS = frozenset(into.casefold() for _, into in _DIRECTION_PAIRS)
_DIRECTION_WORDS = _DEBIT_WORDS | _CREDIT_WORDS
# The accepted words, as the refusals list them.
_DIRECTION_WORD_LIST = ", ".join(map("/".join, _DIRECTION_PAIRS))
# Full words unambiguous enough to indict a column whatever its header.
_FULL_DIRECTION_WORDS = frozenset({"debit", "credit", "支出", "收入", "soll", "haben"})
# Words for a row whose money can have moved, though the export gives it no
# direction, each with the words its export writes for money out and in: Wise's
# NEUTRAL (a conversion between own balances), Alipay's 不计收支 (a transfer to
# a fund, a repayment, a refund) and WeChat Pay's `/` (a top-up, a withdrawal).
# Left out, such a row would be a loss nobody sees, so `direction=` refuses it.
_UNDIRECTED_WORDS = {"neutral": ("OUT", "IN"), "不计收支": ("支出", "收入"), "/": ("支出", "收入")}
# Words for a row that moved no money: PayPal's Memo (an invoice sent, an
# authorization). `direction=` leaves it out and names it (w1/759).
_NO_MONEY_WORDS = frozenset({"memo"})
# Beside direction words, all of these leave the column a direction column.
_NEUTRAL_DIRECTION_WORDS = _NO_MONEY_WORDS.union(_UNDIRECTED_WORDS)
_DIRECTION_COLUMN_WORDS = _DIRECTION_WORDS | _NEUTRAL_DIRECTION_WORDS
# Headers (alphanumerics only, casefolded) that name a direction column.
_DIRECTION_HEADERS = frozenset(
    {
        "type",
        "transactiontype",
        "direction",
        "debitcredit",
        "drcr",
        "dc",
        "afbij",
        "收支",
        "sollhaben",
        "sh",
        "sollhabenkennzeichen",
        "balanceimpact",
    }
)
# PayPal's header says what a Memo under it means: no direction word has to
# stand beside it.
_BALANCE_IMPACT_HEADER = "balanceimpact"
# ISO 4217 commodities with no minor unit: a three-decimal reading in one of
# these is almost certainly dot-grouped thousands instead (w5/753).
_ZERO_DECIMAL_CURRENCIES = frozenset(
    {
        "BIF",
        "CLP",
        "DJF",
        "GNF",
        "ISK",
        "JPY",
        "KMF",
        "KRW",
        "PYG",
        "RWF",
        "UGX",
        "UYI",
        "VND",
        "VUV",
        "XAF",
        "XOF",
        "XPF",
    }
)
# ISO 4217 commodities whose minor unit is a thousandth: a statement prints 711.667 KWD.
_THREE_DECIMAL_CURRENCIES = frozenset({"BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"})
_ACCEPTED_AMOUNTS = (
    "Accepted: plain decimals (1000.50), a currency symbol ($, €) or ISO 4217 code (EUR, PLN) "
    "on either side, thousands separators, (parentheses) or trailing-minus negatives; comma "
    "decimals like 1.000,00 only when the whole column uses them."
)


def _is_currency_symbol(text: str) -> bool:
    return len(text) == 1 and unicodedata.category(text) == "Sc"


# A whole run of letters at either end of an amount cell. mBank writes
# `-1 234,56 PLN`: an ISO 4217 code there is read like a symbol, stripped to
# parse and checked against the row's commodity (w1/582); any other word
# (`zł`, `abc`) stays and the cell is refused naming it.
_LEADING_WORD = re.compile(r"\A[^\W\d_]+")
_TRAILING_WORD = re.compile(r"[^\W\d_]+\Z")
# What an amount cell may say its currency with: a code, or one character.
_CELL_MARK = re.compile(r"[^\W\d_]+|\S")


def _cell_symbol_currencies(value: str) -> list[tuple[str, tuple[str, ...]]]:
    """Every distinct recognized symbol or code in an amount cell, in order, with the commodities it names.

    A cell is written by the bank, and `4,50 €` says euros no matter what the
    mapping or the ledger says. The symbol is still stripped before parsing —
    the number is the number — but it is no longer thrown away unread: a symbol
    that contradicts the currency the row would be posted in is a refusal, not a
    relabelling of the money. All of them are read, since `-£4.50€` agrees with
    GBP only if the second symbol is ignored (w5/927). An ISO 4217 code
    (`-1 234,56 PLN`) names itself (w1/582).
    """
    found: dict[str, tuple[str, ...]] = {}
    for mark in _CELL_MARK.findall(value):
        currencies = (mark,) if mark in _iso_currencies() else _SYMBOL_CURRENCIES.get(mark)
        if currencies is not None:
            found.setdefault(mark, currencies)
    return list(found.items())


_CURRENCIES_PATH = Path(__file__).with_name("setup_currencies.json")
_PARENTHESIZED = re.compile(r"\(\s*([^()\s]+)\s*\)")


@functools.cache
def _iso_currencies() -> frozenset[str]:
    """The active ISO 4217 codes, as `bea init --currency` reads them."""
    return frozenset(json.loads(_CURRENCIES_PATH.read_text(encoding="utf-8"))["supportedCurrencies"])


def _header_currency(header: str, known: Collection[str]) -> tuple[str, tuple[str, ...]] | None:
    """The code or symbol an amount column's header names, with its commodities, or None.

    Several exports state the currency once, in the header, not in each cell:
    N26 heads it `Amount (EUR)`, Apple Card `Amount (USD)`, German banks
    `Betrag (EUR)`. Unread, every euro row was booked in the ledger's
    operating currency (w1/559). The whole header (`EUR`), a part in
    parentheses, or a final word (`Amount EUR`) counts when it is an ISO 4217
    code or a commodity the ledger knows, so `Amount (net)` names none. A
    symbol counts as it does in a cell: DKB heads its amounts `Betrag (€)`,
    `£` names any of its five commodities, and `$` and `¥` name none (w1/566).
    """
    text = header.strip()
    words = text.split()
    for candidate in [text, *_PARENTHESIZED.findall(text), *(words[-1:] if len(words) > 1 else [])]:
        if candidate in _iso_currencies() or candidate in known:
            return candidate, (candidate,)
        if (currencies := _SYMBOL_CURRENCIES.get(candidate)) is not None:
            return candidate, currencies
    return None


#: Words by which a header says that its column holds currencies: the names the
#: frontend reads `currency=` from (`cli.csv_mapper._HEADER_SYNONYMS`), folded
#: as `_header_words` folds them. A test keeps the two equal (w1/757).
_CURRENCY_WORDS = frozenset(
    {
        "currency",
        "ccy",
        "wahrung",
        "waehrung",
        "moneda",
        "divisa",
        "devise",
        "monnaie",
        "munt",
        "moeda",
        "mena",
        "валюта",
        "通貨",
        "货币",
        "币种",
        "통화",
        "ارز",
    }
)
#: What a header says of money other than the amount a row settles in: Monzo's
#: `Local currency`, N26's `Original Currency`, a `Fee Currency`.
_OTHER_MONEY = re.compile(r"orig|foreign|fremd|local|lokal|converted|merchant|fee")


def _header_words(header: str) -> set[str]:
    """A header's words without case, accents or `_`: `customer_facing_currency` has three."""
    plain = "".join(
        char for char in unicodedata.normalize("NFKD", header.casefold()) if not unicodedata.combining(char)
    )
    return set(re.findall(r"[^\W_]+", unicodedata.normalize("NFC", plain)))


def _sampled(values: Sequence[object], limit: int) -> str:
    return ", ".join(map(str, values[:limit])) + (", …" if len(values) > limit else "")


def _or_listing(currencies: Sequence[str]) -> str:
    """`GBP or GIP`, `GBP, GIP, FKP, SHP, or EGP`: the commodities a symbol may mean."""
    if len(currencies) <= 2:
        return " or ".join(currencies)
    return f"{', '.join(currencies[:-1])}, or {currencies[-1]}"


def _negated(number: Decimal) -> Decimal:
    """The same amount with the opposite sign, and not one digit different.

    Unary minus is arithmetic: it applies the active decimal context and
    rounds to its precision, 28 significant digits by default. A bank amount
    is parsed exactly from its source text, so negating it — for parentheses,
    a trailing minus, a debit column, `sign=ledger`, or the generated
    counterposting — silently rewrote a wider value before it was written to
    the ledger, where `check` then confirmed the rounded figure as valid.

    `copy_negate` flips the sign and copies the coefficient untouched.
    """
    return number.copy_negate()


def _split_amount_sign(value: str) -> tuple[str, str, int]:
    """Split the sign, currency symbols or ISO codes, and parentheses off an amount cell.

    Returns the leading +/- sign (kept for Decimal), the bare core, and how
    many parentheses/trailing-minus negations the cell carries. The sign and
    the parentheses are read on either side of a leading symbol or code, so
    the grouping checks always see an unsigned core.

    The typographic minus (U+2212) some bank and spreadsheet exports write is
    read as `-` wherever it stands: on screen the two are the same sign.
    """
    text = _ZERO_WIDTH.sub("", value).replace("\u2212", "-").strip()
    negations = 0
    if len(text) >= 2 and text.startswith("(") and text.endswith(")"):
        negations += 1
        text = text[1:-1]
    text = text.strip()
    sign = ""
    if text[:1] in ("+", "-"):
        sign, text = text[0], text[1:]
    trailing_minus_seen = False
    # At most two currency symbols or codes plus a trailing minus, then a quiet pass.
    for _ in range(4):
        text = text.strip()
        if not text:
            break
        if _is_currency_symbol(text[:1]):
            text = text[1:]
        elif _is_currency_symbol(text[-1:]):
            text = text[:-1]
        elif (word := _LEADING_WORD.search(text)) is not None and word[0] in _iso_currencies():
            text = text[word.end() :]
        elif (word := _TRAILING_WORD.search(text)) is not None and word[0] in _iso_currencies():
            text = text[: word.start()]
        elif text.endswith("-") and not trailing_minus_seen:
            trailing_minus_seen = True
            negations += 1
            text = text[:-1]
        else:
            break
    text = text.strip()
    # A symbol written first hides what follows it from the checks above:
    # `$(1,234.56)` and `$-1,234.56` carry their negative marker after it.
    if len(text) >= 2 and text.startswith("(") and text.endswith(")"):
        negations += 1
        text = text[1:-1].strip()
    if not sign and text[:1] in ("+", "-"):
        # A second sign (`-$-5`) stays on the core, where it is refused.
        sign, text = text[0], text[1:]
    return sign, text.strip(), negations


def _is_amount_spelling(core: str) -> bool:
    """Whether the core parses as a number under either decimal convention.

    Only a complete spelling votes below: `oops.1,00` has EU-shaped
    separators but is not a number under any convention, so it must not vote.
    Counting it indicted the whole column as mixing conventions instead of
    refusing the one cell with "cannot parse amount" (the Smart Import
    dashboard port guards its vote the same way).
    """
    text = core.strip()
    if _has_python_only_spelling(text):
        return False
    if text[:1] in ("+", "-"):
        # A second sign (`-$-5`) stays on the core after the split; the sign
        # carries no convention information, and the cell is refused later.
        text = text[1:]
    try:
        _comma_decimal_to_point("", "", "", text)
        return True
    except UsageError:
        pass
    whole = text.partition(".")[0]
    if "," in whole and not _COMMA_GROUPING.fullmatch(whole):
        return False
    if "," in text.partition(".")[2]:
        return False
    try:
        Decimal(require_decimal_notation(text.replace(",", "")))
    except (InvalidOperation, ValueError):
        return False
    return True


def _separator_vote(core: str) -> str | None:
    """Vote on a cell's decimal convention: 'us', 'eu', 'eu-weak', or None.

    The grouping fillers the parser removes (spaces, apostrophes) are removed
    first, so `1 234,567` votes as `1234,567` does: otherwise the vote saw one
    shape and the parse another, and the column fell back to point decimals
    and was refused (w5/906).
    """
    core = _THOUSAND_SEPARATOR_FILLER.sub("", core)
    if not _is_amount_spelling(core):
        return None
    if "." in core and "," in core:
        return "eu" if core.rfind(",") > core.rfind(".") else "us"
    if _COMMA_DECIMAL_TAIL.match(core):
        return "eu-weak"
    if _SINGLE_COMMA_THREE.fullmatch(core) and not _COMMA_GROUPING.fullmatch(core):
        # `0,125` or `1613,030`: three decimals that no grouping can explain,
        # so the cell proves comma decimals as firmly as `1.613,030` does.
        return "eu"
    if _DOT_GROUPING_TWO.fullmatch(core):
        # `1.650.000`: two decimal points no convention writes, so the cell
        # proves dot grouping as firmly as `1.650.000,00` does.
        return "eu"
    return None


def _resolve_decimal_comma(cells: list[tuple[int, str]]) -> bool:
    """Decide from every amount cell whether the column uses comma decimals.

    Refuses columns that mix point and comma decimals — no row may resolve
    the ambiguity alone. Cells arrive keyed by the preview's row number, so
    the refusal names rows the same way the rest of the command does.
    """
    first_us: tuple[int, str] | None = None
    first_eu: tuple[int, str] | None = None
    only_weak_eu = False
    for row_number, value in cells:
        if not value.strip():
            continue
        _sign, core, _negations = _split_amount_sign(value)
        vote = _separator_vote(core)
        if vote == "us" and first_us is None:
            first_us = (row_number, value.strip())
        elif vote == "eu" and first_eu is None:
            first_eu = (row_number, value.strip())
        elif vote == "eu-weak":
            only_weak_eu = True
        if first_us is not None and first_eu is not None:
            earlier, later = (first_us, "point decimals"), (first_eu, "comma decimals")
            if earlier[0][0] > later[0][0]:
                earlier, later = later, earlier
            (early_row, early_cell), early_kind = earlier
            (late_row, late_cell), late_kind = later
            raise UsageError(
                f"The amount columns mix decimal conventions: row {early_row} uses {early_kind} "
                f"({early_cell!r}) but row {late_row} uses {late_kind} ({late_cell!r}). "
                "Use one convention per column."
            )
    if first_eu is not None:
        return True
    return first_us is None and only_weak_eu


def _dot_ambiguous_example(values: list[str]) -> str | None:
    """First cell that reads as dot-grouped thousands or decimals, if the column decides nothing.

    A comma anywhere, or a cell proving either convention, settles the
    column; otherwise a `\\d+\\.\\d{3}` cell is genuinely ambiguous. The vote
    stays strict (only provable grouping changes a reading) while the note
    stays loose (anything suspicious raises an eyebrow).
    """
    example: str | None = None
    for value in values:
        if not value.strip():
            continue
        _sign, core, _negations = _split_amount_sign(value)
        if "," in core or _separator_vote(core) is not None:
            return None
        if example is None and _DOT_THREE_TAIL.fullmatch(core):
            example = value.strip()
    return example


def _dot_ambiguity_note(examples: list[tuple[str, str]], currency: str) -> str:
    """Why a dot-only column's decimal reading is suspect in a zero-decimal currency."""
    if len(examples) == 1:
        header, example = examples[0]
        sign, core, negations = _split_amount_sign(example)
        point = Decimal(f"{sign}{core}")
        if negations:
            point = _negated(point)
        grouped = int(core.replace(".", ""))
        if point.is_signed():
            grouped = -grouped
        return (
            f"Column {header!r} reads {example!r} as {point} {currency}, but {currency} has no minor "
            f"unit and the dots likely group thousands ({grouped}). Pass --csv decimal=comma if these "
            "are whole amounts."
        )
    cells = ", ".join(f"{header} ({example})" for header, example in examples)
    return (
        f"Columns {cells} read as decimals, but {currency} has no minor unit and the dots likely "
        "group thousands. Pass --csv decimal=comma if these are whole amounts."
    )


def _at(row_number: int, line: int) -> str:
    """How every CSV diagnostic names one record.

    One row vocabulary for the whole command. `Row` is the preview's `ROW`
    column — data rows, 1-based, blank rows not counted — so "fix row N" sends
    the reader to the record the preview table shows. The physical file line
    rides along in parentheses, labelled, because it is what helps when hand-
    editing the CSV.

    These used to be the same word for two different numbers: the errors
    reconstructed the file line and called it `Row`, so `Row 5` in an error and
    `Row 5` in the table were different records, and the gap grew with every
    blank row above the failure.
    """
    return f"Row {row_number} (line {line})"


def _stray_word(value: str) -> str | None:
    """The word that alone keeps an amount cell from reading: `zł` in `-12,50 zł`, which is no ISO 4217 code."""
    _sign, core, _negations = _split_amount_sign(value)
    for word in (_LEADING_WORD.search(core), _TRAILING_WORD.search(core)):
        if word is not None:
            _sign, rest, _negations = _split_amount_sign(core[: word.start()] + core[word.end() :])
            if rest and _is_amount_spelling(_THOUSAND_SEPARATOR_FILLER.sub("", rest)):
                return word[0]
    return None


def _unparseable_amount(where: str, column: str, value: str) -> UsageError:
    word = _stray_word(value)
    named = f": {word!r} is not an ISO 4217 currency code" if word is not None else ""
    return UsageError(f"{where}: cannot parse amount {value!r} in column {column!r}{named}. {_ACCEPTED_AMOUNTS}")


#: Words a header names one side of a split money column by, as the
#: frontend's `cli.csv_mapper.MONEY_SIDE_WORDS`; a test keeps the two equal.
MONEY_SIDE_WORDS = {
    "debit": ("debit", "debits", "withdrawal", "withdrawals", "money out", "paid out"),
    "credit": ("credit", "credits", "deposit", "deposits", "money in", "paid in"),
}


def _money_side(header: str) -> str | None:
    """`debit` or `credit` when a header names that side of a split money column, as a whole word.

    `Debit/Credit` names both and says a row's direction, so it is neither.
    """
    words = f" {' '.join(re.findall(r'[^\W_]+', header.casefold()))} "
    sides = [side for side, names in MONEY_SIDE_WORDS.items() if any(f" {name} " in words for name in names)]
    return sides[0] if len(sides) == 1 else None


def _empty_amount(where: str, column: str, row: dict[str, str], columns: dict[str, str]) -> UsageError:
    """Refuse a row whose single amount cell is empty, with the two ways past it.

    An empty cell holds no number to misspell, so the spellings list only sent
    people hunting for a format problem: a bank's `Beginning balance as of …`
    row carries its figure in the running-balance column (w1/543). The row is
    still refused rather than left out, because an `amount=` pointed at the
    wrong column would otherwise drop real transactions without a word.

    A row whose figure sits under a column named for money out or in has a
    split pair, not a second amount: `amount=Debit Amount` on a Lloyds
    export booked every purchase as money in until a salary row stopped it,
    so the refusal names the `debit=`/`credit=` pair instead (w1/572).
    """
    summary = _row_summary(row, columns)
    filled = [
        header for header, cell in row.items() if header != column and cell.strip() and _money_side(header) is not None
    ]
    if not filled:
        return UsageError(
            f"{where}: column {column!r} is empty ({summary}), so there is nothing to book. If this line is not a "
            "transaction, such as a statement's beginning-balance line, delete it from the file and import again; "
            "if the row's amount is in another column, map that column with amount= in --csv. Nothing was written."
        )
    debits = [header for header in row if _money_side(header) == "debit"]
    credits = [header for header in row if _money_side(header) == "credit"]
    remedy = (
        f"map {debits[0]!r} with debit= and {credits[0]!r} with credit= in --csv, in place of amount="
        if len(debits) == 1 and len(credits) == 1
        else "map them with debit= and credit= in --csv, in place of amount="
    )
    return UsageError(
        f"{where}: column {column!r} is empty ({summary}), but {filled[0]!r} holds {row[filled[0]].strip()!r}. "
        f"Money out and in are separate columns in this file, so {remedy}. Nothing was written."
    )


def _comma_decimal_to_point(where: str, column: str, value: str, text: str) -> str:
    whole, comma, fraction = text.partition(",")
    if "," in fraction:
        raise _unparseable_amount(where, column, value)
    if "." in whole:
        if not _EU_GROUPING.fullmatch(whole):
            raise _unparseable_amount(where, column, value)
        whole = whole.replace(".", "")
    elif whole and not whole.isdigit():
        raise _unparseable_amount(where, column, value)
    if comma and (not fraction or not fraction.isdigit()):
        raise _unparseable_amount(where, column, value)
    return f"{whole or '0'}.{fraction}" if comma else whole


def _parse_amount_cell(where: str, column: str, value: str, *, decimal_comma: bool) -> Decimal:
    """Parse one bank amount cell under the column's resolved convention."""
    sign, core, negations = _split_amount_sign(value)
    if negations > 1 or (negations and (sign == "-" or core.startswith("-"))):
        # `(-5.00)`, `-5.00-` or `(5.00-)` marks one amount negative twice.
        # Cancelling the two would book a payment as money in: refuse it.
        raise UsageError(
            f"{where}: amount {value!r} in column {column!r} is marked negative twice (more than one of a "
            "minus sign, parentheses, and a trailing minus); keep one negative marker."
        )
    if _has_python_only_spelling(core):
        raise _unparseable_amount(where, column, value)
    if _NON_FINITE_AMOUNT.fullmatch(core):
        raise UsageError(f"{where}: amount {value!r} in column {column!r} is not a finite number.")
    text = _THOUSAND_SEPARATOR_FILLER.sub("", core)
    if decimal_comma:
        text = _comma_decimal_to_point(where, column, value, text)
    else:
        # Commas are only stripped once they are proven to be grouping: a
        # comma that is not a well-formed group (`0,5` in a point column) is
        # a decimal mark, and deleting it would multiply the amount.
        whole = text.partition(".")[0]
        if "," in whole and not _COMMA_GROUPING.fullmatch(whole):
            raise _unparseable_amount(where, column, value)
        if "," in text.partition(".")[2]:
            raise _unparseable_amount(where, column, value)
        text = text.replace(",", "")
    try:
        number = Decimal(require_decimal_notation(sign + text))
    except ValueError as exc:
        raise UsageError(f"{where}, column {column!r}: {exc}") from None
    except InvalidOperation:
        raise _unparseable_amount(where, column, value) from None
    return _negated(number) if negations else number


def _directed_number(number: Decimal, cell: str, where: str, column: str) -> Decimal:
    """The signed amount of a row whose direction a word column decides.

    As with the debit/credit pair, the column decides the direction and the
    cell supplies only the magnitude: `4.50` under DEBIT posts `-4.50`
    however the bank signed the cell.
    """
    word = cell.strip().casefold()
    if word in _DEBIT_WORDS:
        return _negated(number.copy_abs())
    if word in _CREDIT_WORDS:
        return number.copy_abs()
    if not word:
        raise UsageError(
            f"{where}: empty direction in column {column!r}; every row needs one of {_DIRECTION_WORD_LIST}."
        )
    raise UsageError(
        f"{where}: unknown direction {cell.strip()!r} in column {column!r}; use one of {_DIRECTION_WORD_LIST}."
    )


def moves_no_money(value: str | None) -> bool:
    """Whether a `direction=` cell says that the row moved no money: PayPal's `Memo`."""
    return (value or "").strip().casefold() in _NO_MONEY_WORDS


def _blank_headed_cells(
    source: Path, lines: Collection[int], *, skip: int, delimiter: str, encoding: str
) -> tuple[int, dict[int, list[str]]]:
    """The `skip=` that passes the header row, and each blank-headed column's cells by position from 1.

    A blank header names no column a `--csv` mapping can reach, and two of
    them share one name, so a row keyed by name holds only the last one's
    cell. Read by position instead, in the data rows starting on `lines`:
    the rows the import reads (w1/625).
    """
    with open(source, encoding=_read_codec(encoding), newline="") as stream:
        reader = csv.reader(stream, delimiter=delimiter, strict=True)
        # `open_records`' reading: `skip` records, then any blank lines.
        consumed = 0
        record = next(reader, None)
        while record is not None and (consumed < skip or not any(cell.strip() for cell in record)):
            consumed += 1
            record = next(reader, None)
        blank = [index for index, cell in enumerate(record or []) if not _normalize_header(cell)]
        cells: dict[int, list[str]] = {index + 1: [] for index in blank}
        start = reader.line_num + 1
        for record in reader:
            if start in lines:
                for index in blank:
                    cells[index + 1].append(record[index] if index < len(record) else "")
            start = reader.line_num + 1
    return consumed + 1, cells


@dataclass(frozen=True)
class CsvMapping:
    """A parsed `--csv` mapping: CSV column names per ledger field."""

    columns: dict[str, str]
    sign: str = "bank"

    def column(self, name: str) -> str | None:
        return self.columns.get(name)


# In a double-quoted TOML string a backslash starts a TOML escape, so the regex
# `\b` arrives as a backspace. Both rule errors that this causes name the way out.
_LITERAL_STRING_HINT = (
    "TOML reads a backslash in a double-quoted string as its own escape; write the regex in single quotes "
    "(match = '\\bshell\\b') or double each backslash (\"\\\\bshell\\\\b\")."
)

# The spellings of "match every row" a rules file may use on purpose.
_EXPLICIT_CATCH_ALL = frozenset({".*", "^.*", ".*$", "^.*$"})

# Optional attribution a rule copies onto the rows it matches: the suite's
# client/project keys (docs/adrs/ADR025-skills-business-books.md).
RULE_META_KEYS = ("client", "project")


#: A pattern part by part, each with the count that follows a `.`, which belongs to it.
_PATTERN_PART = re.compile(
    r"""\\.                                              # a backslash and what it changes
      | \[ \^? \]? (?: \\. | [^\]\\] )* \]                  # a set
      | \. (?: (?: [*+?] | \{\d*,?\d*\} ) [+?]? )?          # any character
      | (?: [*+?] | \{ (?: \d+ (?:,\d*)? | ,\d* ) \} ) [+?]?   # a count
      | \(\? | .""",
    re.VERBOSE | re.DOTALL,
)

#: What a rule reads in a character that a name holds as itself, for a person who knows no regular expressions.
_READ_AS = {
    "*": "`*` repeats the character before it or leaves it out",
    "+": "`+` repeats the character before it",
    "?": "`?` makes the character before it optional",
    "^": "`^` stands for the start of the text",
    "$": "`$` stands for the end of the text",
    "|": "`|` separates alternatives",
    "(": "`(` and `)` only group what is between them",
    "\\": "`\\` changes what the character after it means",
}

#: How many rules get a note of their own; the rest of a file written without backslashes share one.
_MISREAD_NOTES = 5


def _control_character(text: str) -> str | None:
    return next((character for character in text if character < " " or character == "\x7f"), None)


def _special(part: str) -> str | None:
    """The character that gives a pattern part a meaning of its own, or None for plain text."""
    if part == "{":
        return None
    return "(" if part[0] == ")" else part[0] if part[0] in "\\.[{(*+?^$|" else None


def _misreadable(text: str) -> list[tuple[str, str]]:
    """The special characters of a text that may keep it from matching itself, each with its part of the pattern.

    `.` is none of them: it matches any character, its own included.
    """
    parts = ((_special(part), part) for part in _PATTERN_PART.findall(text))
    return [(special, part) for special, part in parts if special is not None and special != "."]


def _as_text(text: str, kept: str = "") -> str:
    """The pattern that matches `text` itself, but for the parts whose special character is in `kept`.

    `re.escape` puts a backslash before a space, `&`, `#` and `-` too, which no rule needs.
    """
    written = []
    for part in _PATTERN_PART.findall(text):
        special = _special(part)
        if special is None or special not in kept:
            part = re.sub(r"[\\.^$*+?{\[()|]", r"\\\g<0>", part)
        written.append(part)
    return "".join(written)


def _like(name: str) -> str:
    """The pattern for a name and what a person takes for it: any character for a `.`, and ETRADE for `E*TRADE`."""
    return re.sub(r"(?<=\w)( *)\\[*+?|](?= *\w)", r"\1\\W*", _as_text(name, "."))


def _toml_string(text: str) -> str:
    """`text` as TOML reads it back: in single quotes, where a backslash is one, unless they cannot hold it."""
    if "'" not in text and text.isprintable():
        return f"'{text}'"
    return '"' + "".join(map(_toml_character, text)) + '"'


def _toml_character(character: str) -> str:
    if character in '"\\':
        return "\\" + character
    if character.isprintable():
        return character
    return f"\\u{ord(character):04x}" if ord(character) < 0x10000 else f"\\U{ord(character):08x}"


def label_hint(labels: Sequence[str], notes: Sequence[str]) -> str:
    """How a rule spells the first label that it would read otherwise as it stands, unless a note says so already.

    A rule of just `Health (Fitness)`, the label a note told people to write
    a rule for, never matched it (w1/784).
    """
    for label in labels:
        if _misreadable(label) and _control_character(label) is None:
            match = f"match = {_toml_string(_as_text(label))}"
            return "" if any(match in note for note in notes) else f" (a rule for {label!r} needs {match})"
    return ""


def _name_hint(match: str, error: re.error) -> str:
    """What to write if an invalid pattern was a name; of a list, only the alternatives that are no pattern change.

    Nothing for one with a backslash that means something: its author writes patterns.
    """
    if "\\" in match and not error.msg.startswith("bad escape"):
        return ""
    spelled = "|".join(text if _pattern(text) is not None else _as_text(text) for text in match.split("|"))
    expression = _pattern(spelled)
    if spelled == match or expression is None or expression.search("") is not None:
        return ""
    return f" For a name with such characters in it, write match = {_toml_string(spelled)}."


def _rule_meta(index: int, raw: dict[str, Any]) -> tuple[tuple[str, str], ...]:
    """A rule's `client`/`project` values, validated like the text they become."""
    pairs: list[tuple[str, str]] = []
    for key in RULE_META_KEYS:
        if key not in raw:
            continue
        value = raw[key]
        if not isinstance(value, str) or not value.strip():
            raise UsageError(f"Rule {index + 1} {key} must be a non-empty string; got {value!r}.")
        control = _control_character(value)
        if control is not None:
            raise UsageError(f"Rule {index + 1} {key} {value!r} contains the control character {control!r}.")
        pairs.append((key, unicodedata.normalize("NFC", value.strip())))
    return tuple(pairs)


@dataclass(frozen=True)
class CsvRule:
    """One categorization rule: the first matching pattern wins. `number` is its place in the file, from 1."""

    number: int
    pattern: str
    account: str
    expression: re.Pattern[str] = field(compare=False)
    meta: tuple[tuple[str, str], ...] = ()

    @staticmethod
    def compile(index: int, raw: Any, roots: Collection[str] | None = None) -> CsvRule:
        match = raw.get("match") if isinstance(raw, dict) else None
        account = raw.get("account") if isinstance(raw, dict) else None
        if not isinstance(match, str) or not isinstance(account, str):
            raise UsageError(f'Rule {index + 1} must be {{ match = "<regex>", account = "..." }}; got {raw!r}.')
        # `"\bshell\b"` parses to backspaces and `"\t"` to a tab: a pattern no
        # bank text can match, so every row would fall through to the default
        # account with nothing said.
        control = _control_character(match)
        if control is not None:
            raise UsageError(
                f"Rule {index + 1} match {match!r} contains the control character {control!r}, "
                f"so it can never match. {_LITERAL_STRING_HINT}"
            )
        if not match.strip():
            raise UsageError(f"Rule {index + 1} has an empty match; write a regex, or .* for a catch-all.")
        # Before the compile, which would only warn and then match something
        # else: Python reads `[[:alpha:]]` as a set of characters (w5/427).
        otherwise = regex_reads_otherwise(unicodedata.normalize("NFC", match), re.IGNORECASE)
        if otherwise is not None:
            raise UsageError(f"Rule {index + 1} match {match!r}: {otherwise}.")
        try:
            expression = _compiled(match)
        except re.error as exc:
            raise UsageError(
                f"Rule {index + 1} has an invalid regex {match!r}: {exc}.{_name_hint(match, exc)}"
            ) from exc
        # A pattern that matches empty text (`a|b|`, `(x)?`, `y*`) matches every
        # row, so a typo would silently categorize all of them. Only the
        # documented spelling of a catch-all may do that.
        if expression.search("") is not None and match.strip() not in _EXPLICIT_CATCH_ALL:
            raise UsageError(
                f"Rule {index + 1} pattern {match!r} matches empty text, so it would categorize every row; "
                "drop the empty alternative (such as a trailing |), or write .* for an explicit catch-all."
            )
        # A rule naming an unopenable account used to surface as every matching
        # row being "not open" — a name no `open` directive can ever create.
        # Refuse it here, where the rule number says which line to fix.
        from bea_engine.ledger.text import parse_account

        try:
            account = parse_account(account, roots)
        except UsageError as exc:
            raise UsageError(f"Rule {index + 1}: {exc}") from None
        return CsvRule(
            number=index + 1, pattern=match, account=account, expression=expression, meta=_rule_meta(index, raw)
        )

    def writes_as(self, other: CsvRule) -> bool:
        """Whether a row either rule takes is written the same."""
        return (self.account, self.meta) == (other.account, other.meta)


@dataclass(frozen=True)
class RuledRow:
    """A row as the rules met it: its number in the preview, the texts they read, which took it, and where it goes."""

    number: int
    texts: tuple[str, ...]
    rule: CsvRule | None
    account: str
    flag: str

    def goes_as(self, rule: CsvRule) -> bool:
        """Whether the row is written as `rule` would write it already."""
        if self.rule is not None:
            return self.rule.writes_as(rule)
        return (self.account, self.flag, ()) == (rule.account, "*", rule.meta)


def split_spec(spec: str) -> list[str]:
    """`--csv`'s comma-separated parts, a double-quoted stretch kept whole.

    A bank header such as `Amount (USD, net)` holds a comma, and splitting on
    every one left no way to name it: `amount="Amount (USD, net)"` failed as
    `Bad --csv mapping ' net)"'` (w5/428). The quotes stay in the part, for
    `spec_value` to take off. Inside a quoted stretch two quotes in a row are one literal quote,
    as in CSV: a header `Memo "` is written with the whole value quoted and the
    quote doubled (w5/967).
    """
    parts: list[str] = []
    current: list[str] = []
    quoted = False
    characters = iter(enumerate(spec))
    for position, character in characters:
        if character == '"':
            if quoted and spec[position + 1 : position + 2] == '"':
                # A doubled quote inside a quoted stretch is a literal quote,
                # CSV's own convention, for a header such as `Memo "` (w5/967).
                current.append(character)
                current.append(next(characters)[1])
                continue
            quoted = not quoted
        elif character == "," and not quoted:
            parts.append("".join(current))
            current = []
            continue
        current.append(character)
    if quoted:
        raise UsageError(f"--csv {spec!r} has an unclosed double quote; close it after the column name.")
    parts.append("".join(current))
    return parts


def spec_value(column: str) -> str:
    """A `--csv` value without the double quotes that let it hold a comma."""
    column = column.strip()
    if len(column) >= 2 and column[0] == column[-1] == '"':
        return column[1:-1].replace('""', '"').strip()
    return column


def _spec_column(column: str) -> str:
    """A header as a `--csv` value: `spec_value` in reverse, as the frontend's copy writes it."""
    return '"' + column.replace('"', '""') + '"' if "," in column or '"' in column else column


def _missing_pair(part: str) -> str:
    """Why a `--csv` part is not a `field=Column` pair, and the likeliest cause."""
    return (
        f"Bad --csv mapping {part!r}: use field=Column pairs like date=Date,amount=Amount,payee=Payee. "
        'A column name with a comma in it must be double-quoted, as in amount="Amount (USD, net)".'
    )


def parse_mapping(spec: str) -> CsvMapping:
    """Parse `--csv field=Column,...` into a validated mapping (exit 2 on misuse).

    Unlike the frontend copy, this rejects `delimiter=`, `encoding=`,
    `decimal=`, and `skip=`: the frontend strips all four before forwarding,
    and that rejection is the safety net proving the strip happened.
    """
    columns: dict[str, str] = {}
    sign = "bank"
    signed = False
    for part in split_spec(spec):
        name, separator, column = part.partition("=")
        name, column = name.strip(), spec_value(column)
        if not separator or not name or not column:
            raise UsageError(_missing_pair(part))
        if name not in _MAPPING_FIELDS:
            raise UsageError(f"Unknown --csv field {name!r}; expected one of {sorted(_MAPPING_FIELDS)}.")
        if name == "sign":
            if column not in ("bank", "ledger"):
                raise UsageError(f"Bad --csv sign {column!r}: use sign=bank or sign=ledger.")
            if signed:
                # The last one silently won, so `sign=ledger,sign=bank` and the
                # reverse booked every row with opposite signs (w5/426).
                raise UsageError("Duplicate --csv field 'sign'.")
            sign, signed = column, True
        elif name in columns:
            raise UsageError(f"Duplicate --csv field {name!r}.")
        else:
            # Normalized, like the header names `open_records` returns: a
            # mapping that names a zero-width header exactly as written must
            # match the stored spelling (w5/716).
            columns[name] = _normalize_header(column)
    if "date" not in columns:
        raise UsageError(f"--csv needs date=Column; got {spec!r}.")
    # Beancount's payee is optional, and most exports carry one free-text
    # column. Forcing it into payee would put a raw bank memo in the field
    # payee-based reporting groups by, so either description field will do.
    if "payee" not in columns and "narration" not in columns:
        raise UsageError(
            f"--csv needs payee=Column or narration=Column for the description; got {spec!r}. "
            "A single bank description column belongs in narration=."
        )
    if "payer" in columns and "payee" not in columns:
        raise UsageError(
            "--csv payer=Column needs payee=Column: who paid names the payee of a row that moves money in, "
            "who was paid every other row's."
        )
    has_amount = "amount" in columns
    has_pair = "debit" in columns or "credit" in columns
    if has_amount == has_pair:
        raise UsageError("--csv needs amount=Column or debit=A,credit=B (exactly one of the two).")
    if has_pair and ("debit" not in columns or "credit" not in columns):
        raise UsageError("--csv needs both debit=A and credit=B together.")
    if "direction" in columns and has_pair:
        raise UsageError(
            "--csv direction=Column combines with amount=Column, not with debit=A,credit=B, "
            "which already decides each row's direction."
        )
    if "direction" in columns and sign == "ledger":
        raise UsageError("--csv direction=Column already decides each row's direction; drop sign=ledger.")
    return CsvMapping(columns=columns, sign=sign)


def load_rules(path: Path, roots: Collection[str] | None = None) -> list[CsvRule]:
    """Load `--rules` TOML into ordered, compiled rules (exit 2 on misuse).

    With the ledger's ``roots``, a rule account under any other root is refused.
    """
    import tomllib

    try:
        raw = tomllib.loads(path.read_text(encoding="utf-8-sig"))
    except OSError as exc:
        raise UsageError(f"Cannot read rules file {path}: {exc}.") from exc
    except UnicodeDecodeError as exc:
        raise UsageError(decode_error_message(path, exc, path.read_bytes())) from exc
    except ValueError as exc:
        hint = f" {_LITERAL_STRING_HINT}" if "Unescaped '\\'" in str(exc) else ""
        raise UsageError(f"Cannot parse rules file {path} as TOML: {exc}.{hint}") from exc
    if isinstance(raw, dict):
        _refuse_unknown_rule_keys(path, raw)
    entries = raw.get("rule")
    if not isinstance(entries, list) or not entries:
        raise UsageError(f"Rules file {path} must hold a [[rule]] list with match and account each.")
    try:
        return [CsvRule.compile(index, entry, roots) for index, entry in enumerate(entries)]
    except UsageError as exc:
        raise UsageError(f"Rules file {path}: {exc}") from exc


def rule_texts(*texts: str) -> tuple[str, ...]:
    """A row's texts as rules read them.

    Bank exports mix Unicode normalization forms; rules compare NFC text,
    as `list --search` does, so equal-looking text matches. A quoted
    multi-line cell is previewed and written with its CR/LF runs as one
    space, so rules see that text too: it is the only text a user can read
    a pattern off.
    """
    return tuple(unicodedata.normalize("NFC", re.sub(r"[\r\n]+", " ", text)) for text in texts)


def match_rule(rules: Sequence[CsvRule], texts: tuple[str, ...]) -> CsvRule | None:
    """The first rule whose pattern searches any of a row's `rule_texts`."""
    return next((rule for rule in rules if _finds(rule.expression, texts)), None)


def _finds(expression: re.Pattern[str], texts: tuple[str, ...]) -> bool:
    return any(expression.search(text) for text in texts)


def _alternatives(pattern: str) -> list[str]:
    """What the `|` of a pattern separate, inside a group too: a name there is spelled as anywhere."""
    listed = [""]
    for part in _PATTERN_PART.findall(pattern):
        if part == "|":
            listed.append("")
        else:
            listed[-1] += part
    return listed


def _compiled(match: str) -> re.Pattern[str]:
    """A rule's pattern, NFC like the cell text it searches.

    `café` typed composed must match a bank's decomposed `café`, and vice versa.
    `regex_reads_otherwise` has told of what Python would only warn of.
    """
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", FutureWarning)
        return re.compile(unicodedata.normalize("NFC", match), re.IGNORECASE)


def _pattern(text: str) -> re.Pattern[str] | None:
    """A part of a rule's pattern, or None where it is no pattern by itself."""
    try:
        return _compiled(text)
    except re.error:
        return None


def _spells_out(rule: CsvRule | None, name: re.Pattern[str]) -> bool:
    """Whether a rule holds a name with its special characters escaped."""
    return rule is not None and any(
        "\\" in listed and _finds(name, rule_texts(re.sub(r"\\(\W)", r"\1", listed)))
        for listed in _alternatives(rule.pattern)
    )


def _written(listed: Sequence[str], names: Collection[str], spell: Callable[[str], str]) -> str:
    """A pattern of the alternatives `listed`, those that are `names` spelled anew."""
    return "|".join(spell(text) if text in names else text for text in listed)


def _misses(rule: CsvRule, row: RuledRow, name: re.Pattern[str], corrected: Sequence[re.Pattern[str]]) -> bool:
    """Whether a row that holds a name of `rule` would be written otherwise if the rule matched that name.

    Not one that a rule before it takes, or would once `corrected`; nor one whose rule says the name as it should be.
    """
    return (
        (row.rule is None or row.rule.number > rule.number)
        and not row.goes_as(rule)
        and not any(_finds(other, row.texts) for other in corrected)
        and not _spells_out(row.rule, name)
    )


def misread_rules(rules: Sequence[CsvRule], rows: Sequence[RuledRow]) -> list[str]:
    """A note for each rule written as a name that its pattern does not mean (w1/784).

    `UBER *EATS` copied from the statement is spaces between UBER and EATS, so
    it never matched its own row, and `TST*` is TS, so it booked PetSmart to
    dining. Told by the rows only: the text of the `match`, or of one of its
    `|` alternatives, has to stand in a row. Such a rule gets a note when it

    - does not match such a row, though no rule before it took the row and the
      row is not written the same way already; or
    - matches the text, but takes a row too that holds nothing like it and
      that no later rule would write the same way.
    """
    with_character: dict[str, list[tuple[RuledRow, str]]] = {}
    taken_by: dict[int, list[RuledRow]] = {}
    for row in rows:
        if row.rule is not None:
            taken_by.setdefault(row.rule.number, []).append(row)

    def standing(names: list[str]) -> dict[str, tuple[re.Pattern[str], list[RuledRow]]]:
        """The names that a rule may misread and that stand in a row, each with the pattern for it and those rows."""
        found = {name: (itself, holding(name, itself)) for name in names if (itself := _pattern(_as_text(name)))}
        return {name: (itself, there) for name, (itself, there) in found.items() if there}

    def holding(name: str, itself: re.Pattern[str]) -> list[RuledRow]:
        special = _misreadable(name)
        if not special:
            return []
        # Few rows hold a `*`, and none the `.*` of a pattern that is meant as one. No name holds a line break.
        character = special[0][0]
        if character not in with_character:
            joined = ((row, "\n".join(row.texts)) for row in rows)
            with_character[character] = [(row, text) for row, text in joined if character in text]
        return [row for row, text in with_character[character] if itself.search(text)]

    notes: list[str] = []
    unsaid: list[int] = []
    corrected: list[re.Pattern[str]] = []
    for position, rule in enumerate(rules):
        # A name may hold a `|` itself, so the whole text comes first.
        listed = [rule.pattern]
        held = standing(listed)
        if not held and len(listed := _alternatives(rule.pattern)) > 1:
            held = standing(listed)
        if not held:
            continue
        missed = min(
            (
                (row.number, name)
                for name, (itself, there) in held.items()
                for row in there
                if _misses(rule, row, itself, corrected)
            ),
            default=None,
        )
        names = list(held)
        expected = [_pattern(_written(listed, names, _as_text))]
        if missed is None:
            # A row it takes tells only of a name that it does match, as `TST*` does. One that it does not has its rows
            # from another rule, so ` *` stands for spaces here: `UBER \*EATS` and `UBER *EATS` side by side.
            names = [name for name in names if (read := _pattern(name)) and _finds(read, rule_texts(name))]
            expected.append(_pattern(_written(listed, names, _like)))
        # A copy of the rule further down takes the same rows for the same reason.
        later = [other for other in rules[position + 1 :] if other.pattern.casefold() != rule.pattern.casefold()]
        taken = next(
            (
                row
                for row in taken_by.get(rule.number, [])
                if not any(pattern is None or _finds(pattern, row.texts) for pattern in expected)
                and ((then := match_rule(later, row.texts)) is None or not then.writes_as(rule))
            ),
            None,
        )
        spelled = _written(listed, names, _as_text)
        pattern = _pattern(spelled)
        if (missed is None and taken is None) or pattern is None:
            continue
        corrected.append(pattern)
        if len(notes) < _MISREAD_NOTES:
            said = _misreading(rule, names, missed, taken)
            notes.append(f"{said}. For the text itself, write match = {_toml_string(spelled)}.")
        else:
            unsaid.append(rule.number)
    if unsaid:
        numbers = ", ".join(map(str, unsaid[:20])) + (", …" if len(unsaid) > 20 else "")
        notes.append(
            f"{len(unsaid)} more rule(s) misread a name in the same way: {numbers}. In single quotes, put a "
            "backslash before every \\ . * + ? ^ $ | ( ) [ { that is part of a name."
        )
    return notes


def _misreading(rule: CsvRule, names: list[str], missed: tuple[int, str] | None, taken: RuledRow | None) -> str:
    """Which row shows that a rule misreads a name, and the character it reads otherwise."""
    if missed is not None:
        number, name = missed
        itself = rule_texts(name)
        reason = _reason(name, lambda alone: not _finds(alone, itself))
        said = f"does not match row {number}, which holds that text"
        if taken is not None:
            said += f", and takes row {taken.number}, which does not"
    else:
        assert taken is not None
        reasons = ((name, _reason(name, lambda alone: _finds(alone, taken.texts))) for name in names)
        name, reason = next((found for found in reasons if found[1] is not None), (names[0], None))
        said = f"takes row {taken.number}, which does not hold that text"
    named = f"match {_toml_string(name)}" if name == rule.pattern else f"{_toml_string(name)} in its match"
    return (
        f"Rule {rule.number} ({named}) {said}: in a rule, "
        f"{reason or 'some of its characters have a meaning of their own'}"
    )


def _reason(name: str, shows: Callable[[re.Pattern[str]], bool]) -> str | None:
    """What a rule reads in the first special character of a name that by itself `shows` the misreading."""
    for special, part in _misreadable(name):
        alone = _pattern(_as_text(name, "." + special))
        if alone is None or not shows(alone) or (special == "(" and "(?" in name):
            continue
        if special == "[":
            return f"`{part}` stands for a single character"
        if special == "{":
            return f"`{part}` says how often the character before it comes"
        return _READ_AS[special]
    return None


def _refuse_unknown_rule_keys(path: Path, raw: dict[str, Any]) -> None:
    """Refuse a table or key a rules file does not define, rather than ignore it.

    A misspelled `[[rules]]` block dropped every rule under it and booked those
    rows to the default account with exit 0, and a rule's `field`, `flag` or
    `narration` read like restrictions but did nothing (w5/338).
    """
    for name, value in raw.items():
        if name == "rule":
            continue
        shown = f"[[{name}]]" if isinstance(value, list) else f"[{name}]" if isinstance(value, dict) else name
        kind = "key" if shown == name else "table"
        near = " — did you mean [[rule]]?" if name.casefold().rstrip("s") == "rule" else "."
        raise UsageError(f"Rules file {path}: unknown {kind} {shown}; a rules file holds only [[rule]] entries{near}")
    for index, entry in enumerate(raw.get("rule") or []):
        if not isinstance(entry, dict):
            continue
        extra = sorted(set(entry) - {"match", "account", *RULE_META_KEYS})
        if extra:
            raise UsageError(
                f"Rules file {path}: rule {index + 1} has unknown key {extra[0]!r}; each rule holds only "
                "match and account, and optionally client and project."
            )


#: Status words for a row not posted yet: it posts later, often at another
#: amount (w5/614). Card exports spell holds and authorizations many ways, and
#: `Temporary Hold` or `Pre-authorized` rows were imported as posted (w5/831).
#: DKB marks a charge that has not posted `Vorgemerkt`, Sparkasse's CSV-CAMT
#: export `Umsatz vorgemerkt` (w1/597). `cli.csv_mapper` keeps the same words;
#: a test pins that they agree.
PENDING_STATUSES = frozenset(
    {
        "authorized",
        "authorised",
        "authorization",
        "authorisation",
        "pre-authorized",
        "pre-authorised",
        "preauthorized",
        "preauthorised",
        "pre-authorization",
        "pre-authorisation",
        "hold",
        "held",
        "on hold",
        "on-hold",
        "temporary hold",
        "processing",
        "not posted",
        "unposted",
        "vorgemerkt",
        "umsatz vorgemerkt",
    }
)
#: Status words for a row that never posted and never will: no amount to book.
NEVER_POSTED_STATUSES = frozenset(
    {"declined", "reverted", "failed", "cancelled", "canceled", "void", "voided", "rejected"}
)
#: Status words for a posted row, imported as it is. Any other value in a
#: mapped status column is named in a note, so a bank whose word for a hold
#: bea does not know yet never double-books in silence (w1/597).
POSTED_STATUSES = frozenset(
    {
        "posted",
        "completed",
        "complete",
        "cleared",
        "settled",
        "booked",
        "processed",
        "paid",
        "success",
        "successful",
        "succeeded",
        "gebucht",
        "umsatz gebucht",
    }
)


def is_pending(value: str | None) -> bool:
    """Whether a status cell marks a row that is not posted: pending, held, authorized — or never posted."""
    text = (value or "").strip().casefold()
    return text.startswith("pending") or text in PENDING_STATUSES or text in NEVER_POSTED_STATUSES


def never_posts(value: str | None) -> bool:
    """Whether a status cell marks a row that will never post: declined, reverted, failed, cancelled."""
    return (value or "").strip().casefold() in NEVER_POSTED_STATUSES


def is_unread_status(value: str | None) -> bool:
    """Whether a status cell holds a word bea reads as neither posted nor not posted (blank is posted)."""
    text = (value or "").strip().casefold()
    return bool(text) and text not in POSTED_STATUSES and not is_pending(text)


#: Headers (alphanumerics only, casefolded) of a column that says what kind of
#: row each one is: Apple Card's `Type`, Discover's `Category`.
_KIND_HEADERS = frozenset({"type", "transactiontype", "category"})
_PAYMENT_WORD = re.compile(r"\b(?:payments?|pymt|pmt|autopay)\b")
_ACKNOWLEDGED = re.compile(r"\b(?:thanks?|received)\b")
#: What a card writes around the word payment when it names no one: `Online
#: payment from CHK 1234`, `Payments and Credits`. `card` alone is not among
#: them, since `Card payment` is a purchase in many exports.
_PAYMENT_FILLER = re.compile(
    r"\b(?:auto|automatic|online|internet|mobile|web|phone|electronic|ach|direct debit|credit card"
    r"|from|chk|checking|savings|account|and|credits?)\b"
)


def is_card_payment(text: str) -> bool:
    """Whether a cell of a card's export is worded as a payment made to the card.

    Merchants write the word too (`ATT*BILL PAYMENT`, `LATE PAYMENT FEE`), so
    it counts only beside thanks or a receipt (`INTERNET PAYMENT - THANK YOU`),
    or when every other word is one a payment is described with. A row it
    misses only leaves the question to the majority (`reversed_signs`).
    """
    words = " ".join(re.findall(r"[^\W\d_]+", text.casefold()))
    if _PAYMENT_WORD.search(words) is None:
        return False
    return _ACKNOWLEDGED.search(words) is not None or not _PAYMENT_FILLER.sub("", _PAYMENT_WORD.sub("", words)).strip()


class ReversedSigns(NamedTuple):
    """Why a card's rows look signed the other way round: `found` of `total` rows, worded as payments or not."""

    payments: bool
    found: int
    total: int


def reversed_signs(rows: Sequence[tuple[Decimal, bool]]) -> ReversedSigns | None:
    """Whether a card's file lists purchases as positive, from each row's amount and whether it is a payment.

    Amex, Discover and Apple Card do, and read bank-signed each purchase
    lowered what the card owes (w32/002). A zero amount says nothing. Payments
    that all have one sign decide: negative means reversed. With none, or with
    both signs among them, more than half of the rows being positive does, so
    a tie is not reversed.
    """
    moved = [(number, payment) for number, payment in rows if number]
    payments = [number for number, payment in moved if payment]
    negative = sum(number < 0 for number in payments)
    if payments and negative in (0, len(payments)):
        return ReversedSigns(True, negative, negative) if negative else None
    positive = sum(number > 0 for number, _ in moved)
    return ReversedSigns(False, positive, len(moved)) if positive * 2 > len(moved) else None


#: Header words of a column of fees: Revolut's `Fee`, Wise's `Total fees`.
_FEE_WORDS = frozenset({"fee", "fees", "commission", "commissions"})


class UnbookedFees(NamedTuple):
    """An unmapped fee column that the file's running balance counts beside the amounts.

    `costs` has, by row number, the commodity and what the fee takes from the account.
    """

    column: str
    balance: str
    costs: dict[int, tuple[str, Decimal]]


def _balance_moves_by(rows: Sequence[tuple[str, Decimal, Decimal]]) -> bool:
    """Whether a running balance moves by these rows, each its commodity, its move and the balance after it.

    The file runs oldest row first or newest first, and the balance of each
    commodity is its own. The oldest row has no balance before it, so rows
    that are all the oldest of their commodity prove nothing.
    """
    for ordered in (rows, rows[::-1]):
        held: dict[str, Decimal] = {}
        proven = 0
        for currency, move, balance in ordered:
            if currency in held:
                if balance - held[currency] != move:
                    break
                proven += 1
            held[currency] = balance
        else:
            return proven > 0
    return False


def _row_summary(row: dict[str, str], columns: dict[str, str]) -> str:
    cells = (
        row.get(columns[field], "").strip()
        for field in ("date", "payee", "narration", "amount", "debit", "credit")
        if field in columns
    )
    return " ".join(cell for cell in cells if cell)


def listed_lines(rows: Sequence[tuple[int, str]]) -> str:
    """Rows by file line for a message: the first three with their text, and the line of every other one."""
    shown = "; ".join(f"line {line} ({summary})" for line, summary in rows[:3])
    rest = [str(line) for line, _ in rows[3:]]
    return f"{shown}; and line{'s' if len(rest) > 1 else ''} {', '.join(rest)}" if rest else shown


def _pending_column(headers: list[str], rows: list[dict[str, str]], columns: dict[str, str]) -> tuple[str, int] | None:
    """An unmapped column that marks rows pending, and how many, for a note."""
    mapped = set(columns.values())
    for header in headers:
        if header in mapped:
            continue
        count = sum(is_pending(row.get(header)) for row in rows)
        if count:
            return header, count
    return None


def _malformed(source: Path, line: int, exc: csv.Error) -> UsageError:
    return UsageError(
        f"Line {line}: {source.name} is not well-formed CSV ({exc}). "
        "An unclosed quote swallows every row after it; close the quote and retry. Nothing was written."
    )


def _read_codec(encoding: str) -> str:
    """The `open()` codec: UTF-8 tolerates a BOM, the rest read as named."""
    return "utf-8-sig" if encoding == "utf-8" else encoding


_UTF16_BOMS = (b"\xff\xfe", b"\xfe\xff")


def _refuse_utf16(source: Path) -> None:
    """Refuse UTF-16 text (Excel's "Unicode Text") and binaries before any codec reads them.

    cp1252 and latin-1 decode nearly any bytes, so a UTF-16 export used to be
    diagnosed as cp1252 and then read as a header of `ÿþD a t e`. No supported
    encoding reads a file with a UTF-16 byte-order mark or NUL bytes; say what
    can. NULs all on one byte parity are BOM-less UTF-16; scattered ones are a
    binary file such as a spreadsheet.
    """
    with open(source, "rb") as stream:
        head = stream.read(4096)
    if b"\x00" not in head and not head.startswith(_UTF16_BOMS):
        return
    even, odd = head[0::2].count(0), head[1::2].count(0)
    if head.startswith(_UTF16_BOMS) or (min(even, odd) == 0 and 4 * max(even, odd) >= len(head) // 2):
        raise UsageError(
            f"{source.name} is UTF-16 text, which import cannot read; re-save it as UTF-8 (Excel: CSV UTF-8) and retry."
        )
    raise UsageError(
        f"{source.name} contains NUL bytes, so it is not a CSV text file (a spreadsheet or other binary?); "
        "export it as CSV UTF-8 and retry."
    )


def probe_decoding(source: Path) -> str:
    """First of utf-8, cp1252, latin-1 that decodes this file.

    latin-1 maps every byte, so it always matches — callers treat a
    latin-1-only win as a refusal, not a decoding, rather than mojibake
    binary garbage silently.
    """
    data = source.read_bytes()
    for codec in ("utf-8", "cp1252"):
        try:
            data.decode(codec)
        except UnicodeDecodeError:
            continue
        return codec
    return "latin-1"


def parse_encoding(value: str) -> str:
    """Normalize an `--encoding` value to utf-8, cp1252, or latin-1."""
    folded = value.strip().casefold()
    if folded in {"utf-8", "utf8"}:
        return "utf-8"
    if folded in {"cp1252", "windows-1252"}:
        return "cp1252"
    if folded in {"latin-1", "latin1", "iso-8859-1"}:
        return "latin-1"
    raise UsageError(f"Bad --encoding {value!r}: use utf-8, cp1252, or latin-1.")


def _mixed_lines(source: Path) -> tuple[int, int] | None:
    """The first line that is multi-byte UTF-8 and the first that is not UTF-8, when a file holds both."""
    try:
        data = source.read_bytes()
    except OSError:
        return None
    utf8: int | None = None
    other: int | None = None
    for number, line in enumerate(data.splitlines(), start=1):
        try:
            line.decode("utf-8")
        except UnicodeDecodeError:
            other = other or number
        else:
            if not line.isascii():
                utf8 = utf8 or number
        if utf8 and other:
            return utf8, other
    return None


def _absolute_offset(source: Path, exc: UnicodeDecodeError, encoding: str) -> int:
    """The file offset of a decode failure, not the offset in its 8 KiB chunk.

    Text-mode iteration decodes chunk by chunk, so past the first chunk the
    exception's `start` is chunk-relative. One decode over the raw bytes
    fails at the same first bad byte with the absolute offset; when the file
    is gone or changed under us, the chunk offset still stands (w5/717).
    """
    try:
        source.read_bytes().decode(_read_codec(encoding))
    except UnicodeDecodeError as full:
        return full.start
    except OSError:
        pass
    return exc.start


def _decode_usage_error(source: Path, exc: UnicodeDecodeError, encoding: str) -> UsageError:
    """Name a decode failure instead of pretending the CSV had no columns.

    Under default UTF-8 the fallback chain identifies which codecs can read
    the bytes, not the export's actual encoding. Legacy-codec advice stays
    conditional; an explicitly chosen codec reports its own failure.
    """
    offset = _absolute_offset(source, exc, encoding)
    if encoding != "utf-8":
        return UsageError(f"{source.name} is not valid {encoding} ({exc.reason} at byte {offset}).")
    try:
        winner = probe_decoding(source)
    except OSError:
        winner = "latin-1"
    mixed = _mixed_lines(source)
    if mixed is not None:
        # cp1252 reads every byte, so it was suggested for a file whose other
        # lines are UTF-8, and following it turned `é` into `Ã©` (w5/406).
        utf8, other = mixed
        return UsageError(
            f"{source.name} mixes encodings: line {utf8} is UTF-8 with accented characters, while line {other} "
            f"is not UTF-8 ({exc.reason} at byte {offset}). No single --csv encoding reads both correctly; "
            "re-save the export in one encoding (UTF-8) and import it again."
        )
    if winner == "cp1252":
        # Many unrelated code pages decode as cp1252. Their text cannot be
        # reliably distinguished from Western text by its letter patterns.
        return UsageError(
            f"{source.name} is not valid UTF-8 ({exc.reason} at byte {offset}). "
            "Re-save the export as UTF-8 and import it again, or pass --csv encoding=cp1252 only if the export "
            "really uses Western European Windows-1252 (cp1252)."
        )
    # latin-1 reads every byte, so it cannot have failed: saying it was tried
    # sent a Shift_JIS export to the one decoding that garbles it (w5/332).
    return UsageError(
        f"Cannot decode {source.name} as UTF-8 or cp1252 ({exc.reason} at byte {offset}); only latin-1, "
        "which reads any byte, accepts it. Pass --csv encoding=latin-1 if that is the export's encoding."
    )


_CANDIDATE_DELIMITERS = (",", ";", "\t", "|")

_SAMPLE_LINES = 5
#: How much of a file is read to choose a separator (a quoted cell may span many lines).
_SAMPLE_CHARS = 262144


def _field_count(line: str, delim: str) -> int | None:
    """The field count one candidate yields, or None when it cannot parse."""
    try:
        return len(next(csv.reader([line], delimiter=delim, strict=True), []))
    except csv.Error:
        return None


def _sample_records(text: str, delim: str, skip: int, *, truncated: bool) -> tuple[list[list[str]], bool]:
    """The first non-empty records after `skip`, read as complete CSV records under `delim`.

    Quoted cells may span lines, so a preamble title or a header cell with a
    newline is one record here, as extraction reads it; sampling physical lines
    saw its inside and chose a separator from there (w5/922). The second value
    is False when this separator cannot parse the sample at all.
    """
    records: list[list[str]] = []
    try:
        reader = csv.reader(io.StringIO(text), delimiter=delim, strict=True)
        for _ in range(skip):
            if next(reader, None) is None:
                break
        for record in reader:
            if record:
                records.append(record)
            if len(records) > _SAMPLE_LINES:
                break
    except csv.Error:
        return records, False
    if truncated and len(records) <= _SAMPLE_LINES and records:
        # The sample ended inside a record: the last one is partial.
        records.pop()
    return records[:_SAMPLE_LINES], True


def detect_delimiter(source: Path, encoding: str = "utf-8", skip: int = 0) -> str:
    """Pick comma, semicolon, tab, or pipe from the first non-empty records after ``skip``.

    Bank exports often use ``;`` (EU), tabs, or ``|`` (brokers). Prefer the
    separator on which the header and every sampled body row agree on one
    multi-field count, so a header tied on field count resolves by the body
    and a body tie resolves by the header: a comma file whose quoted cells
    hold semicolons, or a tab file whose dates hold commas, splits its header
    on the real separator only. A separator the body agrees on but the header
    does not (a merged header cell) comes next, provided the header splits on
    it at all; when nothing is consistent the most fields on the header line
    wins. Records, not lines: see `_sample_records`.
    """
    _refuse_utf16(source)
    try:
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            text = stream.read(_SAMPLE_CHARS)
            truncated = len(text) >= _SAMPLE_CHARS
    except UnicodeDecodeError as exc:
        raise _decode_usage_error(source, exc, encoding) from None
    if not text.strip():
        return ","
    agreed: tuple[int, str] | None = None
    body_only: tuple[int, str] | None = None
    header_counts: dict[str, int | None] = {}
    for delim in _CANDIDATE_DELIMITERS:
        sample, parsed = _sample_records(text, delim, skip, truncated=truncated)
        header_counts[delim] = len(sample[0]) if sample else None
        if not parsed or not sample:
            continue
        counts = {len(record) for record in sample[1:]}
        if len(counts) != 1:
            continue
        (count,) = counts
        header_count = len(sample[0])
        if count < 2 or header_count < 2:
            continue
        if header_count == count:
            if agreed is None or count > agreed[0]:
                agreed = (count, delim)
        elif body_only is None or count > body_only[0]:
            body_only = (count, delim)
    if agreed is not None:
        return agreed[1]
    if body_only is not None:
        return body_only[1]
    best = ","
    best_count = 0
    for delim in _CANDIDATE_DELIMITERS:
        header_fields = header_counts.get(delim)
        if header_fields is not None and header_fields > best_count:
            best, best_count = delim, header_fields
    return best


_SEPARATOR_NAMES = {",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe"}


def unsplit_header(headers: list[str], used: str | None) -> str | None:
    """The separator that splits a one-column header into the most cells, when the one in force did not.

    The first one present was named, so `Date;Payee, Name;Amount` was called
    comma-separated, and following that advice failed on "lacks" (w5/845).
    """
    if len(headers) != 1:
        return None
    best, cells = None, 1
    for sep in _SEPARATOR_NAMES:
        count = _field_count(headers[0], sep) if sep != used else None
        if count is not None and count > cells:
            best, cells = sep, count
    return best


def _shown_delimiter(delimiter: str | None) -> str:
    return "tab" if delimiter == "\t" else f"'{delimiter or ','}'"


def parse_delimiter(value: str) -> str:
    """Normalize ``--delimiter`` to a single character (``,``, ``;``, tab, ``|``).

    Only spaces are padding: `strip()` took a literal tab for whitespace and
    refused `--delimiter $'\\t'`, the usual shell spelling for TSV (w5/621).
    """
    raw = value.strip(" ")
    folded = raw.casefold()
    if folded in {",", "comma"}:
        return ","
    if folded in {";", "semicolon"}:
        return ";"
    if folded in {"tab", r"\t", "t"} or raw == "\t":
        return "\t"
    if folded in {"|", "pipe"}:
        return "|"
    raise UsageError(f"Bad --delimiter {value!r}: use ',', ';', '|', or 'tab'.")


def parse_decimal(value: str) -> str:
    """Normalize a `--decimal` value to `comma` or `point`."""
    folded = value.strip().casefold()
    if folded in {"comma", "point"}:
        return folded
    raise UsageError(f"Bad --decimal {value!r}: use 'comma' or 'point'.")


def _refuse_surplus_fields(
    source: Path, line: int, headers: list[str], record: list[str], *, headerless: bool = False
) -> None:
    """Refuse a row carrying more fields than the header declares.

    Keying the row by enumerating the headers silently dropped everything past
    the last one, and the surviving cells then shifted: an unquoted thousands
    separator turned `2026-01-02,-1,234.56,Coffee` into `-1 USD` with the
    narration `234.56`, which imports, balances, and passes `bea check`. The
    row is structurally ambiguous — it could be a quoting mistake or the wrong
    delimiter — so it is refused rather than guessed at, before anything is
    written.

    Surplus cells that are *empty* are tolerated and dropped: a trailing
    delimiter is common and carries no data to lose. Only content is refused,
    which keeps this to the reported defect rather than a change of
    short-row/optional-field policy.
    """
    if len(record) <= len(headers) or not any(cell.strip() for cell in record[len(headers) :]):
        return
    surplus = ", ".join(repr(cell) for cell in record[len(headers) :][:3])
    # With no header row (`--csv header=none`) the first row sets the width.
    declares = "the first row has" if headerless else "the header declares"
    raise UsageError(
        f"Line {line} of {source.name} has {len(record)} fields but {declares} {len(headers)}: {surplus}.",
        details=[
            'A value containing the delimiter must be quoted, as in "-1,234.56".',
            "If the file uses a different separator, name it with --delimiter.",
            "Nothing was imported; no row was guessed at.",
        ],
    )


def _normalize_header(cell: str) -> str:
    """One spelling for header cells, mapping names, and remembered signatures.

    Invisible format characters (category Cf: zero-width spaces, direction
    marks, soft hyphens, BOMs) are dropped and Unicode spaces fold to a
    plain space before the NFC comparison both sides share — otherwise the
    column list prints a name no `--csv` mapping can type back (w5/716).
    """
    folded = "".join(
        " " if unicodedata.category(char) == "Zs" else char for char in cell if unicodedata.category(char) != "Cf"
    )
    return unicodedata.normalize("NFC", folded.strip())


def _is_header_repeat(row: dict[str, str], headers: list[str]) -> bool:
    """Whether a record repeats the header (a bank's page break).

    Compared the way the header itself was read: the initial cells are
    normalized into the column names, so a page header spelled with decomposed
    accents or an inner format character must be too, or it was refused as a
    row with a bad date (w5/923).
    """
    return bool(headers) and all(_normalize_header(row.get(header) or "") == header for header in headers)


@contextmanager
def open_records(
    source: Path, *, delimiter: str | None = None, encoding: str = "utf-8", skip: int = 0, headerless: bool = False
) -> Iterator[tuple[list[str], Iterator[tuple[int, dict[str, str]]]]]:
    """The stripped header row, and each data row with the line it starts on.

    This is the one reader every CSV path shares, so discovery, date inference,
    and extraction agree on what a column is called: names are stripped (and
    the BOM dropped) exactly as `IMPORTING.md` promises. Quoting is strict —
    a quote left open at end of file fails with its line instead of silently
    folding every later row into one field. When ``delimiter`` is omitted the
    sampled rows choose among comma, semicolon, tab, and pipe. ``skip`` drops
    that many leading records (`--csv skip=N`) before the header is read.

    ``headerless`` (`--csv header=none`) reads a file with no header row: the
    first record is the first data row, and the columns are named by position,
    `1` to the first record's width, as the frontend's reader names them.
    """
    _refuse_utf16(source)
    delim = detect_delimiter(source, encoding=encoding, skip=skip) if delimiter is None else delimiter
    with open(source, encoding=_read_codec(encoding), newline="") as stream:
        reader = csv.reader(stream, delimiter=delim, strict=True)
        # A malformed record is reported where it starts: `line_num` has by
        # then run to the end of the file when an unclosed quote swallowed it.
        header_start = 1
        consumed = 0
        try:
            for _ in range(skip):
                if next(reader, None) is None:
                    break
                consumed += 1
                header_start = reader.line_num + 1
            first = next(reader, None)
            # Blank lines before the header (some bank exports start with
            # one) are not the header; `detect_delimiter` skips them too, and
            # `line_num` keeps counting them, so file lines stay right.
            while first is not None and not any(cell.strip() for cell in first):
                consumed += 1
                header_start = reader.line_num + 1
                first = next(reader, None)
            if first is None and skip:
                raise UsageError(
                    f"--csv skip={skip} skips every record of {source.name} ({consumed} read); "
                    "the header is past the end of the file."
                )
        except csv.Error as exc:
            raise _malformed(source, header_start, exc) from None
        except UnicodeDecodeError as exc:
            raise _decode_usage_error(source, exc, encoding) from None
        # Normalized, like the mapping that names them: a header typed
        # composed must find a bank's decomposed spelling of the same name,
        # and vice versa. Invisible format characters are dropped and Unicode
        # spaces folded too: a doubled BOM or a U+200B left `Date`
        # unmatchable while the column list showed it plain (w5/531), and
        # direction marks and soft hyphens did the same (w5/716).
        if headerless:
            headers = [str(position) for position in range(1, len(first or []) + 1)]
        else:
            headers = [_normalize_header(cell) for cell in first or []]

        def rows() -> Iterator[tuple[int, dict[str, str]]]:
            if headerless and first is not None:
                # No header row: the first record is the first transaction.
                yield header_start, dict(zip(headers, first, strict=True))
            # `line_num` counts lines *consumed*, so after the header it names
            # the header's own line and after each record the record's last
            # line. A record therefore starts one past wherever the reader was
            # before it — which is the only way to get this right once a
            # quoted cell contains newlines and a record stops being a line.
            start = reader.line_num + 1
            try:
                for record in reader:
                    _refuse_surplus_fields(source, start, headers, record, headerless=headerless)
                    yield start, {name: record[i] if i < len(record) else "" for i, name in enumerate(headers)}
                    start = reader.line_num + 1
            except csv.Error as exc:
                raise _malformed(source, start, exc) from None
            except UnicodeDecodeError as exc:
                raise _decode_usage_error(source, exc, encoding) from None

        yield headers, rows()


def _strptime(value: str, date_format: str) -> datetime:
    """`datetime.strptime`, refusing a day of the year its year does not have (w5/986).

    `%Y-%j` read `2023-366` as 2024-01-01: 2023 has 365 days, and the date
    rolled into the next year with no warning. Only a format that names both a
    year and a day of the year is checked, by reading those two fields out of
    the cell.
    """
    parsed = datetime.strptime(value, date_format)
    directives = date_format.replace("%%", "")
    if "%Y" not in directives and "%y" not in directives:
        return parsed
    # A calendar week and weekday are read against the stated year, and an
    # impossible pair rolled out of it: `2021-W53-1` under `%Y-W%W-%w` became
    # 2022-01-03 and `2021-W00-0` under `%U` 2020-12-27 (w5/1022). A month or
    # day of the year, when present, decides the date instead.
    weekly = ("%U" in directives or "%W" in directives) and not any(
        code in directives for code in ("%j", "%m", "%b", "%B", "%d")
    )
    if "%j" not in directives and not weekly:
        return parsed
    pattern = ""
    position = 0
    while position < len(date_format):
        character = date_format[position]
        if character == "%" and position + 1 < len(date_format):
            code = date_format[position + 1]
            position += 2
            pattern += {
                "Y": r"(?P<year>\d{4})",
                "y": r"(?P<short>\d{2})",
                "j": r"(?P<ordinal>\d{1,3})",
                "%": "%",
            }.get(code, r".+?")
        else:
            pattern += r"\s*" if character.isspace() else re.escape(character)
            position += 1
    match = re.fullmatch(pattern, value.strip(), re.IGNORECASE)
    if match is None or (not weekly and match.groupdict().get("ordinal") is None):
        return parsed
    year = match.groupdict().get("year")
    short = match.groupdict().get("short")
    if year is not None:
        full = int(year)
    elif short is not None:
        full = 1900 + int(short) if int(short) >= 69 else 2000 + int(short)
    else:
        return parsed
    if weekly:
        if parsed.year != full:
            raise ValueError(f"that week and weekday fall in {parsed.year}, not {full}")
        return parsed
    if int(match.group("ordinal")) > (366 if calendar.isleap(full) else 365):
        raise ValueError(f"day {match.group('ordinal')} does not exist in {full}")
    return parsed


def _has_year_directive(date_format: str) -> bool:
    """Whether a strptime format spells out a year directive (w5/783).

    A format without one is refused: a genuinely yearless one lands every row in
    1900, and the locale shorthands `%x`/`%c` read a year only as the platform
    defines them, so they must be expanded into explicit fields (w5/930).
    """
    return any(directive in date_format.replace("%%", "") for directive in ("%Y", "%y", "%G"))


#: A time of day after a cell's date, the pattern `cli.csv_mapper` infers a
#: timed column with: `T` or a space, `HH:MM`, optional seconds and fraction,
#: an optional AM/PM and a `Z`, `±HH`, `±HHMM` or `±HH:MM` offset, or a zone
#: name after a space. A test pins that the two agree (w1/417, w1/578).
_TIME_OF_DAY = re.compile(
    r"(?P<sep>T|\s+)(?P<hour>\d{1,2}):(?P<minute>\d{2})(?P<seconds>:(?P<second>\d{2})(?P<fraction>\.\d{1,6})?)?"
    r"(?P<meridiem>\s*[AaPp][Mm])?(?P<zone>\s*(?:Z|[+-]\d{2}(?::?\d{2})?)|\s+[A-Z]{2,5})?\Z"
)

#: The zone names a time of day may end in, each as its fixed UTC offset in
#: hours: `cli.csv_mapper.ZONE_NAMES`, which a test pins this to (w1/578).
#: strptime's `%Z` reads only UTC, GMT and the computer's own zone names.
ZONE_NAMES = {
    "UTC": 0,
    "GMT": 0,
    "EST": -5,
    "EDT": -4,
    "CST": -6,
    "CDT": -5,
    "MST": -7,
    "MDT": -6,
    "PST": -8,
    "PDT": -7,
    "AKST": -9,
    "AKDT": -8,
    "HST": -10,
}


def _clock(match: re.Match[str]) -> time | None:
    """The time of day a `_TIME_OF_DAY` match states, or None when there is no such time (`25:00`, `13:00 PM`).

    Exporters leave out a zero fraction (`09:15:00`, then `18:40:12.25`),
    write the offset in hours alone (`-05`) or name the zone (`EST`, then
    `EDT`), which no one strptime format reads, so each row's time is read on
    its own (w1/417, w1/578). It is the same reading as `cli.csv_mapper`'s,
    which a test pins.
    """
    hour, minute, second = int(match["hour"]), int(match["minute"]), int(match["second"] or 0)
    digits = (match["fraction"] or ".")[1:]
    meridiem = (match["meridiem"] or "").strip().upper()
    if meridiem:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if meridiem == "PM" else 0)
    zone = (match["zone"] or "").strip()
    offset: timezone | None = None
    if zone == "Z":
        offset = UTC
    elif zone[:1].isalpha():
        if zone not in ZONE_NAMES:
            return None
        offset = timezone(timedelta(hours=ZONE_NAMES[zone]))
    elif zone:
        minutes = int(zone[-2:]) if len(zone) > 3 else 0
        if minutes > 59:
            return None
        sign = -1 if zone[0] == "-" else 1
        try:
            offset = timezone(sign * timedelta(hours=int(zone[1:3]), minutes=minutes))
        except ValueError:
            return None
    try:
        return time(hour, minute, second, int(digits.ljust(6, "0")) if digits else 0, offset)
    except ValueError:
        return None


def _zone_name_hint(value: str, date_format: str) -> str:
    """Why a typed `%Z` refuses a cell that names its zone, and the way past it; empty when that is not why (w1/578).

    strptime's `%Z` reads only UTC, GMT and the computer's own zone names, so
    Cash App's `EST` read on a New York computer and was refused on a
    Pacific one. Inference reads the names in `ZONE_NAMES` as their fixed
    offsets on every computer.
    """
    if "%Z" not in date_format.replace("%%", ""):
        return ""
    match = _TIME_OF_DAY.search(value.strip())
    zone = (match["zone"] or "").strip() if match is not None else ""
    if not zone[:1].isalpha() or zone == "Z":
        return ""
    own = [name for name in dict.fromkeys(host_time.tzname) if name]
    if zone.casefold() in {"utc", "gmt", *(name.casefold() for name in own)}:
        # `%Z` reads this name here, so it is not what refused the cell.
        return ""
    reads = "UTC, GMT and this computer's own zone" + (f" ({', '.join(own)})" if own else "")
    if zone in ZONE_NAMES:
        hours = ZONE_NAMES[zone]
        return (
            f" %Z reads only {reads}, so the file would read on one computer and not another. Leave "
            f"--date-format unset: bea then reads each row's zone name as its fixed offset ({zone} as "
            f"{'-' if hours < 0 else '+'}{abs(hours):02d}:00) on every computer."
        )
    return (
        f" %Z reads only {reads}, and bea reads no zone named {zone!r}. Write the zone as an offset from UTC "
        f"in place of {zone} (EST is -05:00, for example): %z reads that, and so does bea with --date-format unset."
    )


def _timed_stamp(value: str, date_format: str, separator: str) -> datetime:
    """A cell's date read with `date_format` and its time of day read on its own (w1/417).

    `ValueError` when the cell states no time after `separator` (`T` or a
    space), one that cannot be, or a date the format does not read.
    """
    match = _TIME_OF_DAY.search(value)
    clock = _clock(match) if match is not None else None
    if match is None or clock is None or ("T" if match["sep"] == "T" else " ") != separator:
        raise ValueError(f"no time of day after {separator!r} in {value!r}")
    return datetime.combine(_strptime(value[: match.start()], date_format).date(), clock)


def _has_hour_directive(date_format: str) -> bool:
    """Whether a strptime format reads a time of day from the cell, not just a date (w1/416)."""
    return any(directive in date_format.replace("%%", "") for directive in ("%H", "%I", "%X"))


def _locale_shorthand(date_format: str) -> str | None:
    """The first unescaped locale-dependent directive, `%x` or `%c`, in a strptime format."""
    unescaped = date_format.replace("%%", "")
    return next((directive for directive in ("%x", "%c") if directive in unescaped), None)


def header_signature(headers: list[str] | None) -> str | None:
    """Identify a CSV source by its header row without storing file contents."""
    if not headers:
        return None
    # Normalized here too: a record stored before headers were read NFC —
    # or with zero-width characters still in them — keeps matching (w5/716).
    joined = "\0".join(_normalize_header(header) for header in headers)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def read_header(
    source: Path, *, delimiter: str | None = None, encoding: str = "utf-8", skip: int = 0
) -> list[str] | None:
    """Read a CSV header row, or None when the file is not a readable CSV.

    Decode failures raise ``UsageError`` so import does not claim the header
    had zero columns and suggest a ``--csv`` mapping that cannot help.
    """
    try:
        with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip) as (headers, _rows):
            return headers or None
    except UnicodeDecodeError as exc:
        raise _decode_usage_error(source, exc, encoding) from None
    except OSError:
        return None


def _lookalike_header(column: str, headers: list[str]) -> str | None:
    """The one header that differs from a mapped column name only by case, Turkish İ/ı included (w5/533)."""
    from bea_engine.ledger.text import fold_account

    folded = fold_account(column)
    matches = [header for header in headers if header != column and fold_account(header) == folded]
    return matches[0] if len(matches) == 1 else None


#: How many leading records the refusal for a column the header lacks
#: searches for it, under each separator it tries. ING's German export puts
#: 14 records of account details above its header, and a search of 10 told it
#: the file lacked `Buchung` (w1/609). The frontend's `_HEADER_SEARCH_RECORDS`
#: matches it.
_HEADER_SEARCH_RECORDS = 100


class _HeadRecord(NamedTuple):
    """A head record holding a mapped column's name, and how many of the mapped columns' names it holds."""

    line: int
    skip: int
    delimiter: str
    named: int


def _head_record_under(
    source: Path, column: str, columns: Collection[str], *, delimiter: str, encoding: str
) -> _HeadRecord | None:
    """The first head record of a file split on `delimiter` that names `column` and the most of `columns`.

    `Date;2025-04-30` in a preamble names one, and starting there was refused for the next column.
    """
    wanted = set(columns)
    best: _HeadRecord | None = None
    try:
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            reader = csv.reader(stream, delimiter=delimiter, strict=True)
            start = 1
            for index in range(_HEADER_SEARCH_RECORDS):
                record = next(reader, None)
                if record is None:
                    break
                cells = {_normalize_header(cell) for cell in record}
                if column in cells and len(cells & wanted) > (best.named if best is not None else 0):
                    best = _HeadRecord(start, index, delimiter, named=len(cells & wanted))
                    if best.named == len(wanted):
                        break
                start = reader.line_num + 1
    except (OSError, UnicodeDecodeError, csv.Error):
        pass
    return best


def _header_further_down(
    source: Path, column: str, columns: Collection[str], *, delimiter: str, detected: bool, encoding: str
) -> _HeadRecord | None:
    """The head record that starts the header of a file whose header row lacks the mapped `column`.

    Only that refusal calls this: when a preamble pushed the header down, the
    record's index is the `--csv skip=` value that starts the header there. A
    typed `delimiter` is the only one tried; a `detected` one was chosen by
    the preamble, and a title of one cell above a `;` header chose `,`, under
    which no record holds the column (w1/747). Under another separator than
    the one in force, a header row has to name two of the mapped columns. The
    record naming the most goes first, then one under the separator in force,
    then one under the separator detected at its own skip, which the next run
    uses, then the first in the file.
    """
    found = _head_record_under(source, column, columns, delimiter=delimiter, encoding=encoding)
    if not detected or (found is not None and found.named == len(set(columns))):
        return found
    others = (
        _head_record_under(source, column, columns, delimiter=other, encoding=encoding)
        for other in _CANDIDATE_DELIMITERS
        if other != delimiter
    )
    return max(
        [record for record in (found, *others) if record is not None and (record is found or record.named > 1)],
        key=lambda record: (
            record.named,
            record is found,
            record.delimiter == detect_delimiter(source, encoding, record.skip),
            -record.skip,
        ),
        default=None,
    )


def _header_line(source: Path, *, skip: int, delimiter: str, encoding: str) -> int | None:
    """The line of the header row after `skip` records, as `open_records` reads it: past any blank lines."""
    try:
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            reader = csv.reader(stream, delimiter=delimiter, strict=True)
            start = 1
            for index, record in enumerate(reader):
                if index >= skip and any(cell.strip() for cell in record):
                    return start
                start = reader.line_num + 1
    except (OSError, UnicodeDecodeError, csv.Error):
        pass
    return None


class CsvImporter:
    """A column-mapping importer with the Beangulp shape (`name = "csv"`)."""

    name = "csv"

    def __init__(
        self,
        *,
        account: str,
        mapping: CsvMapping,
        date_format: str = "%Y-%m-%d",
        rules: list[CsvRule] | None = None,
        default_account: str = "Expenses:Uncategorized",
        currency: str | None = None,
        known_currencies: frozenset[str] | None = None,
        source_open: bool = False,
        source_currencies: Collection[str] | None = None,
        delimiter: str | None = None,
        encoding: str = "utf-8",
        account_roots: Collection[str] | None = None,
        forced_decimal_comma: bool | None = None,
        skip: int = 0,
        delimiter_source: str = "--delimiter",
        ledger: Path | None = None,
        unread_root: Callable[[], str | None] = lambda: None,
        time_per_row: bool = False,
        headerless: bool = False,
        recalled_settings: str | None = None,
    ) -> None:
        self._delimiter_source = delimiter_source
        # Read off the file rather than typed: another one may split the rows below a title (w1/747).
        self._delimiter_detected = delimiter is None or delimiter_source == "detected"
        # `--csv header=none`: the mapping names columns by position (w1/540).
        self._headerless = headerless
        # A remedy to paste names the ledger it is about (w5/838, as w5/619).
        self._bea = bea_command(ledger) if ledger is not None else "bea"
        # What to run instead of an `add open` when an encrypted ledger nearby may open the account (w1/702).
        self._unread_root = unread_root
        if not _has_year_directive(date_format):
            shorthand = _locale_shorthand(date_format)
            if shorthand is not None:
                example = "'%m/%d/%y'" if shorthand == "%x" else "'%a %b %d %H:%M:%S %Y'"
                raise UsageError(
                    f"--date-format {date_format!r} uses the locale shorthand {shorthand}, whose layout depends on "
                    "the platform's locale, so it is not accepted. Spell the file's date out with an explicit year "
                    f"directive (%Y, %y or %G), for example {example}."
                )
            raise UsageError(
                f"--date-format {date_format!r} has no year directive (%Y, %y or %G), so every row would be read "
                "as 1900. Pass a format that reads the file's year (for example '%d/%m/%Y'), or add the year to "
                "the file's dates first."
            )
        self._account = account
        # The ledger's root names; a category under any other root is a label.
        self._account_roots = account_roots
        self._mapping = mapping
        self._delimiter = delimiter
        self._encoding = encoding
        self._skip = skip
        self._date_format = date_format
        self._clocked = _has_hour_directive(date_format)
        # A timed column bea inferred: the format's date reads each cell's
        # date, and each row's time is read on its own, as inference read it,
        # not through the first row's suffix (w1/417). A typed format stays
        # exact strptime.
        self._timed: tuple[str, str] | None = None
        if time_per_row:
            split = re.search(r"(?P<sep>T|\s)%[HI]", date_format)
            if split is None:
                raise UsageError(f"--time-per-row needs a --date-format that reads a time of day; got {date_format!r}.")
            self._timed = (date_format[: split.start()], "T" if split["sep"] == "T" else " ")
        self._rules = rules or []
        self._default_account = default_account
        self._currency = currency
        # Commodities a constant `currency=CODE` may name; None skips the check.
        self._known_currencies = known_currencies
        self._source_open = source_open
        # The commodities the source account's `open` allows; None for any.
        self._source_currencies = source_currencies
        # On a run from memory, the remembered flags beside --csv and
        # --account: a pasted --csv replays none of them (w1/644).
        self._recalled_settings = recalled_settings
        self._source: Path | None = None
        # The mapped currency column, when any row fills it: a constant in
        # its place would relabel those rows (w1/644).
        self._row_currency_column: str | None = None
        # Set by _check_columns when the currency mapping names a commodity
        # rather than a column the file has.
        self._constant_currency: str | None = None
        # Currency cells read as a commodity they spell in another case, for one note (w1/757).
        self._recased: dict[str, str] = {}
        # What the preview says of how the rows' commodities were read, once extraction ran.
        self.currency_notes: list[str] = []
        # Of a single amount column, each row's amount and whether it is worded as a payment (`reversed_signs`).
        self.signed_rows: list[tuple[Decimal, bool]] = []
        # A column of fees that the amounts leave out, as the file's own balance shows (w32/004).
        self.unbooked_fees: UnbookedFees | None = None
        self._decimal_comma = False
        # Each amount column's own convention when it is inferred: a debit
        # column's `1,234` is thousands whatever the credit column's `0,50` is (w5/895).
        self._decimal_by_column: dict[str, bool] = {}
        # A `--csv decimal=` choice: skips the column vote, and an explicit
        # choice is never second-guessed with an ambiguity note.
        self._forced_decimal_comma = forced_decimal_comma
        # A dot-only column read as decimals in a zero-decimal currency, for
        # the caller to report once.
        self.ambiguous_dot_amounts: str | None = None
        self.skipped_blank_rows = 0
        # Physical lines that repeat the header exactly (page breaks), for
        # the caller to report once.
        self.skipped_repeated_headers: list[int] = []
        # Rows a mapped status column marks pending, each summarized for the
        # note; and, with none mapped, a column that marks some pending (w5/614).
        self.skipped_pending: list[str] = []
        self.skipped_unposted: list[str] = []
        # The mapped status column, and its values read as neither posted nor
        # pending, in file order: those rows are imported as posted (w1/597).
        self.status_column: str | None = None
        self.unread_statuses: dict[str, None] = {}
        # Rows the mapped direction column says moved no money, by line, each summarized for the note.
        self.skipped_no_money: list[tuple[int, str]] = []
        self._account_names: dict[str, bool] = {}
        self.pending_column: tuple[str, int] | None = None
        # Category values that were not account names, for the caller to report once.
        self.rejected_categories: Counter[str] = Counter()
        # Rows whose category names the source account itself (w5/468).
        self.source_categories = 0
        # Rows written with no payee and no narration, by number, for the
        # caller to count once (w1/616).
        self.textless_rows: list[int] = []
        # Each row as the rules met it, for `misread_rules`.
        self.ruled_rows: list[RuledRow] = []

    def identify(self, filepath: str) -> bool:
        return True

    def account(self, filepath: str) -> str:
        return self._account

    def _dot_ambiguity(
        self, numbered: list[tuple[int, int, dict[str, str]]], amount_columns: list[str], columns: dict[str, str]
    ) -> str | None:
        """A note when dot-grouped-looking amounts read as decimals in a zero-decimal currency.

        Only the unresolved point reading is suspect: comma mode already read
        the dots as groups. A mapped currency column posts each row in its own
        commodity, so no one currency can indict the column.
        """
        if columns.get("currency") and not self._constant_currency:
            return None
        currency = self._constant_currency or self._currency
        if currency not in _ZERO_DECIMAL_CURRENCIES:
            return None
        examples = [
            (header, example)
            for header in amount_columns
            if not self._comma_for(header)
            and (example := _dot_ambiguous_example([row.get(header, "") for _, _, row in numbered])) is not None
        ]
        if not examples:
            return None
        return _dot_ambiguity_note(examples, currency)

    def _cell(self, row: dict[str, str], where: str, field: str, *, exact: bool = False) -> str:
        column = self._mapping.column(field)
        if column is None:
            return ""
        if column not in row:
            raise UsageError(f"{where}: the mapping names column {column!r} for {field}, which the CSV lacks.")
        if exact:
            return row[column]
        text = row[column].strip()
        return text[1:].strip() if field in _GUARDED_TEXT_FIELDS and text.startswith("'") else text

    def _check_columns(self, source: Path, headers: list[str], category_header: str | None) -> None:
        """Every column this run reads must exist exactly once, or a row could silently take the wrong cell."""
        counts = Counter(headers)
        wanted = dict(self._mapping.columns)
        # `currency=EUR` on a file with no `EUR` column is a constant, not a
        # typo: a foreign-currency export that names its commodity nowhere used
        # to be importable only by editing the bank's own file.
        constant = wanted.get("currency")
        # Nor is it the amount column a header happens to be named after: an
        # amount column `EUR` holding `-€12.50` was read as its own currency,
        # so the advice to pass `currency=EUR` could not be followed (w5/1021).
        amounts = {wanted.get(role) for role in ("amount", "debit", "credit")}
        if (
            constant is not None
            and (counts[constant] == 0 or constant in amounts)
            and is_commodity(constant)
            and _lookalike_header(constant, headers) is None
        ):
            # A constant relabels every row's money, so it must be a
            # commodity the ledger already knows, not any capitalized word.
            if self._known_currencies is not None and constant not in self._known_currencies:
                raise UsageError(
                    f"currency={constant} names no column of {source.name} and no commodity this ledger "
                    f"knows. Map the file's currency column, or declare it first: "
                    f"{self._bea} add commodity --date YYYY-MM-DD --currency {constant}."
                )
            self._constant_currency = constant
            del wanted["currency"]
        if category_header is not None:
            wanted.setdefault("category", category_header)
        for role, column in wanted.items():
            if counts[column] == 0 and self._headerless:
                raise UsageError(
                    f"The mapping names column {column} for {role}, but the rows of {source.name} have "
                    f"{len(headers)} column{'s' if len(headers) != 1 else ''}; positions count from 1."
                )
            if counts[column] == 0:
                used = self._delimiter or detect_delimiter(source, self._encoding, self._skip)
                # Before the one-column advice: that column can be a quoted title above the header (w1/747).
                found = _header_further_down(
                    source,
                    column,
                    wanted.values(),
                    delimiter=used,
                    detected=self._delimiter_detected,
                    encoding=self._encoding,
                )
                if found is not None and (found.skip, found.delimiter) != (self._skip, used):
                    keys, separator = self._skipping(source, found)
                    raise UsageError(
                        f"The mapping names column {column!r} for {role}, which {source.name}'s header lacks — "
                        f"but {source.name} has {column!r} on line {found.line}{separator}. "
                        f"Pass --csv {keys} to start the header there."
                    )
                other = unsplit_header(headers, self._delimiter)
                if other is not None:
                    # A forced delimiter that does not split the header read as
                    # a missing `Date` column, plainly present (w5/622).
                    # In the spelling the delimiter was given in: `--delimiter`
                    # beside a `--csv …,delimiter=` refuses as conflicting (w5/845).
                    remedy = (
                        f"Change delimiter= in --csv to {_shown_delimiter(other)}, or remove it so bea detects it."
                        if self._delimiter_source == "--csv"
                        else f"Pass --delimiter {_shown_delimiter(other)}, or omit --delimiter so bea detects it."
                    )
                    raise UsageError(
                        f"{source.name}'s header was read as one column ({headers[0]!r}) with delimiter "
                        f"{_shown_delimiter(self._delimiter)}, but it looks {_SEPARATOR_NAMES[other]}-separated. "
                        + remedy
                    )
                lookalike = _lookalike_header(column, headers)
                hint = f" Did you mean {lookalike!r}? Column names are case-sensitive." if lookalike else ""
                if not hint and column.isdigit():
                    # A position names a column only in a file with no header row (w1/540).
                    hint = " To name columns by position in a file with no header row, add header=none to --csv."
                # The header row lacks it, not the file: past the search a
                # preamble can still hide the header (w1/609).
                header = _header_line(source, skip=self._skip, delimiter=used, encoding=self._encoding)
                where = f" (line {header})" if header is not None else ""
                raise UsageError(
                    f"The mapping names column {column!r} for {role}, which {source.name}'s header row{where} "
                    f"lacks.{hint}"
                )
            if counts[column] > 1:
                raise UsageError(
                    f"Column {column!r} appears {counts[column]} times in the header of {source.name}, so {role} "
                    "is ambiguous. Rename the duplicates so each mapped column is unique. Nothing was written."
                )

    def _comma_for(self, column: str) -> bool:
        return self._decimal_by_column.get(column, self._decimal_comma)

    def _parse_decimal(self, where: str, column: str, value: str) -> Decimal:
        comma = self._comma_for(column)
        try:
            return _parse_amount_cell(where, column, value, decimal_comma=comma)
        except UsageError:
            if self._forced_decimal_comma is None:
                raise
            try:
                _parse_amount_cell(where, column, value, decimal_comma=not comma)
            except UsageError:
                pass
            else:
                raise self._other_convention(where, column, value) from None
            raise

    def _other_convention(self, where: str, column: str, value: str) -> UsageError:
        """The refusal of a cell only the convention `decimal=` rules out can read.

        "Accepted: plain decimals (1000.50)" was the answer to `-40.10` when a
        remembered `decimal=comma` was what refused it (w1/746).
        """
        says, other = ("comma", "point") if self._forced_decimal_comma else ("point", "comma")
        change = f"Write decimal={other} in its place, or leave it out so bea reads the column."
        if self._recalled_settings is not None:
            # Keys alone go on top of the remembered mapping; the others in force stay beside it.
            keys = [f"decimal={other}"]
            if self._mapping.sign != "bank":
                keys.append(f"sign={self._mapping.sign}")
            if self._encoding != "utf-8":
                keys.append(f"encoding={self._encoding}")
            if self._skip:
                keys.append(f"skip={self._skip}")
            change = f"Pass --csv {','.join(keys)} if this file writes a decimal {other}."
        return UsageError(
            f"{where}: cannot parse amount {value!r} in column {column!r} with a decimal {says}, as "
            f"--csv decimal={says} says to. {change}"
        )

    def _names_account(self, category: str) -> bool:
        """Whether a category cell names an account the way the loader reads one, under the ledger's roots.

        `is_valid` is stricter than the loader: `Expenses:Kค่า` or a CJK leaf
        opens and loads, and the row went to Uncategorized as "not an account
        name" while a rule naming it worked (w5/830). Cached: the loader is
        asked once per distinct cell.
        """
        known = self._account_names.get(category)
        if known is None:
            try:
                parse_account(category, self._account_roots)
            except UsageError:
                known = False
            else:
                known = True
            self._account_names[category] = known
        return known

    def _pair_number(self, row: dict[str, str], where: str) -> Decimal:
        """The signed amount of a row mapped as a debit/credit pair.

        A debit is money leaving the source account and a credit money arriving,
        whichever sign the bank printed on the cell: many exports print the
        outflow column negative already, and negating that a second time booked
        every outflow as income. So the direction comes from the column and only
        the magnitude from the cell.

        A cell that parses to zero is an empty cell for the "exactly one" rule —
        banks routinely zero-fill the unused side — and a row whose two cells are
        both zero is a zero amount, exactly as the single-amount path treats
        `0.00`.
        """
        columns = self._mapping.columns
        parsed: list[tuple[str, Decimal]] = []
        for side in ("debit", "credit"):
            text = self._cell(row, where, side)
            if text.strip():
                parsed.append((side, self._parse_decimal(where, columns[side], text)))
        nonzero = [(side, number) for side, number in parsed if number]
        if not parsed or len(nonzero) > 1:
            raise UsageError(f"{where}: fill exactly one of {columns['debit']!r} or {columns['credit']!r}.")
        if not nonzero:
            return parsed[0][1].copy_abs()
        side, number = nonzero[0]
        magnitude = number.copy_abs()
        return magnitude if side == "credit" else _negated(magnitude)

    def _skipping(self, source: Path, found: _HeadRecord) -> tuple[str, str]:
        """The `--csv` value that starts the header at `found`, and how the refusal says that record was read.

        Pasted alone, `skip=` reads the mapping off the header again and drops
        what was typed beside the columns, so a run with such a key gets its
        whole mapping (w1/646). The separator is named when a run with that
        `skip=` would detect another one.
        """
        named = self._delimiter_detected and found.delimiter != detect_delimiter(source, self._encoding, found.skip)
        separator = f", read as {_SEPARATOR_NAMES[found.delimiter]}-separated" if named else ""
        keyed = (
            self._mapping.sign != "bank"
            or self._encoding != "utf-8"
            or self._forced_decimal_comma is not None
            or self._delimiter_source == "--csv"
        )
        if keyed:
            return self._spec(self._constant_currency, skip=found.skip, delimiter=found.delimiter), separator
        parts = [f"skip={found.skip}"] if found.skip or self._skip else []
        if named:
            parts.append(f"delimiter={'comma' if found.delimiter == ',' else _shown_delimiter(found.delimiter)}")
        return ",".join(parts), separator

    def _spec(
        self,
        currency: str | None,
        *,
        skip: int | None = None,
        delimiter: str | None = None,
        direction: str | None = None,
    ) -> str:
        """This run's whole `--csv` value for a shell, with `currency` in place of any `currency=` it has.

        `currency=EUR` alone is refused, as `currency=` needs its mapping beside it (w1/644).
        `skip` and `delimiter` replace the run's own; `direction` is added, in place of a `sign=ledger`.
        """
        skip = self._skip if skip is None else skip
        parts = ["header=none"] if self._headerless else []
        parts += [
            f"{role}={_spec_column(column)}"
            for role, column in self._mapping.columns.items()
            if role != "currency" or (currency is None and column != self._constant_currency)
        ]
        if currency is not None:
            parts.append(f"currency={currency}")
        if direction is not None:
            parts.append(f"direction={_spec_column(direction)}")
        elif self._mapping.sign != "bank":
            parts.append(f"sign={self._mapping.sign}")
        if skip:
            parts.append(f"skip={skip}")
        return self._shell_spec(parts, delimiter or self._delimiter or ",", skip)

    def _shell_spec(self, parts: Sequence[str], delimiter: str, skip: int) -> str:
        """`--csv` parts and how this run reads the file after `skip` records, quoted for a shell."""
        parts = list(parts)
        if self._encoding != "utf-8":
            parts.append(f"encoding={self._encoding}")
        if self._forced_decimal_comma is not None:
            parts.append(f"decimal={'comma' if self._forced_decimal_comma else 'point'}")
        spec = shlex.quote(",".join(parts))
        if delimiter != ",":
            return f"{spec},delimiter={_shown_delimiter(delimiter)}"
        detected = detect_delimiter(self._source, self._encoding, skip) if self._source is not None else ","
        return spec if detected == "," else f"{spec},delimiter=comma"

    def naming(self, currency: str | None) -> str:
        """How to name the row's commodity, as options to paste: `currency`, or `CODE` to fill in."""
        if self._row_currency_column is not None:
            return f"write {currency or 'its commodity'} in the row's {self._row_currency_column!r} cell of the export"
        return f"name the commodity with {self._same_account(currency or 'CODE')}"

    def _same_account(self, currency: str) -> str:
        """The options that import the file into this account again, with `currency` as its `currency=`."""
        return self._again(self._spec(currency))

    def _again(self, spec: str) -> str:
        """The options that import the file into this account again with `spec` as its `--csv` value."""
        recalled = self._recalled_settings
        flags = "" if recalled is None else f" --account {shlex.quote(self._account)}{recalled and f' {recalled}'}"
        return f"--csv {spec}{flags}"

    def other_account(self, currency: str | None) -> str:
        """The options that import the file into another account, open for `currency`.

        Another `--account` recalls no mapping, and a constant `currency=`
        in the mapping would go on naming the wrong commodity, so either
        brings the whole `--csv` along.
        """
        constant = self._constant_currency
        recalled = self._recalled_settings
        if recalled is None and constant in (None, currency):
            return "--account ACCOUNT"
        spec = self._spec(currency if constant is not None else None)
        return f"--csv {spec} --account ACCOUNT{recalled and f' {recalled}' or ''}"

    def _contradiction(self, where: str, stated: str, named: Sequence[str], currency: str) -> UsageError:
        """The refusal for a row whose file states one of `named` while the row would post `currency`.

        `currency=` cannot succeed on a source account whose `open` leaves the
        stated commodity out, so there an account open for it comes first (w1/644).
        """
        allowed = self._source_currencies
        first = next((name for name in named if allowed is not None and name in allowed), named[0])
        lead = f"{where}: {stated}, but the row would post {currency}"
        naming = self.naming(first)
        if self._row_currency_column is not None:
            return UsageError(f"{lead}. {naming[0].upper()}{naming[1:]}. Nothing was written.")
        if allowed is not None and first not in allowed:
            return UsageError(
                f"{lead}, and {self._account} is open for {', '.join(sorted(allowed))} only. Import the file into an "
                f"account open for {first} with {self.other_account(first)} ({self._bea} add open --account ACCOUNT "
                f"--currency {first} --date YYYY-MM-DD opens one), or add {first} to the open directive of "
                f"{self._account}, then {naming}. Nothing was written."
            )
        unknown = self._known_currencies is not None and first not in self._known_currencies
        declare = f" (after {self._bea} add commodity --date YYYY-MM-DD --currency {first})" if unknown else ""
        account = first if len(named) == 1 else f"one of {_or_listing(named)}"
        return UsageError(
            f"{lead}. {naming[0].upper()}{naming[1:]}{declare}, or import the file into an account open for "
            f"{account} with {self.other_account(first)}. Nothing was written."
        )

    def _known_code(self, cell: str) -> str | None:
        """The commodity a cell names in any case, if the ledger or ISO 4217 knows it.

        Stripe's reports write `usd`. No commodity has a lowercase letter, so
        the cell can mean no other one; but `points` may be a word, so a code
        nobody knows is not made up from it (w1/757).
        """
        text = cell.strip()
        code = text.upper()
        known = code in _iso_currencies() or code in (self._known_currencies or ())
        return code if known and text.isascii() else None

    def _unread_cell_remedy(self, cell: str, column: str, numbered: list[tuple[int, int, dict[str, str]]]) -> str:
        """What to do about a currency cell that names no commodity."""
        code = cell.upper()
        if cell.isascii() and is_commodity(code):
            return (
                f"Did you mean {code!r}? Neither this ledger nor ISO 4217 knows it, so bea does not guess. If it is "
                f"your commodity, declare it with {self._bea} add commodity --date YYYY-MM-DD --currency {code}, "
                f"and bea reads {cell!r} as it. Otherwise {self.naming(None)}."
            )
        naming = self.naming(None)
        advice = f"{naming[0].upper()}{naming[1:]}"
        if len({text for _, _, row in numbered if (text := row.get(column, "").strip())}) == 1:
            # The same words on every row: a bank writes them again next month.
            advice += f", or, if every row is in one commodity, pass {self._same_account('CODE')}"
        return f"{advice}."

    def _unread_currency_columns(
        self, headers: list[str], rows: Sequence[dict[str, str]], amount_columns: Sequence[str]
    ) -> list[str]:
        """The columns the mapping leaves out that say what currency its amounts are in.

        A column counts when its header has a word for currency and a cell is
        a code, or when every row has an ISO 4217 code in it, which is all
        there is to go by in a file with no header row. Of several, the one
        whose header goes with the amount's is meant: `Converted Currency` for
        `Converted Amount`, and for `Amount` the plain `Currency`. One that
        names other money (`Local currency` beside `Amount`) is not.
        """
        mapped = self._mapping.columns.values()
        if self._constant_currency is None and "currency" in self._mapping.columns:
            return []
        amount_words = set().union(*(_header_words(column) for column in amount_columns))
        amount_money = set(_OTHER_MONEY.findall(" ".join(amount_words)))
        ranks: dict[str, tuple[int, int]] = {}
        for header in headers:
            # A blank name is one no `--csv` line can give.
            if not header or header in mapped:
                continue
            cells = [row.get(header, "").strip() for row in rows]
            words = _header_words(header)
            if words.isdisjoint(_CURRENCY_WORDS):
                cased = all(map(str.isupper, cells)) or all(map(str.islower, cells))
                holds_codes = cased and all(cell.upper() in _iso_currencies() for cell in cells)
            else:
                holds_codes = any(map(self._known_code, cells))
            if holds_codes and set(_OTHER_MONEY.findall(" ".join(words))) <= amount_money:
                words -= _CURRENCY_WORDS
                ranks[header] = (-len(words & amount_words), len(words - amount_words))
        best = min(ranks.values(), default=None)
        return [header for header, rank in ranks.items() if rank == best]

    def _note_currencies(
        self,
        source: Path,
        headers: list[str],
        numbered: list[tuple[int, int, dict[str, str]]],
        entries: list[Any],
        unread: list[str],
    ) -> None:
        """Collect what the preview says of how the rows' commodities were read.

        A mapping without the file's currency column booked a `eur` sale of
        38.59 as 38.59 USD without a word (w1/757). It stays a note, where an
        amount cell with a `€` is refused: that sign is about that amount,
        but a card's `Currency` is as often the purchase's, beside an amount
        settled in the account's own, and no cell says which. `currency=USD`
        answers it for good, and its note then counts the rows in.
        """
        if self._recased:
            read = _sampled([f"{cell!r} as {code}" for cell, code in self._recased.items()], 3)
            self.currency_notes.append(
                f"Read {read} in column {self._row_currency_column!r}: commodities are written in capitals."
            )
        said: dict[str, str] = {}
        rows: list[int] = []
        for (number, _line, row), entry in zip(numbered, entries, strict=True):
            codes = {code: column for column in unread if (code := self._known_code(row.get(column, "")))}
            # An amount that states its own currency was held against the row already.
            if codes and entry.postings[0].units.currency not in codes and "_csv_currency_column" not in entry.meta:
                said.update(codes)
                rows.append(number)
        constant = self._constant_currency
        if constant is None and not rows:
            return
        column = next(iter(said.values()), "")
        listed = f"row{'s' if len(rows) > 1 else ''} {_sampled(rows, 5)}"
        if constant is not None:
            beside = f", {listed} included, where column {column!r} says {_sampled([*said], 3)}" if rows else ""
            self.currency_notes.append(
                f"currency={constant} names no column of {source.name}, so every row posts in {constant}{beside}."
            )
            return
        # A repeated name (`Amount,Currency,Fee,Currency`) maps no column until it is changed.
        first = "rename the other column of that name, then " if headers.count(column) > 1 else ""
        self.currency_notes.append(
            f"{len(rows)} row(s) post in {self._currency}, but column {column!r}, which the --csv mapping leaves "
            f"out, says {_sampled([*said], 3)} there ({listed}). If that is the currency of the amounts, {first}pass "
            f"{self._same_account(_spec_column(column))}. If they are in {self._currency}, as on a card that writes "
            f"a purchase's own currency beside the settled amount, pass currency={self._currency} in its place."
        )

    def _check_stated_currencies(
        self,
        row: dict[str, str],
        where: str,
        currency: str,
        amount_columns: list[str],
        headed: dict[str, tuple[str, tuple[str, ...]]],
    ) -> str | None:
        """Refuse a row whose own currency symbol, or its column's header, is not the currency it would post.

        The symbols are stripped to parse the number; reading them back is what
        keeps a `4,50 €` cell from being written as `-4.50 USD` under a USD
        ledger, with exit 0 and a green `bea check` over the wrong commodity.
        `headed` maps each amount column whose header names a currency
        (`Amount (EUR)`, `Betrag (€)`) to the code or symbol and the
        commodities it names, which says the same of every cell (w1/559, w1/566).
        Answers the amount column that states the row's currency, if one does.
        """
        stating: str | None = None
        cells = [(name, found) for name in amount_columns for found in _cell_symbol_currencies(row.get(name, ""))]
        for column, (symbol, currencies) in cells:
            if currency in currencies:
                stating = stating or column
                continue
            if len(currencies) == 1:
                stated = symbol if currencies == (symbol,) else f"{symbol!r} ({currencies[0]})"
                raise self._contradiction(where, f"column {column!r} carries {stated}", currencies, currency)
            listing = _or_listing(currencies)
            allowed = [name for name in currencies if name in (self._source_currencies or ())]
            if self._row_currency_column is not None:
                remedy = f"Write the one it means in the row's {self._row_currency_column!r} cell of the export"
            else:
                # The one commodity this account's `open` lets the symbol mean
                # can be named; otherwise the choice is the user's (w1/645).
                remedy = (
                    f"Name the commodity with {self._same_account(allowed[0])}"
                    if len(allowed) == 1
                    else f"Import the file into an account open for one of {listing} with {self.other_account(None)}"
                )
                remedy += f", or map the file's currency column with {self._same_account('COLUMN')}"
            raise UsageError(
                f"{where}: column {column!r} carries {symbol!r} ({listing}), but the row would post "
                f"{currency}. {remedy}. Nothing was written."
            )
        for column, (written, currencies) in headed.items():
            if currency in currencies:
                stating = stating or column
                continue
            names = written if currencies == (written,) else f"{written!r} ({_or_listing(currencies)})"
            raise self._contradiction(where, f"column {column!r} names {names} in its header", currencies, currency)
        return stating

    def _check_pair_signs(self, numbered: list[tuple[int, int, dict[str, str]]]) -> None:
        """Refuse a debit or credit column whose rows disagree about the sign.

        One sign throughout means the column's own sign carries no information
        and the magnitude rule in `_pair_number` is safe. A column holding both
        `-5` and `7` does not: one of the two spellings means the opposite
        direction, and no row can say which. Naming the column and the two rows
        lets the caller map it as `amount=` — where the sign *is* the direction —
        or split it, instead of having half the export booked backwards.
        """
        columns = self._mapping.columns
        for side in ("debit", "credit"):
            column = columns.get(side)
            if column is None:
                continue
            first: dict[bool, int] = {}
            for row_number, line, row in numbered:
                text = row.get(column, "")
                if not text.strip():
                    continue
                number = self._parse_decimal(_at(row_number, line), column, text)
                if number:
                    first.setdefault(number < 0, row_number)
                if len(first) == 2:
                    negative, positive = first[True], first[False]
                    raise UsageError(
                        f"Column {column!r} mixes signs: row {negative} is negative and row {positive} "
                        f"is positive, so no row says which direction the sign means. A {side} column posts "
                        f"by magnitude and must use one sign; map the column with amount= if its sign "
                        f"carries the direction."
                    )

    def _refuse_unmapped_direction(
        self,
        source: Path,
        headers: list[str],
        numbered: list[tuple[int, int, dict[str, str]]],
        category_header: str | None,
    ) -> None:
        """Refuse an unmapped direction-shaped column when the amounts carry no sign, or when it marks a `Memo` row.

        Unsigned magnitudes beside a DEBIT/CREDIT column would otherwise book
        every debit as money in, exit 0. Full words (DEBIT/CREDIT, 支出/收入,
        Soll/Haben) indict a column whatever its header; abbreviations, OUT/IN
        and S/H need a direction-shaped header too, so a Grade column of C/D, a
        Note column of In/Out or a Size column of S/H stays silent. A blank
        header counts as direction-shaped, since nothing names the column
        anything else, and as no `--csv` name reaches it, its refusal gives
        the whole mapping by position (w1/625). Neutral rows (Wise's NEUTRAL)
        do not clear a column that otherwise holds direction words. With
        `sign=ledger` already in the mapping the repair is a replacement, since
        `direction=` refuses the pair (w5/918).

        Signed amounts carry their own direction, making the column redundant,
        except where it says that a row moved no money: PayPal's invoice of
        200.00 was booked as income when it was sent and again when it was
        paid (w1/759).
        """
        columns = self._mapping.columns
        rows = [row for _, _, row in numbered]
        signs = (_split_amount_sign(row.get(columns["amount"], "")) for row in rows)
        signed = any(sign == "-" or negations for sign, _core, negations in signs)
        mapped = set(columns.values())
        delimiter = self._delimiter or detect_delimiter(source, encoding=self._encoding, skip=self._skip)
        header_skip, blank = (
            _blank_headed_cells(
                source, {line for _, line, _ in numbered}, skip=self._skip, delimiter=delimiter, encoding=self._encoding
            )
            if "" in headers
            else (0, {})
        )
        ledger_sign = self._mapping.sign == "ledger"
        for position, header in enumerate(headers, 1):
            if header in mapped:
                continue
            cells = [row.get(header, "") for row in rows] if header else blank.get(position, [])
            if any(word and word.casefold() not in _DIRECTION_COLUMN_WORDS for word in map(str.strip, cells)):
                continue
            directed = [word for word in map(str.strip, cells) if word.casefold() in _DIRECTION_WORDS]
            title = "".join(char for char in header.casefold() if char.isalnum())
            named = not header or title in _DIRECTION_HEADERS
            full = any(word.casefold() in _FULL_DIRECTION_WORDS for word in directed)
            if not (named or full) or not (directed or title == _BALANCE_IMPACT_HEADER):
                continue
            if signed or not directed:
                spec = (
                    self._spec(self._constant_currency, direction=header)
                    if header
                    else self._positional_spec(headers, category_header, header_skip, position, delimiter)
                )
                self._refuse_booked_memos(f"Column {repr(header) if header else position}", cells, numbered, spec)
                continue
            reason = (
                "a column of words should decide each row's direction"
                if ledger_sign
                else "every debit would book as money in"
            )
            found = (
                f"looks like a direction column ({directed[0]!r}, ...): its values are only direction words, and "
                f"the amounts carry no sign, so {reason}."
            )
            if not header:
                spec = self._positional_spec(headers, category_header, header_skip, position, delimiter)
                instead = " in place of sign=ledger" if ledger_sign else ""
                raise UsageError(
                    f"Column {position} {found} Its header is blank, so no --csv name reaches it: map the file by "
                    f"position, counting from 1, with direction={position}{instead} ({_DIRECTION_WORD_LIST}): "
                    f"--csv {spec}."
                )
            if ledger_sign:
                raise UsageError(
                    f"Column {header!r} {found} Replace sign=ledger with direction={header} in the --csv mapping "
                    f"({_DIRECTION_WORD_LIST}); the two cannot be combined."
                )
            raise UsageError(
                f"Column {header!r} {found} Add direction={header} to the --csv mapping ({_DIRECTION_WORD_LIST})."
            )

    def _refuse_booked_memos(
        self, column: str, cells: Sequence[str], numbered: list[tuple[int, int, dict[str, str]]], spec: str
    ) -> None:
        """Refuse a file whose unmapped direction column says that rows about to be booked moved no money.

        `spec` is the mapping that leaves them out. It also takes every other
        row's sign from the column, so where the amounts' own signs say
        otherwise the refusal says that and gives the other way on (w1/759).
        """
        amount_column = self._mapping.columns["amount"]
        booked: list[tuple[int, str]] = []
        turned: list[str] = []
        word = ""
        for (number, line, row), cell in zip(numbered, cells, strict=True):
            where = _at(number, line)
            try:
                amount = self._parse_decimal(where, amount_column, row.get(amount_column, ""))
            except UsageError:
                # Refused by its own row once the column is settled.
                continue
            if moves_no_money(cell):
                # `0.00` moves nothing either way: PayPal's Fee on an invoice sent.
                if amount:
                    word = word or cell.strip()
                    booked.append((line, _row_summary(row, self._mapping.columns)))
            elif cell.strip().casefold() in _DIRECTION_WORDS:
                posts = _negated(amount) if self._mapping.sign == "ledger" else amount
                directed = _directed_number(amount, cell, where, column)
                if posts != directed:
                    turned.append(f"line {line}, {cell.strip()!r}, posts {directed} and not {posts}")
        if not booked:
            return
        otherwise = (
            f" That takes every amount's sign from the column too, which changes {len(turned)} of them "
            f"({_sampled(turned, 1)}): if the signs are right as they are, delete the {word!r} lines from the export "
            "instead."
            if turned
            else ""
        )
        raise UsageError(
            f"{column} marks {len(booked)} row(s) {word!r}, a word for a row that moves no money, and this mapping "
            f"would book them: {listed_lines(booked)}. To leave them out, pass {self._again(spec)}."
            f"{otherwise} Nothing was written."
        )

    def _direction_remedy(self, numbered: list[tuple[int, int, dict[str, str]]]) -> str:
        """What to do about a direction cell that bea cannot read."""
        column = self._mapping.columns["direction"]
        cells = (row.get(column, "").strip().casefold() for _, _, row in numbered)
        if self.skipped_no_money or not _DIRECTION_COLUMN_WORDS.isdisjoint(cells):
            return "Write the one it means in that cell of the export, or delete the line if the row moved no money."
        return (
            "No cell of that column is one of them: map the column that says each row's direction, or leave "
            "direction= out if the amounts carry signs."
        )

    def _undirected(self, where: str, cell: str, numbered: list[tuple[int, int, dict[str, str]]]) -> UsageError:
        """The refusal of a row that the export gives no direction, though its money can have moved (w1/759).

        Only the person knows what a conversion or a withdrawal did to this
        account, so the refusal asks that, in the words the file writes.
        """
        column = self._mapping.columns["direction"]
        words = {row.get(column, "").strip().casefold() for _, _, row in numbered}
        out, into = next(
            (pair for pair in _DIRECTION_PAIRS if not words.isdisjoint(map(str.casefold, pair))),
            _UNDIRECTED_WORDS[cell.casefold()],
        )
        lines = [line for _, line, row in numbered if row.get(column, "").strip().casefold() in _UNDIRECTED_WORDS]
        others = f" The file has {len(lines)} such rows (lines {_sampled(lines, 20)})." if len(lines) > 1 else ""
        return UsageError(
            f"{where}: {cell!r} in column {column!r} says neither money out nor money in, but such a row can have "
            f"moved money: a conversion, a withdrawal, a transfer between your own accounts. In the export, write "
            f"{out} in that cell if the amount left {self._account} or {into} if it came in, or delete the line if "
            f"it did neither.{others} Nothing was written."
        )

    def _positional_spec(
        self, headers: list[str], category_header: str | None, skip: int, direction: int, delimiter: str
    ) -> str:
        """This run's `--csv`, each column named by its position under `header=none`, with `direction=` added.

        What a blank-headed direction column needs (w1/625). `skip=` passes
        the header row too, or `header=none` reads it as the first
        transaction (w1/554); `sign=ledger` gives way to `direction=`, which
        refuses the pair. A constant `currency=EUR` stays a commodity, and a
        `Category` column read by its name gets its position.
        """
        roles = dict(self._mapping.columns)
        if category_header is not None:
            roles.setdefault("category", category_header)
        parts = ["header=none", f"skip={skip}"]
        for role, column in roles.items():
            constant = role == "currency" and column == self._constant_currency
            parts.append(f"{role}={column if constant else headers.index(column) + 1}")
        parts.append(f"direction={direction}")
        return self._shell_spec(parts, delimiter, skip)

    def _is_blank_row(self, row: dict[str, str], headers: set[str]) -> bool:
        """Whether every mapped cell in the row is empty or whitespace."""
        return all(not (row.get(header) or "").strip() for header in headers)

    def extract(self, filepath: str, existing: Any) -> list[Any]:
        from beancount.core.amount import Amount
        from beancount.core.data import Posting, Transaction, new_metadata

        columns = self._mapping.columns
        category_header = columns.get("category")
        rows: list[Any] = []
        source = self._source = Path(filepath)
        with open_records(
            source, delimiter=self._delimiter, encoding=self._encoding, skip=self._skip, headerless=self._headerless
        ) as (headers, records):
            if category_header is None:
                category_header = next((h for h in headers if h.casefold() == "category"), None)
            self._check_columns(source, headers, category_header)
            materialized = list(records)
            amount_columns = [columns[field] for field in ("amount", "debit", "credit") if field in columns]
            known = self._known_currencies or frozenset()
            headed = {
                column: named for column in amount_columns if (named := _header_currency(column, known)) is not None
            }
            blank_headers = {
                column
                for role, column in columns.items()
                if not (role == "currency" and column == self._constant_currency)
            }
            if category_header is not None:
                blank_headers.add(category_header)
            # Number the data rows once, up front, and hand both numbers down.
            # Diagnostics quote the ordinal — the same one the preview's `ROW`
            # column shows — while `line` is the physical file line, which
            # entry metadata genuinely needs. Deriving the two separately is
            # what let them drift: the errors reconstructed the file line and
            # labelled it `Row`, so the gap grew with every blank row skipped.
            # The line comes from the reader rather than the record's position,
            # because a quoted cell may contain newlines and then a record is
            # no longer a line.
            numbered: list[tuple[int, int, dict[str, str]]] = []
            status_header = self.status_column = columns.get("status")
            direction_header = columns.get("direction")
            for line, row in materialized:
                if self._is_blank_row(row, blank_headers):
                    self.skipped_blank_rows += 1
                    continue
                if _is_header_repeat(row, headers):
                    # A bank's page break: it could never be a data row (its
                    # date cell does not parse), so it is skipped, not refused.
                    self.skipped_repeated_headers.append(line)
                    continue
                if status_header is not None and is_pending(row.get(status_header)):
                    # A pending charge often posts later at another amount (a
                    # tip, a hold), and both were booked (w5/614). It waits
                    # for the export it posts in; a declined one never comes.
                    status = row.get(status_header)
                    unposted = self.skipped_unposted if never_posts(status) else self.skipped_pending
                    unposted.append(_row_summary(row, columns))
                    continue
                if direction_header is not None and moves_no_money(row.get(direction_header)):
                    # An invoice PayPal sent stands in the file with its full
                    # amount and leaves the balance as it is (w1/759).
                    self.skipped_no_money.append((line, _row_summary(row, columns)))
                    continue
                if status_header is not None and is_unread_status(row.get(status_header)):
                    self.unread_statuses[(row.get(status_header) or "").strip()] = None
                numbered.append((len(numbered) + 1, line, row))
            currency_header = columns.get("currency")
            if (
                currency_header is not None
                and self._constant_currency is None
                and any(row.get(currency_header, "").strip() for _, _, row in numbered)
            ):
                self._row_currency_column = currency_header
            if status_header is None:
                left_out = {line for line, _ in self.skipped_no_money}
                self.pending_column = _pending_column(
                    headers,
                    [row for line, row in materialized if line not in left_out and not _is_header_repeat(row, headers)],
                    columns,
                )
            # Blank cells never voted on the decimal convention anyway, so
            # skipping blank rows here changes only which number it names.
            if self._forced_decimal_comma is not None:
                self._decimal_comma = self._forced_decimal_comma
            else:
                self._decimal_by_column = {
                    header: _resolve_decimal_comma([(number, row.get(header, "")) for number, _line, row in numbered])
                    for header in dict.fromkeys(amount_columns)
                }
                self.ambiguous_dot_amounts = self._dot_ambiguity(numbered, amount_columns, columns)
            if "amount" not in columns:
                self._check_pair_signs(numbered)
            elif "direction" not in columns:
                self._refuse_unmapped_direction(source, headers, numbered, category_header)
            unread_currency = self._unread_currency_columns(headers, [row for _, _, row in numbered], amount_columns)
            kind_headers = [
                header
                for header in headers
                if "".join(char for char in header.casefold() if char.isalnum()) in _KIND_HEADERS
            ]
            for row_number, line, row in numbered:
                where = _at(row_number, line)
                date_column = columns["date"]
                try:
                    stamp = (
                        _strptime(self._cell(row, where, "date"), self._date_format)
                        if self._timed is None
                        else _timed_stamp(self._cell(row, where, "date"), *self._timed)
                    )
                except ValueError:
                    # A pending charge often has no posted date: say so when an
                    # unmapped column marks this row pending (w5/831).
                    marked = self.pending_column[0] if self.pending_column is not None else None
                    hint = (
                        f" Column {marked!r} marks this row {row.get(marked, '').strip()!r}: add status={marked} "
                        "to the --csv mapping to leave rows that are not posted out."
                        if marked is not None and is_pending(row.get(marked))
                        else _zone_name_hint(self._cell(row, where, "date"), self._date_format)
                    )
                    raise UsageError(
                        f"{where}: cannot parse date {self._cell(row, where, 'date')!r} "
                        f"in column {date_column!r} with format {self._date_format!r}.{hint}"
                    ) from None
                day = stamp.date()
                if "amount" in columns:
                    amount_column = columns["amount"]
                    amount_cell = self._cell(row, where, "amount")
                    if not amount_cell:
                        raise _empty_amount(where, amount_column, row, columns)
                    number = self._parse_decimal(where, amount_column, amount_cell)
                    if "direction" in columns:
                        direction = self._cell(row, where, "direction")
                        if direction.casefold() in _UNDIRECTED_WORDS:
                            raise self._undirected(where, direction, numbered)
                        try:
                            number = _directed_number(number, direction, where, columns["direction"])
                        except UsageError as exc:
                            raise UsageError(f"{exc} {self._direction_remedy(numbered)} Nothing was written.") from None
                else:
                    number = self._pair_number(row, where)
                if self._mapping.sign == "ledger":
                    number = _negated(number)
                cell_currency = "" if self._constant_currency else self._cell(row, where, "currency")
                if not is_commodity(cell_currency) and (code := self._known_code(cell_currency)) is not None:
                    self._recased[cell_currency] = code
                    cell_currency = code
                currency = self._constant_currency or cell_currency or self._currency
                if not currency and self._row_currency_column is not None:
                    raise UsageError(
                        f"{where}: column {self._row_currency_column!r} is blank, and neither the source account nor "
                        "the ledger's operating currency names one commodity for the row. Write its commodity in that "
                        "cell of the export. Nothing was written."
                    )
                if not currency and unread_currency:
                    raise UsageError(
                        f"{where}: the --csv mapping leaves out column {unread_currency[0]!r}, and neither the source "
                        "account nor the ledger's operating currency names one commodity for the row. Pass "
                        f"{self._same_account(_spec_column(unread_currency[0]))}. Nothing was written."
                    )
                if not currency and self._known_currencies is not None and not self._known_currencies:
                    # `currency=CODE` is refused on a ledger that knows no
                    # commodity, so advising it first sent the next run into
                    # that refusal (w5/841).
                    # An account that is already open takes no second `open`
                    # (`add open` refuses it); declaring a commodity is what
                    # lets `currency=CODE` through (w5/874).
                    remedy = (
                        f"Declare one with {self._bea} add commodity --date YYYY-MM-DD --currency CODE, then "
                        f"{self.naming(None)}."
                        if self._source_open
                        else self._unread_root()
                        or f"Open {self._account} for one currency first: {self._bea} add open "
                        f"--account {self._account} --currency CODE --date YYYY-MM-DD."
                    )
                    raise UsageError(f"{where}: no currency column, and the ledger knows no commodity yet. {remedy}")
                if not currency:
                    raise UsageError(
                        f"{where}: no currency column and the ledger has no single operating currency. "
                        f"N{self.naming(None)[1:]}, or import the file into an account open for one currency with "
                        f"{self.other_account(None)}."
                    )
                try:
                    # The cell is printed bare into both postings, so anything
                    # but one commodity token — a line break above all — would
                    # write accounting syntax the bank row never meant.
                    require_commodity(currency)
                except ValueError as exc:
                    # Name where the value came from: the fallback has no
                    # column, and "column None" named nothing (w5/328).
                    if cell_currency:
                        remedy = self._unread_cell_remedy(cell_currency, columns["currency"], numbered)
                        raise UsageError(
                            f"{where}, column {columns['currency']!r}: {exc} {remedy} Nothing was written."
                        ) from None
                    origin = (
                        f"--csv currency={currency}" if self._constant_currency else "the ledger's operating_currency"
                    )
                    raise UsageError(f"{where}, {origin}: {exc} Nothing was written.") from None
                stating = self._check_stated_currencies(row, where, currency, amount_columns, headed)
                # An unmapped or blank payee is absent, not empty: a bare `""`
                # payee would be printed into every entry the mapping writes.
                # An export that heads who paid and who was paid apart puts the
                # account holder in one of the two on every row (DKB's
                # `Zahlungspflichtige*r` and `Zahlungsempfänger*in`), so a row
                # that moves money in is paid by its `payer=` column (w1/568).
                paid_in = "payer" in columns and number > 0
                payee = self._cell(row, where, "payer" if paid_in else "payee") or None
                narration = self._cell(row, where, "narration")
                if payee is None and not narration:
                    self.textless_rows.append(row_number)
                if "amount" in columns and "direction" not in columns:
                    texts = [payee or "", narration, *(row.get(header) or "" for header in kind_headers)]
                    self.signed_rows.append((number, any(map(is_card_payment, texts))))
                counter, flag, rule, attribution = self._categorize(
                    row_number, row, where, payee, narration, category_header
                )
                meta = new_metadata(filepath, line)
                meta["_csv_rule"] = rule
                if paid_in:
                    # An import of this export before `payer=` read the row's
                    # payee from `payee=`, so its id is looked up too (w1/571).
                    meta["_csv_payee_column"] = self._cell(row, where, "payee")
                if cell_currency or stating is not None:
                    # The export itself names this row's commodity, in its own
                    # column or beside the amount, so a mismatch with the
                    # account is not fixed by relabelling it with
                    # `currency=CODE` (w1/280, w1/644).
                    meta["_csv_currency_column"] = columns["currency"] if cell_currency else stating
                meta.update(attribution)
                if self._clocked:
                    # The id hashes the date alone, so two same-day purchases
                    # of one amount at one merchant share it across exports;
                    # the time the cell states is what tells them apart (w1/416).
                    meta["time"] = stamp.timetz().isoformat()
                # A bank's reference is matched exactly, so ` payment-2026`
                # stays distinct from `payment-2026`; trimmed, the second
                # payment was skipped as the first one's duplicate (w5/1045).
                native_id = self._cell(row, where, "id", exact=True)
                if native_id.strip():
                    meta["bank_id"] = native_id
                postings = [
                    Posting(self._account, Amount(number, currency), None, None, None, None),
                    Posting(counter, Amount(_negated(number), currency), None, None, None, None),
                ]
                rows.append(Transaction(meta, day, flag, payee, narration, frozenset(), frozenset(), postings))
            self._note_currencies(source, headers, numbered, rows, unread_currency)
            self.unbooked_fees = self._find_unbooked_fees(headers, numbered, rows)
        return rows

    def _find_unbooked_fees(
        self, headers: list[str], numbered: list[tuple[int, int, dict[str, str]]], entries: list[Any]
    ) -> UnbookedFees | None:
        """The unmapped fee column whose fees the file's balance takes on top of the amounts, if it proves one.

        A Revolut row of -100.00 with a fee of 0.50 lowers the balance by
        100.50 and was booked as 100.00 without a word (w32/004). A Wise fee
        is inside the amount already, so nothing is said unless every balance
        in the file moves by the amount less the fee, nor when some balance
        column moves by the amounts alone. A row with no balance of its own,
        such as a charge that is still pending, takes no part. PayPal writes
        its fees negative: the sign most of them have is a cost.
        """
        mapped = set(self._mapping.columns.values())
        fees: dict[str, list[Decimal]] = {}
        balances: dict[str, list[Decimal | None]] = {}
        for header in headers:
            words = _header_words(header)
            if header in mapped or words.isdisjoint({"balance", *_FEE_WORDS}):
                continue
            cells = self._numbers(header, numbered)
            if cells is None:
                continue
            if "balance" in words:
                balances[header] = cells
            elif charged := [cell for cell in cells if cell]:
                sign = Decimal(-1 if sum(cell < 0 for cell in charged) * 2 > len(charged) else 1)
                fees[header] = [sign * (cell or 0) for cell in cells]
        posted = [entry.postings[0].units for entry in entries]

        def moves_by_amounts_less(costs: list[Decimal], stated: list[Decimal | None]) -> bool:
            rows = zip(posted, costs, stated, strict=True)
            return _balance_moves_by(
                [(units.currency, units.number - cost, held) for units, cost, held in rows if held is not None]
            )

        if any(moves_by_amounts_less([Decimal()] * len(posted), stated) for stated in balances.values()):
            return None
        for balance, stated in balances.items():
            for column, costs in fees.items():
                if moves_by_amounts_less(costs, stated):
                    rows = zip(numbered, posted, costs, stated, strict=True)
                    charges = {
                        number: (units.currency, cost)
                        for (number, _line, _row), units, cost, held in rows
                        if cost and held is not None
                    }
                    return UnbookedFees(column, balance, charges)
        return None

    def _numbers(self, column: str, numbered: list[tuple[int, int, dict[str, str]]]) -> list[Decimal | None] | None:
        """An unmapped column's cells as numbers, a blank one as None, or None for a column that holds anything else."""
        cells = [(number, row.get(column, "")) for number, _line, row in numbered]
        try:
            comma = self._forced_decimal_comma
            if comma is None:
                comma = _resolve_decimal_comma(cells)
            return [
                _parse_amount_cell(f"Row {number}", column, cell, decimal_comma=comma) if cell.strip() else None
                for number, cell in cells
            ]
        except UsageError:
            return None

    def _categorize(
        self,
        row_number: int,
        row: dict[str, str],
        where: str,
        payee: str | None,
        narration: str,
        category_header: str | None,
    ) -> tuple[str, str, str, tuple[tuple[str, str], ...]]:
        """Counter account, flag, rule name, and the rule's attribution: rules beat the category column.

        Rules match payee, narration, then the category label, so a label the
        preview suggests categorizing with --rules is actually matchable.
        """

        category_text = row.get(category_header, "").strip() if category_header is not None else ""
        texts = rule_texts(payee or "", narration, category_text)
        matched = match_rule(self._rules, texts)
        if matched is not None:
            account, flag, named, attribution = matched.account, "*", matched.pattern, matched.meta
        else:
            account, flag, named = self._by_category(row, where, category_header)
            attribution = ()
        self.ruled_rows.append(RuledRow(row_number, texts, matched, account, flag))
        return account, flag, named, attribution

    def _by_category(self, row: dict[str, str], where: str, category_header: str | None) -> tuple[str, str, str]:
        """Counter account, flag and category name of a row no rule takes."""
        if category_header is not None:
            if category_header not in row:
                raise UsageError(f"{where}: the CSV lacks category column {category_header!r}.")
            # NFC, as the ledger reads names: an NFD cell naming an open account
            # was "not an account name" and went to Uncategorized (w5/530).
            category = unicodedata.normalize("NFC", row[category_header].strip())
            if category == self._account:
                # Posted against itself the row cancels out, so it queues for
                # review like a label that is no account (w5/468).
                self.source_categories += 1
                return self._default_account, "!", "unmatched"
            if category and self._names_account(category):
                return category, "*", category
            if category:
                # A card export's own label ("Groceries", "Food & Drink") is
                # not an account, and written verbatim it is a syntax error on
                # every row. The row queues for review instead.
                self.rejected_categories[category] += 1
        return self._default_account, "!", "unmatched"
