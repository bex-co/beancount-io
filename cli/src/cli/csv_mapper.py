"""No-code CSV import helpers that need no Beancount.

Header inference, date-format discovery, and remembered-mapping signatures stay
in the frontend. Entry extraction (`CsvImporter`) lives in
`bea_engine.csv_mapper` and runs only inside `bea-engine import`.
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
import shlex
import unicodedata
from collections.abc import Callable, Collection, Generator, Iterator, Sequence
from contextlib import closing, contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, NamedTuple

from cli.amounts import SYMBOL_CURRENCIES
from cli.csv_money import Money, MoneyColumns, reads_as_amount
from cli.errors import UsageError
from cli.utils import regex_reads_otherwise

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
        "category",
        "status",
        "sign",
        "delimiter",
        "encoding",
        "decimal",
        "direction",
        "skip",
        "header",
    }
)

#: A column position under `header=none`: counted from 1, written without a leading zero.
_POSITION = re.compile(r"[1-9][0-9]*")


@dataclass(frozen=True)
class CsvMapping:
    """A parsed `--csv` mapping: CSV column names per ledger field."""

    columns: dict[str, str]
    sign: str = "bank"
    delimiter: str | None = None
    encoding: str | None = None
    decimal: str | None = None
    skip: int | None = None
    #: `header=none`: the file has no header row, and `columns` holds positions (`1` is the first column).
    headerless: bool = False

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


def _control_character(text: str) -> str | None:
    return next((character for character in text if character < " " or character == "\x7f"), None)


def _check_rule_meta(index: int, raw: dict[str, Any]) -> None:
    """Refuse a rule's unusable `client`/`project`; the engine applies the values."""
    for key in RULE_META_KEYS:
        if key not in raw:
            continue
        value = raw[key]
        if not isinstance(value, str) or not value.strip():
            raise UsageError(f"Rule {index + 1} {key} must be a non-empty string; got {value!r}.")
        control = _control_character(value)
        if control is not None:
            raise UsageError(f"Rule {index + 1} {key} {value!r} contains the control character {control!r}.")


@dataclass(frozen=True)
class CsvRule:
    """One categorization rule: the first matching pattern wins."""

    pattern: str
    account: str
    expression: re.Pattern[str] = field(compare=False)

    @staticmethod
    def compile(index: int, raw: Any) -> CsvRule:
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
            # NFC like the engine's copy, which matches NFC-normalized cells.
            expression = re.compile(unicodedata.normalize("NFC", match), re.IGNORECASE)
        except re.error as exc:
            raise UsageError(f"Rule {index + 1} has an invalid regex {match!r}: {exc}.") from exc
        # A pattern that matches empty text (`a|b|`, `(x)?`, `y*`) matches every
        # row, so a typo would silently categorize all of them. Only the
        # documented spelling of a catch-all may do that.
        if expression.search("") is not None and match.strip() not in _EXPLICIT_CATCH_ALL:
            raise UsageError(
                f"Rule {index + 1} pattern {match!r} matches empty text, so it would categorize every row; "
                "drop the empty alternative (such as a trailing |), or write .* for an explicit catch-all."
            )
        _check_rule_meta(index, raw)
        return CsvRule(pattern=match, account=account, expression=expression)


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


#: `--csv` keys that, typed with no column, read the header row like `auto` (w5/078).
_INFERRING_KEYS = frozenset({"sign", "delimiter", "encoding", "decimal", "skip"})


def _missing_pair(part: str, spec: str) -> str:
    """Why a `--csv` part is not a `field=Column` pair, and the likeliest cause."""
    if part.strip().casefold() == "auto":
        # `auto,encoding=cp1252` reads naturally off the help's "or 'auto'",
        # and the keys alone already mean it (w1/573).
        keys = [other.strip() for other in split_spec(spec) if other.strip().casefold() != "auto"]
        if keys and all(key.partition("=")[0].strip() in _INFERRING_KEYS for key in keys):
            return (
                "Bad --csv mapping 'auto': auto takes no other keys, and the keys alone read the header row "
                f"like auto: --csv {shlex.quote(','.join(keys))}"
            )
        return (
            "Bad --csv mapping 'auto': auto stands alone and reads every column from the header row. "
            "Pass --csv auto, or name each column as a field=Column pair like date=Date,amount=Amount,payee=Payee."
        )
    return (
        f"Bad --csv mapping {part!r}: use field=Column pairs like date=Date,amount=Amount,payee=Payee. "
        'A column name with a comma in it must be double-quoted, as in amount="Amount (USD, net)".'
    )


def parse_mapping(spec: str) -> CsvMapping:
    """Parse `--csv field=Column,...` into a validated mapping (exit 2 on misuse).

    `delimiter=`, `encoding=`, `decimal=`, `skip=`, and `header=` are parsing
    directives, not columns: the frontend strips them before forwarding the
    spec, and the engine's copy of this parser rejects them — that rejection is
    the safety net proving the strip happened. Under `header=none` every column
    is named by its position, `currency=` alone also taking a commodity.
    """
    columns: dict[str, str] = {}
    sign = "bank"
    signed = False
    delimiter: str | None = None
    encoding: str | None = None
    decimal: str | None = None
    skip: int | None = None
    header: bool | None = None
    for part in split_spec(spec):
        name, separator, column = part.partition("=")
        name = name.strip()
        # A tab is a delimiter's value, never padding to strip (w5/621).
        column = column.strip(" ") if name == "delimiter" else spec_value(column)
        if not separator or not name or not column:
            if name == "delimiter" and separator:
                raise UsageError(
                    "Bad --csv delimiter '': a bare comma separates fields, so write delimiter=comma "
                    "(or semicolon, tab, pipe — or ';', '|', a literal tab)."
                )
            raise UsageError(_missing_pair(part, spec))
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
        elif name == "delimiter":
            if delimiter is not None:
                raise UsageError("Duplicate --csv field 'delimiter'.")
            delimiter = _parse_delimiter_value(column)
        elif name == "encoding":
            if encoding is not None:
                raise UsageError("Duplicate --csv field 'encoding'.")
            encoding = _parse_encoding_value(column)
        elif name == "decimal":
            if decimal is not None:
                raise UsageError("Duplicate --csv field 'decimal'.")
            decimal = _parse_decimal_value(column)
        elif name == "skip":
            if skip is not None:
                raise UsageError("Duplicate --csv field 'skip'.")
            skip = _parse_skip_value(column)
        elif name == "header":
            if header is not None:
                raise UsageError("Duplicate --csv field 'header'.")
            header = _parse_header_value(column)
        elif name in columns:
            raise UsageError(f"Duplicate --csv field {name!r}.")
        else:
            # Normalized, like the header names `open_records` returns: a
            # mapping that names a zero-width header exactly as written must
            # match the stored spelling (w5/716).
            columns[name] = _normalize_header(column)
    if columns:
        # Keys without columns (`encoding=`/`delimiter=`/`decimal=`/`skip=`/`sign=` alone) parse:
        # the caller infers the mapping instead of failing it.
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
        if header is not None:
            for role, column in columns.items():
                # `currency=EUR` stays a commodity: no position is a word.
                if _POSITION.fullmatch(column) is None and not (role == "currency" and not column.isdigit()):
                    raise UsageError(
                        f"With header=none, --csv names each column by its position, counting from 1 "
                        f"(date=1 is the first column); got {role}={column!r}."
                    )
    return CsvMapping(
        columns=columns,
        sign=sign,
        delimiter=delimiter,
        encoding=encoding,
        decimal=decimal,
        skip=skip,
        headerless=header is not None,
    )


def validate_reading_keys(spec: str) -> CsvMapping:
    """The `encoding=`, `delimiter=`, `decimal=`, `skip=` and `header=` in `--csv`, whatever else it holds.

    They decide how the file is read, so a spec that is otherwise
    incomplete must still not let a typo through: on a non-UTF-8 export the
    dropped `encoding=sjis` became a generic decode refusal that told the user
    to force an encoding — what they had just tried (w5/332). A valid key is
    returned for the caller to read with, so the mapping's own mistake is what
    gets named (w1/573). No columns come back: the spec still fails as a mapping.
    """
    keys: dict[str, Any] = {}
    for part in split_spec(spec):
        name, separator, column = part.partition("=")
        name = name.strip()
        if not separator or not column.strip(" "):
            continue
        if name == "encoding":
            keys[name] = _parse_encoding_value(column.strip())
        elif name == "delimiter":
            keys[name] = _parse_delimiter_value(column.strip(" "))
        elif name == "decimal":
            keys[name] = _parse_decimal_value(column.strip())
        elif name == "skip":
            keys[name] = _parse_skip_value(column.strip())
        elif name == "header":
            keys["headerless"] = _parse_header_value(column.strip())
    return CsvMapping(columns={}, **keys)


def _parse_encoding_value(column: str) -> str:
    """Normalize a `--csv encoding=` value to a codec name."""
    value = column.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        value = value[1:-1]
    if value:
        try:
            return parse_encoding(value)
        except UsageError:
            pass
    raise UsageError(f"Bad --csv encoding {column!r}: write utf-8, cp1252, or latin-1.")


def _parse_delimiter_value(column: str) -> str:
    """Normalize a `--csv delimiter=` value to one character.

    A bare comma cannot appear: it is the spec's own separator, so
    `delimiter=,` arrives here as an empty value and is pointed at the
    `comma` word.
    """
    value = column.strip(" ")
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        value = value[1:-1]
    if value:
        try:
            return parse_delimiter(value)
        except UsageError:
            pass
    raise UsageError(
        f"Bad --csv delimiter {column!r}: write comma, semicolon, tab, or pipe (or ';', '|', a literal tab)."
    )


def _parse_decimal_value(column: str) -> str:
    """Normalize a `--csv decimal=` value to `comma` or `point`."""
    value = column.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        value = value[1:-1]
    if value.strip().casefold() in {"comma", "point"}:
        return value.strip().casefold()
    raise UsageError(f"Bad --csv decimal {column!r}: use decimal=comma or decimal=point.")


def _parse_skip_value(column: str) -> int:
    """Normalize a `--csv skip=` value to a whole number of leading rows.

    Zero is a no-op the header hints can name back (a skip that overshoots
    is corrected with the header's own line), so only negatives refuse.
    """
    try:
        skip = int(spec_value(column))
    except ValueError:
        raise UsageError(f"Bad --csv skip {column!r}: use a whole number of leading rows.") from None
    if skip < 0:
        raise UsageError(f"Bad --csv skip {column!r}: use a whole number of leading rows.")
    return skip


def _parse_header_value(column: str) -> bool:
    """Accept `--csv header=none`, the one value: the file has no header row."""
    if spec_value(column).casefold() == "none":
        return True
    raise UsageError(
        f"Bad --csv header {column!r}: write header=none for a file with no header row, whose first line is "
        "already a transaction."
    )


def load_rules(path: Path) -> list[CsvRule]:
    """Load `--rules` TOML into ordered, compiled rules (exit 2 on misuse)."""
    import tomllib

    try:
        raw = tomllib.loads(path.read_text(encoding="utf-8-sig"))
    except OSError as exc:
        raise UsageError(f"Cannot read rules file {path}: {exc}.") from exc
    except ValueError as exc:
        hint = f" {_LITERAL_STRING_HINT}" if "Unescaped '\\'" in str(exc) else ""
        raise UsageError(f"Cannot parse rules file {path} as TOML: {exc}.{hint}") from exc
    if isinstance(raw, dict):
        _refuse_unknown_rule_keys(path, raw)
    entries = raw.get("rule")
    if not isinstance(entries, list) or not entries:
        raise UsageError(f"Rules file {path} must hold a [[rule]] list with match and account each.")
    try:
        return [CsvRule.compile(index, entry) for index, entry in enumerate(entries)]
    except UsageError as exc:
        raise UsageError(f"Rules file {path}: {exc}") from exc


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


#: Arabic letters a Persian keyboard types another way, and alef with hamza
#: or madda, as Smart Import folds them (`account-search.ts`
#: `ARABIC_LETTER_FOLDS`).
_ARABIC_LETTERS = str.maketrans(
    {
        "\u064a": "\u06cc",  # yeh → Farsi yeh
        "\u0649": "\u06cc",  # alef maksura → Farsi yeh
        "\u0643": "\u06a9",  # kaf → keheh
        "\u0629": "\u0647",  # teh marbuta → heh
        "\u0623": "\u0627",  # alef with hamza above → alef
        "\u0625": "\u0627",  # alef with hamza below → alef
        "\u0622": "\u0627",  # alef with madda → alef
    }
)
#: Harakat, the superscript alef and the tatweel: written or not, one word.
_ARABIC_MARKS = re.compile("[\u064b-\u065f\u0670\u0640]")
#: A German gender star after a letter, with its feminine ending (`*in`,
#: `*innen`) or before an ending that completes the plain name (`*r`).
_GENDER_STAR = re.compile(r"([^\W\d_])\*(?:(?:innen|in)(?![^\W\d_])|(?=[^\W\d_]))")


def _header_name(header: str) -> str:
    """A header cell as the synonym tables compare it, folded as Smart Import's `headerName` folds it.

    Case, Latin accents (`Descripcion` is `Descripción`), full-width letters,
    and Arabic letter forms fold away, runs of white space are one space,
    and a gender star reads as the plain name: DKB's
    `Zahlungsempfänger*in` is `Zahlungsempfänger`, its `Zahlungspflichtige*r`
    `Zahlungspflichtiger` (`csv-validator.ts`, w1/568, w1/605). The Persian
    zero-width non-joiner reads as a space, as Smart Import folds it, so
    `دریافت‌کننده` and `دریافت کننده` name one column; dropping it folded
    the alias to `دریافتکننده`, which a space-spelled header never matched.
    """
    text = unicodedata.normalize("NFKC", header).casefold().replace("ı", "i").replace("\u200c", " ")
    text = _ARABIC_MARKS.sub("", text.translate(_ARABIC_LETTERS))
    kept: list[str] = []
    latin = False
    for char in unicodedata.normalize("NFD", text):
        category = unicodedata.category(char)
        if category == "Cf":
            continue
        if category.startswith("M"):
            if not latin:
                kept.append(char)
            continue
        latin = unicodedata.name(char, "").startswith("LATIN ")
        kept.append(char)
    folded = " ".join(unicodedata.normalize("NFC", "".join(kept)).split())
    return _GENDER_STAR.sub(r"\1", folded)


def _names(*names: str) -> tuple[str, ...]:
    return tuple(_header_name(name) for name in names)


# Header names, folded by `_header_name`, that identify a field beyond doubt.
# A role is only inferred when exactly one column claims it, so a bank that
# ships both "Description" and "Memo" is reported as ambiguous rather than
# guessed at. "Description"-style columns map to narration, never to payee.
# Each role lists the name a bank means first: an ambiguity's example names
# the claimant listed earliest (`Transaction Date` before `Post Date`).
#
# Beside the English names, each role reads the names dashboard Smart Import
# reads in the catalogs' 15 languages (`csv-validator.ts` `HEADER_ALIASES`,
# `CURRENCY_HEADERS` and `PAYER_HEADERS`, w5/1561), in Smart Import's order:
# `Datum` before `Buchungstag`. `test_import_localized_header_names.py` keeps
# the two readers' names and order in step (w1/605).
_HEADER_SYNONYMS: dict[str, tuple[str, ...]] = {
    # Card exports abbreviate the purchase date (Discover's `Trans. Date`, w1/541).
    "date": _names(
        "date",
        "transaction date",
        "trans. date",
        "trans date",
        "txn date",
        "datum",
        "fecha",
        "data",
        "дата",
        "日付",
        "日期",
        "날짜",
        "تاریخ",
        "fecha operación",
        "fecha de operación",
        "date opération",
        "date d'opération",
        "date de l'opération",
        "取引日",
        "利用日",
        "交易日期",
        "거래일",
        "거래일자",
        "дата операции",
        "дата операції",
        # Revolut's transaction date, beside its booking date `Completed
        # Date` (w1/617).
        "started date",
        # The day the bank booked the row: a transaction date beside one is
        # still ambiguous, with the transaction date in its example.
        "posting date",
        "post date",
        "posted date",
        "date posted",
        "booking date",
        "buchungstag",
        "buchungsdatum",
        "boekdatum",
        "记账日期",
        "completed date",
        # Up's only date column, `2026-01-15T10:23:45+11:00` (w1/617).
        "time",
    ),
    # NatWest, RBS and Ulster Bank head their money `Value` (w1/577).
    "amount": _names(
        "amount",
        "transaction amount",
        "betrag",
        # The cooperative banks' (Volksbank, Raiffeisenbank) unsigned money,
        # beside its `Soll/Haben` direction (w1/624).
        "umsatz",
        "importe",
        "monto",
        "montant",
        "金額",
        "利用金額",
        "金额",
        "交易金额",
        "금액",
        "거래금액",
        "bedrag",
        "valor",
        "import",
        "suma",
        "сумма",
        "сума",
        "сумма операции",
        "сума операції",
        "مبلغ",
        "value",
        # Up's `Total (AUD)`, beside its `Subtotal (AUD)` and `Round Up (AUD)` (w1/617).
        "total",
    ),
    # Lloyds heads its money out and in `Debit Amount` and `Credit Amount` (w1/572).
    "debit": _names("debit", "withdrawal", "withdrawals", "money out", "paid out", "debit amount"),
    "credit": _names("credit", "deposit", "deposits", "money in", "paid in", "credit amount"),
    # N26 heads its payee `Partner Name` (`Payee` before 2023) and its free
    # text `Payment Reference`, with no `Description` column (w1/562).
    # Starling writes `Counter Party` as two words (w1/572). ING (Netherlands)
    # heads the shop or counterparty `Naam / Omschrijving`, beside its free
    # text `Mededelingen` (w1/610).
    "payee": _names(
        "payee",
        "merchant",
        "merchant name",
        "name",
        "counterparty",
        "partner name",
        "counter party",
        "empfänger",
        "zahlungsempfänger",
        "auftraggeber/empfänger",
        "begünstigter/zahlungspflichtiger",
        "beguenstigter/zahlungspflichtiger",
        "beneficiario",
        "bénéficiaire",
        "支払先",
        "利用店名",
        "收款人",
        "对方户名",
        "수취인",
        "begunstigde",
        "tegenpartij",
        "naam",
        "naam / omschrijving",
        "beneficiari",
        "príjemca",
        "получатель",
        "отримувач",
        "одержувач",
        "получател",
        "دریافت‌کننده",
    ),
    # Who paid, where an export heads who paid and who was paid apart (DKB,
    # w1/568). Read only beside a payee column, as `payer=` needs one.
    "payer": _names("zahlungspflichtiger"),
    "narration": _names(
        "description",
        "narration",
        "beschreibung",
        "verwendungszweck",
        # The cooperative banks' free text (w1/624).
        "vorgang/verwendungszweck",
        "descripción",
        "concepto",
        "libellé",
        "説明",
        "摘要",
        "描述",
        "설명",
        "적요",
        "omschrijving",
        "beschrijving",
        "descrição",
        "histórico",
        "descripció",
        "concepte",
        "popis",
        "описание",
        "опис",
        "призначення платежу",
        "شرح",
        "توضیحات",
        # NAB's description, beside a `Merchant Name` it fills for card
        # purchases only (w1/616).
        "transaction details",
        # Westpac's description (w1/617).
        "narrative",
        "memo",
        "details",
        "particulars",
        "transaction description",
        "original description",
        "orig description",
        "buchungstext",
        "内容",
        "mededelingen",
        "lançamento",
        "payment reference",
    ),
    "currency": _names(
        "currency",
        "currency code",
        "ccy",
        "währung",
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
    ),
    "id": _names("id", "transaction id", "transaction_id", "reference number", "fitid", "txn id", "txnid", "bank id"),
    "category": _names("category"),
    # Revolut heads its status `State` (`COMPLETED`, `PENDING`, `REVERTED`, w1/617).
    "status": _names("status", "transaction status", "state"),
}

# Synonyms that claim their role only when no other column does. N26 writes
# its free text under `Payment Reference` because it has no `Description`;
# a Wise statement carries both, and its narration is `Description` (w1/574).
# `Value` is NatWest's amount, and a header with `Amount` too means `Amount` (w1/577).
# Sparkasse's `Buchungstext` says what kind of booking a row is
# (`KARTENZAHLUNG`), so beside `Verwendungszweck` the narration is
# `Verwendungszweck`; Smart Import ranks these names after the description
# the same way (w1/605). Up's `Time` and `Total (AUD)` are its date and
# amount, but Monzo's `Time` sits beside its `Date`; Revolut's `State` is its
# status (w1/617).
_FALLBACK_SYNONYMS: dict[str, frozenset[str]] = {
    "date": frozenset(_names("time")),
    "narration": frozenset(_names("payment reference", "buchungstext", "内容", "mededelingen", "lançamento")),
    "amount": frozenset(_names("value", "total")),
    "status": frozenset(_names("state")),
}

# Ordered so the unambiguous ISO form wins before the day/month forms it could
# never be confused with.
_DATE_FORMATS = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%m/%d/%Y",
    "%d/%m/%Y",
    "%m/%d/%y",
    "%d/%m/%y",
    "%m-%d-%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    # DKB's `15.01.26` (w1/567). Dashboard Smart Import reads it too, with
    # the same `%y` pivot (`csv-validator.ts` `readDateCell`).
    "%d.%m.%y",
    "%d %b %Y",
    # NAB's `15 Jan 26` (w1/617), read by Smart Import the same way.
    "%d %b %y",
    "%b %d, %Y",
    "%Y%m%d",
)


#: The engine's direction words (`bea_engine.csv_mapper._DIRECTION_WORDS`):
#: DEBIT/CREDIT and their abbreviations, Af/Bij, OUT/IN, 支出/收入, and
#: Soll/Haben with S/H. A test pins that the two agree.
DIRECTION_WORDS = frozenset(
    {"debit", "d", "dr", "af", "out", "支出", "soll", "s", "credit", "c", "cr", "bij", "in", "收入", "haben", "h"}
)

#: The engine's words for a row that moved no money (`bea_engine.csv_mapper._NO_MONEY_WORDS`),
#: here so date inference skips the rows `direction=` leaves out (w1/759). A test pins that the two agree.
NO_MONEY_WORDS = frozenset({"memo"})

# Roles whose column holds a row's text: never one of only direction words.
_TEXT_ROLES = frozenset({"payee", "narration"})


def direction_word_columns(
    source: Path, *, delimiter: str | None = None, encoding: str = "utf-8", skip: int = 0, headerless: bool = False
) -> frozenset[str]:
    """Headers whose cells hold a value, and only direction words (`DIRECTION_WORDS`).

    Such a column says each row's direction, so `infer_mapping` never takes
    it for the narration: Chase's checking export heads its DEBIT/CREDIT
    column `Details`, and following the example that named it booked every
    narration as "DEBIT" or "CREDIT". An unreadable file names none; the
    import refuses it on its own terms.
    """
    only_words: dict[str, bool] = {}
    try:
        with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip, headerless=headerless) as (
            headers,
            rows,
        ):
            for _line, row in rows:
                if _is_header_repeat(row, headers):
                    continue
                for header in headers:
                    cell = row.get(header, "").strip().casefold()
                    if cell:
                        only_words[header] = only_words.get(header, True) and cell in DIRECTION_WORDS
    except (OSError, UsageError):
        return frozenset()
    return frozenset(header for header, only in only_words.items() if only)


@dataclass(frozen=True)
class TextlessRows:
    """The data rows a mapping gives no payee and no narration, and the unmapped columns holding their text."""

    count: int
    rows: int
    columns: list[str]

    @property
    def narration(self) -> str:
        """The `--csv` part that maps their text: the one column holding it, or `COLUMN` to choose among several."""
        return f"narration={_spec_column(self.columns[0])}" if len(self.columns) == 1 else "narration=COLUMN"


def textless_rows(
    source: Path,
    columns: dict[str, str],
    *,
    ignore: Collection[str] = (),
    delimiter: str | None = None,
    encoding: str = "utf-8",
    skip: int = 0,
) -> TextlessRows:
    """Count the rows whose mapped text cells are all blank, and name the unmapped columns with text on them.

    `columns` is a mapping's role → column. Rows blank in every mapped column
    and repeated headers are skipped, as the import skips them. Text is a
    cell with a letter, so an account number or a balance is none, and
    `ignore` (`direction_word_columns`) is never offered. An unreadable file
    counts none; the import refuses it on its own terms.
    """
    text = [columns[role] for role in ("payee", "payer", "narration") if role in columns]
    mapped = set(columns.values())
    count = total = 0
    holding: set[str] = set()
    try:
        with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip) as (headers, rows):
            for _line, row in rows:
                if _is_header_repeat(row, headers) or not any((row.get(column) or "").strip() for column in mapped):
                    continue
                total += 1
                if any((row.get(column) or "").strip() for column in text):
                    continue
                count += 1
                holding.update(
                    header
                    for header in headers
                    if header not in mapped and header not in ignore and any(map(str.isalpha, row.get(header) or ""))
                )
    except (OSError, UsageError):
        return TextlessRows(0, 0, [])
    return TextlessRows(count, total, [header for header in headers if header in holding])


@dataclass(frozen=True)
class InferredMapping:
    """A `--csv` spec read off the header row, with what stayed uncertain."""

    spec: str | None
    ambiguities: list[str]
    example: str
    #: Each role a column claims: the one column claiming it, or None where
    #: several tie. Debit and credit are left out beside an amount.
    roles: dict[str, str | None]


#: The symbols that name a commodity, read as the engine reads them; a test
#: keeps `SYMBOL_CURRENCIES` and its engine twin equal. `$` and `¥` name none,
#: so `Amount ($)` claims nothing.
_NAMING_SYMBOLS = "".join(SYMBOL_CURRENCIES)
#: A money column's header with its currency code or symbol: N26's
#: `Amount (EUR)`, Apple Card's `Amount (USD)`, DKB's `Betrag (€)`. The
#: engine refuses a row that would post another commodity, so claiming the
#: role never books one silently (w1/559, w1/566).
_CODED_HEADER = re.compile(rf"(?P<name>.+?)\s*\((?P<code>[A-Z]{{3}}|[{_NAMING_SYMBOLS}])\)")
_MONEY_ROLES = frozenset({"amount", "debit", "credit"})


def _claimed_synonym(role: str, header: str) -> str | None:
    """The synonym by which `header` claims `role`, or None."""
    name = _header_name(header)
    if name in _HEADER_SYNONYMS[role]:
        return name
    coded = _CODED_HEADER.fullmatch(header.strip()) if role in _MONEY_ROLES else None
    if coded is not None and (name := _header_name(coded["name"])) in _HEADER_SYNONYMS[role]:
        return name
    return None


def _spec_column(column: str) -> str:
    """A header as a `--csv` value: double-quoted when it holds a comma (w5/428) or a quote (doubled, w5/967)."""
    return '"' + column.replace('"', '""') + '"' if "," in column or '"' in column else column


#: Words a header names one side of a split money column by, wider than the
#: synonyms (`Debit Amt`, `Withdrawal Amount`). They only shape advice, never
#: a mapping. The engine reads the same words
#: (`bea_engine.csv_mapper._MONEY_SIDE_WORDS`); a test keeps the two equal.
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


def names_amount(headers: Sequence[str] | None) -> bool:
    """Whether a column claims the single `amount` role (alone or tied)."""
    return any(_claimed_synonym("amount", header) is not None for header in headers or ())


def infer_mapping(headers: list[str] | None, direction_columns: Collection[str] = ()) -> InferredMapping | None:
    """Recognized columns and ambiguities, or None for an unrecognized header.

    A role two columns claim is dropped rather than guessed, and a tied payee
    or narration leaves no spec even when the other text role was read: the
    rows only the dropped column fills would book with no text at all
    (w1/574). A fallback name (`_FALLBACK_SYNONYMS`) claims nothing beside
    another claimant. An incomplete
    mapping keeps its ambiguities but has no usable spec. `example` always
    shows a paste-ready line: tied roles filled with the claimant whose name
    `_HEADER_SYNONYMS` lists first, so the ambiguity note can show the
    `--csv` line that resolves it. `direction_columns`
    (`direction_word_columns`) never claim payee or narration. Who paid is
    read only beside a payee column, as `payer=` needs one. A fallback amount
    (`Value`, `Total`) claims nothing beside columns naming money out and in
    (`_money_side`) either: it would replace the pair, and a running total
    would be booked as every row's amount.
    """
    if not headers:
        return None
    paired = {"debit", "credit"} <= {_money_side(header) for header in headers}
    columns: dict[str, str] = {}
    ambiguities: list[str] = []
    first_claimant: dict[str, str] = {}
    for role, synonyms in _HEADER_SYNONYMS.items():
        if role == "payer" and "payee" not in columns.keys() | first_claimant.keys():
            continue
        claims = [
            (header, synonym)
            for header in headers
            if (synonym := _claimed_synonym(role, header)) is not None
            and not (role in _TEXT_ROLES and header in direction_columns)
        ]
        fallback = _FALLBACK_SYNONYMS.get(role, frozenset())
        if any(synonym not in fallback for _header, synonym in claims):
            claims = [claim for claim in claims if claim[1] not in fallback]
        elif role == "amount" and paired:
            claims = []
        matches = [header for header, _synonym in claims]
        if len(matches) == 1:
            columns[role] = matches[0]
        elif matches:
            ambiguities.append(f"{role} ({', '.join(sorted(matches))})")
            first_claimant[role] = min(claims, key=lambda claim: synonyms.index(claim[1]))[0]
    if not columns and not ambiguities:
        return None
    example_columns = {**columns, **first_claimant}
    roles: dict[str, str | None] = {role: columns.get(role) for role in _HEADER_SYNONYMS if role in example_columns}
    if "amount" in example_columns:
        for side in ("debit", "credit"):
            example_columns.pop(side, None)
            roles.pop(side, None)
    example = ",".join(
        f"{role}={_spec_column(example_columns[role])}" for role in _HEADER_SYNONYMS if role in example_columns
    )
    incomplete = InferredMapping(spec=None, ambiguities=ambiguities, example=example, roles=roles)
    if "amount" in columns:
        columns.pop("debit", None)
        columns.pop("credit", None)
    elif "debit" not in columns or "credit" not in columns:
        return incomplete
    if "date" not in columns or not _TEXT_ROLES & columns.keys() or _TEXT_ROLES & first_claimant.keys():
        return incomplete
    order = [role for role in _HEADER_SYNONYMS if role in columns]
    return InferredMapping(
        spec=",".join(f"{role}={_spec_column(columns[role])}" for role in order),
        ambiguities=ambiguities,
        example=example,
        roles=roles,
    )


#: The roles a refusal's `--csv` line always names, read or not.
_NEEDED_ROLES = frozenset({"date", "amount", "debit", "credit", *_TEXT_ROLES})


def refusal_roles(headers: Sequence[str] | None, direction_columns: Collection[str] = ()) -> dict[str, str]:
    """The `--csv` line a header refusal offers, role by role: the column the header names, or `COLUMN` to fill in.

    Date, money and text are always named: a role no column claims, or two
    tie on, reads `COLUMN` (the ambiguity note names the tied ones). A fixed
    `date=COLUMN,amount=COLUMN,narration=COLUMN` asked for `date=COLUMN`
    beside Westpac's `Date` (w1/617). Any other role is named where one
    column claims it: filled in without its currency column, a Sparkasse
    export's euro rows were written in the operating currency (w1/605).

    Money is `amount=`, or the `debit=`/`credit=` pair when no column claims
    the amount and exactly one column names each side (`_money_side`, wider
    than the synonyms: `Debit Amt`); two money-out columns make no pair.
    Refusals offered `amount=COLUMN` alone, and a Lloyds export's
    `Debit Amount` filled it in: every purchase booked as money in (w1/572).
    """
    inferred = infer_mapping(list(headers) if headers else None, direction_columns)
    roles = {
        role: column
        for role, column in (inferred.roles if inferred is not None else {}).items()
        if column is not None or role in _NEEDED_ROLES
    }
    roles.setdefault("date", None)
    if "amount" not in roles and not (roles.get("debit") and roles.get("credit")):
        roles.pop("debit", None)
        roles.pop("credit", None)
        debits = [header for header in headers or () if _money_side(header) == "debit"]
        credits = [header for header in headers or () if _money_side(header) == "credit"]
        if len(debits) == 1 and len(credits) == 1:
            roles.update(debit=debits[0], credit=credits[0])
        else:
            roles["amount"] = None
    if not _TEXT_ROLES & roles.keys():
        roles["narration"] = None
    return {
        role: "COLUMN" if (column := roles[role]) is None else _spec_column(column)
        for role in _HEADER_SYNONYMS
        if role in roles
    }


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


def refuse_undecodable(source: Path, encoding: str, spelled: Callable[[str], str]) -> None:
    """Refuse a file `encoding` does not decode to its end, before anything else about it is judged.

    ``spelled`` writes the `--csv` value for an `encoding=` part, with what was
    typed beside it: `encoding=cp1252` alone previewed a `sign=ledger` or
    `decimal=comma` file with the wrong amounts, exit 0 (w1/648). The whole
    file is read, so neither a later reader nor the engine, which do not know
    what was typed, is left to give the advice.
    """
    _refuse_utf16(source)
    try:
        source.read_bytes().decode(_read_codec(encoding))
    except UnicodeDecodeError as exc:
        raise _decode_usage_error(source, exc, encoding, spelled) from None


def _decode_usage_error(
    source: Path, exc: UnicodeDecodeError, encoding: str, spelled: Callable[[str], str] = str
) -> UsageError:
    """Name a decode failure instead of pretending the CSV had no columns.

    Under default UTF-8 the fallback chain identifies which codecs can read
    the bytes, not the export's actual encoding. Legacy-codec advice stays
    conditional; an explicitly chosen codec reports its own failure.
    ``spelled`` is `refuse_undecodable`'s.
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
            f"Re-save the export as UTF-8 and import it again, or pass --csv {spelled('encoding=cp1252')} only if "
            "the export really uses Western European Windows-1252 (cp1252)."
        )
    # latin-1 reads every byte, so it cannot have failed: saying it was tried
    # sent a Shift_JIS export to the one decoding that garbles it (w5/332).
    return UsageError(
        f"Cannot decode {source.name} as UTF-8 or cp1252 ({exc.reason} at byte {offset}); only latin-1, "
        f"which reads any byte, accepts it. Pass --csv {spelled('encoding=latin-1')} if that is the export's encoding."
    )


CANDIDATE_DELIMITERS = (",", ";", "\t", "|")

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
    """Pick comma, semicolon, tab, or pipe for a file: see `detect_text_delimiter`."""
    _refuse_utf16(source)
    try:
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            text = stream.read(_SAMPLE_CHARS)
            truncated = len(text) >= _SAMPLE_CHARS
    except UnicodeDecodeError as exc:
        raise _decode_usage_error(source, exc, encoding) from None
    return detect_text_delimiter(text, skip, truncated=truncated)


def detect_text_delimiter(text: str, skip: int = 0, *, truncated: bool = False) -> str:
    """Pick comma, semicolon, tab, or pipe from the first non-empty records after ``skip``.

    Bank exports often use ``;`` (EU), tabs, or ``|`` (brokers). Prefer the
    separator on which the header and every sampled body row agree on one
    multi-field count, so a header tied on field count resolves by the body
    and a body tie resolves by the header: a comma file whose quoted cells
    hold semicolons, or a tab file whose dates hold commas, splits its header
    on the real separator only. A separator the body agrees on but the header
    does not (a merged header cell) comes next, provided the header splits on
    it at all; when nothing is consistent the most fields on the header line
    wins. Records, not lines: see `_sample_records`. ``truncated`` says the
    text is the start of a longer input, so its last record may be partial.
    Text rather than a path lets `bea update transactions --from -` share it.
    """
    if not text.strip():
        return ","
    agreed: tuple[int, str] | None = None
    body_only: tuple[int, str] | None = None
    header_counts: dict[str, int | None] = {}
    for delim in CANDIDATE_DELIMITERS:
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
    for delim in CANDIDATE_DELIMITERS:
        header_fields = header_counts.get(delim)
        if header_fields is not None and header_fields > best_count:
            best, best_count = delim, header_fields
    return best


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


def shown_header(cell: str) -> str:
    """A header cell for diagnostics: readable text kept, unprintables escaped (w5/716)."""
    return "".join(char if char.isprintable() else ascii(char)[1:-1] for char in cell)


def _is_header_repeat(row: dict[str, str], headers: list[str]) -> bool:
    """Whether a record repeats the header (a bank's page break).

    Compared the way the header itself was read: the initial cells are
    normalized into the column names, so a page header spelled with decomposed
    accents or an inner format character must be too, or it was refused as a
    row with a bad date (w5/923).
    """
    return bool(headers) and all(_normalize_header(row.get(header) or "") == header for header in headers)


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
    `1` to the first record's width.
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
            # As in the engine's reader: a record starts one line past wherever
            # the reader was before it, which stays right across multiline cells.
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


@dataclass(frozen=True)
class DateRejection:
    """The date cell that ruled out the last candidate format, and the example a refusal may offer.

    ``example`` is a strptime format spelled from the cell that reads it and
    every date above it, or None. ``mixed`` says one spelled from the cell
    reads it but not a date above it: the column writes its dates more than one
    way, and an example would send the user to a format an earlier row fails
    (w1/417). ``zone`` is the zone name a timed cell ends in when it is not
    one bea reads (`CET`), the reason the cell is refused (w1/578).
    """

    row: int
    line: int
    value: str
    first: bool
    example: str | None = None
    mixed: bool = False
    zone: str | None = None


def infer_date_format(
    source: Path,
    column: str,
    *,
    delimiter: str | None = None,
    encoding: str = "utf-8",
    skip: int = 0,
    also: Sequence[str] = (),
    mapped_columns: dict[str, str] | None = None,
    headerless: bool = False,
) -> tuple[str | None, bool]:
    """The one date format that parses this column, and whether others also did.

    `also` adds formats the built-in list does not hold, such as a custom one
    remembered from an earlier import: it competes like any other, so a column
    it still reads is not called a mismatch for another format's fitting too
    (w5/911).

    `mapped_columns` lets the status column exclude pending and declined rows,
    which the import skips, so an ignored authorization cannot vote (w5/1087).
    """
    reading = inspect_date_column(
        source,
        column,
        delimiter=delimiter,
        encoding=encoding,
        skip=skip,
        also=also,
        mapped_columns=mapped_columns,
        headerless=headerless,
    )
    return reading.date_format, reading.ambiguous


#: The engine's status words for a row that is not posted (`bea_engine.csv_mapper`),
#: here so date inference skips those rows as the import does (w5/831). A test
#: pins that the two sets agree.
UNPOSTED_STATUSES = frozenset(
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
        "declined",
        "reverted",
        "failed",
        "cancelled",
        "canceled",
        "void",
        "voided",
        "rejected",
    }
)


def is_unposted(value: str | None) -> bool:
    """Whether a status cell marks a row the import leaves out: pending, held, authorized or never posted."""
    text = (value or "").strip().casefold()
    return text.startswith("pending") or text in UNPOSTED_STATUSES


class DateReading(NamedTuple):
    """How a CSV date column reads, from `inspect_date_column`.

    ``timed`` says every row states a time of day after its date, read apart
    from the date; ``times_vary`` that no one strptime format reads every
    row's time, so ``date_format`` spells only the first row's (w1/417).
    ``zones`` lists the zone names the rows' times end in (`EST`, `EDT`), in
    the order they first appear; any makes the times vary, since no
    `--date-format` reads a zone name as its offset (w1/578).
    """

    date_format: str | None
    ambiguous: bool
    rejection: DateRejection | None
    timed: bool = False
    times_vary: bool = False
    zones: tuple[str, ...] = ()


def _date_cells(
    source: Path,
    column: str,
    *,
    delimiter: str | None,
    encoding: str,
    mapped_columns: dict[str, str] | None,
    skip: int,
    headerless: bool,
) -> Generator[tuple[int, int, str]]:
    """Each non-empty date cell the import reads, as (row, line, stripped value).

    Rows are numbered the way the import preview numbers them — data rows
    counted from 1, skipping rows whose mapped cells are all blank — so an
    error points at the record to fix. ``mapped_columns`` is the `--csv`
    mapping that decides which cells count; without it only the date cell
    does. A file without the column yields nothing.
    """
    with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip, headerless=headerless) as (
        headers,
        rows,
    ):
        if column not in headers:
            return
        counted = set((mapped_columns or {"date": column}).values())
        if mapped_columns is not None and "category" not in mapped_columns:
            counted.update(header for header in headers if header.casefold() == "category")
        row_number = 0
        status = (mapped_columns or {}).get("status")
        direction = (mapped_columns or {}).get("direction")
        for line, row in rows:
            if _is_header_repeat(row, headers):
                continue
            if (status is not None and is_unposted(row.get(status))) or (
                direction is not None and (row.get(direction) or "").strip().casefold() in NO_MONEY_WORDS
            ):
                # Left out by the import, numbered by none of its rows: a
                # pending charge's `Pending` date cell refused the export (w5/831).
                continue
            if any((row.get(header) or "").strip() for header in counted):
                row_number += 1
            value = row[column].strip()
            if value:
                yield row_number, line, value


def inspect_date_column(
    source: Path,
    column: str,
    *,
    delimiter: str | None = None,
    encoding: str = "utf-8",
    mapped_columns: dict[str, str] | None = None,
    skip: int = 0,
    also: Sequence[str] = (),
    prefer: str | None = None,
    headerless: bool = False,
) -> DateReading:
    """The one date format that parses this column, whether others also did,
    and — when none fits — the cell that ruled out the last candidate.

    Day-first and month-first columns are indistinguishable until a row carries
    a day past the twelfth, so the caller is told when the choice was a guess
    instead of silently booking half a year into the wrong month. ``prefer``
    breaks that tie: when it still reads every date it is the one returned,
    still flagged ambiguous, so an account's earlier export that proved its
    convention decides a later one that cannot (w1/379). When the proved format
    itself cannot read the file, a survivor of its convention is preferred over
    the default all the same.

    The whole column is read: the deciding day can arrive at any row, and a
    sample that stopped at 200 chose month-first for an export whose 201st date
    was `13/04/2024`, then refused that valid date. Candidates are narrowed as
    the rows stream, so no value is kept.

    A first cell that also gives the time of day (`2026-03-01 09:15:00`) makes
    the column timed: each cell's date is read against the known date formats,
    and its time apart, row by row (w1/415). Exporters drop a zero fraction
    (`09:15:00`, then `18:40:12.25`) and write an hours-only UTC offset that
    changes with daylight saving time (`-05`, then `-04`), and no one strptime
    format reads either (w1/417). A zone name reads as its fixed offset
    (`EST` -05:00, then `EDT` -04:00; w1/578), and one bea does not know
    refuses its row. Every cell must still state a time after the first one's
    separator. The format returned spells the first row's time.

    The rejection names its row the way the import preview does, so the error
    points at the record to fix. ``mapped_columns`` is the `--csv` mapping that
    decides which cells count; without it only the date cell does.
    """
    extra = [*also, *([prefer] if prefer is not None else [])]
    working = [*_DATE_FORMATS, *(item for item in dict.fromkeys(extra) if item not in _DATE_FORMATS)]
    custom = working[len(_DATE_FORMATS) :]
    suffix: str | None = None
    vary = False
    seen = False
    refused: tuple[int, int, str, bool] | None = None
    zones: dict[str, None] = {}
    unknown_zone: str | None = None

    def cells() -> Generator[tuple[int, int, str]]:
        return _date_cells(
            source,
            column,
            delimiter=delimiter,
            encoding=encoding,
            mapped_columns=mapped_columns,
            skip=skip,
            headerless=headerless,
        )

    try:
        with closing(cells()) as stream:
            for row_number, line, value in stream:
                first = not seen
                seen = True
                if first:
                    suffix = _time_format(value)
                    if suffix is not None:
                        parts = (date_part(candidate) for candidate in custom)
                        working = list(dict.fromkeys([*_DATE_FORMATS, *(part for part in parts if part is not None)]))
                date = value
                if suffix is not None:
                    timed = _split_time(value)
                    if timed is None or timed[1] != suffix[0]:
                        # The time is gone, follows another separator, or
                        # cannot be (`25:00`, a zone bea does not know): a
                        # row the others do not read.
                        clock = _TIME_OF_DAY.search(value)
                        name = _zone_name(clock) if clock is not None else None
                        unknown_zone = name if name not in ZONE_NAMES else None
                        refused = (row_number, line, value, first)
                        break
                    date, name = timed[0], timed[3]
                    if name is not None:
                        zones[name] = None
                    vary = vary or name is not None or not _parses(value[len(date) :], suffix)
                working = [candidate for candidate in working if _parses(date, candidate)]
                if not working:
                    refused = (row_number, line, value, first)
                    break
        if refused is not None:
            if unknown_zone is not None:
                return DateReading(None, False, DateRejection(*refused, zone=unknown_zone))
            return DateReading(None, False, _rejection(cells, *refused))
    except (OSError, UnicodeDecodeError, UsageError):
        return DateReading(None, False, None)
    if not seen:
        return DateReading(None, False, None)
    tail = suffix or ""
    preferred = date_part(prefer) if suffix is not None and prefer is not None else prefer
    if preferred in working:
        return DateReading(f"{preferred}{tail}", len(working) > 1, None, bool(tail), vary, tuple(zones))
    # The proved format may not read this file — a dash-separated export after
    # slash-separated proofs — while its convention still does. A day-first
    # proof's day-first twin reads what the proof cannot, so it wins the tie
    # over the month-first default; when no twin survived, the proof says
    # nothing about this file and the default stands.
    chosen = working[0]
    if prefer is not None:
        proved = date_order(prefer)
        if proved is not None:
            same = [candidate for candidate in working if date_order(candidate) == proved]
            if same:
                chosen = same[0]
    return DateReading(chosen + tail, len(working) > 1, None, bool(tail), vary, tuple(zones))


def _rejection(
    cells: Callable[[], Generator[tuple[int, int, str]]], row: int, line: int, value: str, first: bool
) -> DateRejection:
    """The refused cell, with an example spelled from it only when that reads every date above it too.

    An example checked against the refused cell alone sent a column that
    dropped its time on row 2 (`2026-03-01 09:15:00`, then `2026-03-02`) to
    `--date-format %Y-%m-%d`, which row 1 fails (w1/417).
    """
    example = example_date_format(value)
    if example is not None and not first:
        with closing(cells()) as stream:
            for _row, earlier_line, earlier in stream:
                if earlier_line >= line:
                    break
                if not _parses(earlier, example):
                    return DateRejection(row=row, line=line, value=value, first=first, mixed=True)
    return DateRejection(row=row, line=line, value=value, first=first, example=example)


def date_order(date_format: str) -> str | None:
    """`day-first` or `month-first` for a format that leads with the day or month, else None.

    A year-first format (`%Y-%m-%d`) carries no day/month convention, and
    neither does one with no day or month field: neither can decide a tie
    between `%m/%d/%Y` and `%d/%m/%Y`.
    """
    lead = re.search(r"%[dmbBYy]", date_format)
    if lead is None or lead.group() in {"%Y", "%y"}:
        return None
    return "day-first" if lead.group() == "%d" else "month-first"


def _parses(value: str, date_format: str) -> bool:
    try:
        datetime.strptime(value, date_format)
    except ValueError:
        return False
    return True


def _shape_of(date_format: str) -> re.Pattern[str]:
    """A ``strptime`` format with its fields widened to any digits or word.

    `31/02/2026` parses under no format but is plainly a mistyped date, not
    a footer; the shape is what tells the two apart.
    """
    shape = re.escape(date_format)
    # A two-digit year is still a date to a human (`15.03.26`), even where
    # the format wants four digits.
    shape = shape.replace("%Y", r"\d{2,4}").replace("%y", r"\d{2}")
    shape = shape.replace("%m", r"\d{1,2}").replace("%d", r"\d{1,2}")
    shape = shape.replace("%b", r"[^\W\d_]+")
    return re.compile(f"(?:{shape})\\Z")


#: Every known date format widened to its shape, for the refusal's advice.
_DATE_SHAPES = tuple(_shape_of(candidate) for candidate in _DATE_FORMATS)


def matches_known_date(value: str) -> bool:
    """Whether any known date format parses this cell, or it has one's shape.

    A cell with no date shape at all is not a wrongly-formatted date but a
    non-data row — a footer — and `--date-format` advice would send the user
    in circles (w5/758).
    """
    cell = value.strip()
    clock = _TIME_OF_DAY.search(cell)
    if clock is not None:
        # A timestamped row is a data row: its date decides (w1/415).
        cell = cell[: clock.start()]
    return any(_parses(cell, candidate) for candidate in _DATE_FORMATS) or any(
        shape.match(cell) for shape in _DATE_SHAPES
    )


#: A time of day after a cell's date: `T` or a space, `HH:MM`, optional seconds
#: and fraction, then an optional AM/PM and a `Z`, `±HH`, `±HHMM` or `±HH:MM`
#: offset (w1/415; the hours-only offset PostgreSQL writes, w1/417) or, after a
#: space, a zone name (`EST`, w1/578). The engine reads cells with the same
#: pattern (`bea_engine.csv_mapper`); a test pins it.
_TIME_OF_DAY = re.compile(
    r"(?P<sep>T|\s+)(?P<hour>\d{1,2}):(?P<minute>\d{2})(?P<seconds>:(?P<second>\d{2})(?P<fraction>\.\d{1,6})?)?"
    r"(?P<meridiem>\s*[AaPp][Mm])?(?P<zone>\s*(?:Z|[+-]\d{2}(?::?\d{2})?)|\s+[A-Z]{2,5})?\Z"
)

#: The zone names bea reads after a time of day, each as its fixed UTC offset
#: in hours: UTC and GMT, and the North American names US exporters write.
#: Cash App writes `EST` in winter and `EDT` from March in one column, and
#: strptime's `%Z` reads only UTC, GMT and the computer's own zone names, so
#: no `--date-format` reads such a file the same on every machine (w1/578).
#: The engine holds the same table; a test pins it.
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


def _zone_name(match: re.Match[str]) -> str | None:
    """The zone name a `_TIME_OF_DAY` match ends in (`EST`), or None when it states an offset or no zone."""
    zone = (match["zone"] or "").strip()
    return zone if zone[:1].isalpha() and zone != "Z" else None


def _clock(match: re.Match[str]) -> time | None:
    """The time of day a `_TIME_OF_DAY` match states, or None when there is no such time (`25:00`, `13:00 PM`).

    Read on its own rather than through one strptime suffix, so a row may
    leave out a zero fraction or write its offset in hours alone (w1/417), or
    name its zone (`EST`, then `EDT`; w1/578). A zone name outside
    `ZONE_NAMES` states no time bea can read. The engine reads each row the
    same way, into the entry's `time` metadata.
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
        # A zone name is its fixed offset, whatever the computer's zone (w1/578).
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


def _split_time(cell: str) -> tuple[str, str, time, str | None] | None:
    """A cell's date, the separator before its time of day (`T` or a space), that time, and the zone name it ends in.

    None when the cell states no time of day, or one that cannot be.
    """
    match = _TIME_OF_DAY.search(cell)
    clock = _clock(match) if match is not None else None
    if match is None or clock is None:
        return None
    return cell[: match.start()], "T" if match["sep"] == "T" else " ", clock, _zone_name(match)


def date_part(date_format: str) -> str | None:
    """A format's date, without the time of day it reads after it (`%d/%m/%Y` of `%d/%m/%Y %H:%M`).

    A date-only format is its own date; None when the time cannot be told apart.
    """
    clock = re.search(r"(?:T|\s)%[HI]", date_format)
    if clock is not None:
        return date_format[: clock.start()]
    return None if re.search(r"%[HIMSXcfpz]", date_format.replace("%%", "")) else date_format


def _time_format(value: str) -> str | None:
    """The strptime suffix that reads the time of day after a cell's date, or None when it writes none.

    Bank, card and exchange exports often put the time in the date cell
    (`2026-03-01 09:15:00`, `2026-03-01T09:15:00Z`), and no date-only format
    reads it. The row books on the date written; the time is only read past,
    never converted between zones (w1/415).
    """
    match = _TIME_OF_DAY.search(value)
    if match is None:
        return None
    suffix = ("T" if match["sep"] == "T" else " ") + ("%I" if match["meridiem"] else "%H") + ":%M"
    if match["seconds"]:
        suffix += ":%S"
    if match["fraction"]:
        suffix += ".%f"
    # strptime spells a zone name `%Z`, which reads only UTC, GMT and the
    # computer's own names: a column that names its zone is read row by row
    # and never offered as a flag (w1/578).
    zone = "%Z" if _zone_name(match) is not None else "%z"
    for group, directive in (("meridiem", "%p"), ("zone", zone)):
        if match[group]:
            suffix += (" " if match[group][0].isspace() else "") + directive
    return suffix


def example_date_format(value: str) -> str | None:
    """A strptime format spelled from one date cell, or None when the one spelled cannot read it.

    For the refusal's example: a fixed `%d.%m.%y` sent a user whose cell read
    `2026-03-01T09:15:00` to a format that could never read it (w1/415).
    Day and month that read either way are spelled month-first, as inference
    breaks the same tie.
    """
    cell = value.strip()
    clock = _TIME_OF_DAY.search(cell)
    if clock is not None and _zone_name(clock) not in {None, "UTC", "GMT"}:
        # `%Z` reads other zone names only on a computer in that zone: an
        # example would read the cell on some machines and not others (w1/578).
        return None
    tokens = re.findall(r"\d+|[^\W\d_]+|\s+|.", cell if clock is None else cell[: clock.start()])
    fields = [index for index, token in enumerate(tokens) if token[0].isalnum()]
    if len(fields) != 3:
        return None
    spelled: dict[int, str] = {}
    for index in fields:
        token = tokens[index]
        if not token.isdigit():
            spelled[index] = "%b" if len(token) == 3 else "%B"
        elif len(token) == 4:
            spelled[index] = "%Y"
    if "%Y" not in spelled.values():
        # A two-digit year comes last (`15.03.26`).
        if fields[-1] in spelled or len(tokens[fields[-1]]) != 2:
            return None
        spelled[fields[-1]] = "%y"
    rest = [index for index in fields if index not in spelled]
    if len(rest) == 1:
        spelled[rest[0]] = "%d"
    elif len(rest) == 2:
        # A year-first date is year, month, day; otherwise a lead past 12 is the day.
        day_first = spelled.get(fields[0]) != "%Y" and int(tokens[rest[0]]) > 12
        spelled[rest[0]], spelled[rest[1]] = ("%d", "%m") if day_first else ("%m", "%d")
    else:
        return None
    spelling = "".join(
        spelled.get(index, " " if token.isspace() else token.replace("%", "%%")) for index, token in enumerate(tokens)
    ) + (_time_format(cell) or "")
    return spelling if _parses(cell, spelling) else None


#: Header synonyms that can name a row's text: the only roles a column of
#: direction words is barred from (`direction_word_columns`). A candidate no
#: such synonym names reads the same guarded as unguarded, so judging it
#: needs no data scan.
_TEXT_SYNONYMS = frozenset(synonym for role in _TEXT_ROLES for synonym in _HEADER_SYNONYMS[role])


#: How many leading records the unread-header refusals search for the header.
#: ING's German export puts 14 records of account details above its header,
#: and a search of 10 told it the file had none (w1/609). The engine's
#: `_HEADER_SEARCH_RECORDS` matches it.
_HEADER_SEARCH_RECORDS = 100


class HeaderRecord(NamedTuple):
    """A head record that looks like the header row, with the `--csv skip=` value that starts the header there.

    ``reads`` says whether the header inference reads a full mapping off it.
    When it does not, a bare `skip=` would only be refused again, so the
    refusal lists ``cells`` for a mapping to name instead. ``delimiter`` is
    the separator it was found with, and ``detected`` whether a run with that
    `skip=` alone reads the file with it: when not, the refusal names it too.
    """

    line: int
    skip: int
    cells: list[str]
    reads: bool
    delimiter: str
    detected: bool = True


def _heads(candidate: list[str], transaction: list[str]) -> bool:
    """Whether a record directly above a transaction is that transaction's header row.

    It names as many columns as the transaction has (trailing empty cells
    aside), at least two, and none of its cells is a value: a header row
    holds no date (w1/553) and no amount.
    """

    def width(cells: list[str]) -> int:
        return len(cells) - next((index for index, cell in enumerate(reversed(cells)) if cell), len(cells))

    named = [cell for cell in candidate if cell]
    return (
        len(named) >= 2
        and width(candidate) == width(transaction)
        and not any(_reads_as_date(cell) or reads_as_amount(cell) for cell in named)
    )


def find_header_record(source: Path, *, delimiter: str | None, encoding: str, skip: int = 0) -> HeaderRecord | None:
    """The head record that looks like the file's header row, or None.

    Only the unread-header refusals and the memory of what an importer read
    call this: when a preamble pushed the header down, its record index is
    the `--csv skip=` value that starts the header there. A typed `delimiter`
    is the only one tried. Otherwise the separator the run with `skip` detects
    goes first, and when it shows no header row the others are tried: above a
    `;` header a title of one cell has no separator to agree on, so the file
    was searched as one column and only the title was named (w1/747). Several
    of those showing one, a header that reads a full mapping goes first, then
    the separator detected at that header's own skip, which the next run uses,
    then the first in the file. Anything unreadable misses, and the refusal
    stands without its hint.
    """
    if delimiter is not None:
        return _header_record_under(source, delimiter, encoding)
    try:
        used = detect_delimiter(source, encoding=encoding, skip=skip)
        found = _header_record_under(source, used, encoding)
        searched = (
            [found]
            if found is not None
            else [_header_record_under(source, other, encoding) for other in CANDIDATE_DELIMITERS if other != used]
        )
        records = [
            record._replace(detected=detect_delimiter(source, encoding=encoding, skip=record.skip) == record.delimiter)
            for record in searched
            if record is not None
        ]
    except (OSError, UsageError):
        return None
    return max(records, key=lambda record: (record.reads, record.detected, -record.skip), default=None)


def _header_record_under(source: Path, delimiter: str, encoding: str) -> HeaderRecord | None:
    """The head record that looks like the header row of a file split on `delimiter`, or None.

    The first record that infers a complete mapping wins, judged the way the
    import judges it: a column of direction words never claims the narration
    or payee, so a header the guard leaves incomplete is not one, and one it
    completes still is. Failing that, the first record directly above a
    transaction (`_transaction_date`) that names that transaction's columns
    (`_heads`) is the header, marked as reading none: ING's `Buchung` is no
    date name, so its header line was missed and a preamble line listed as the
    file's columns (w1/609).
    """
    fallback: HeaderRecord | None = None
    try:
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            reader = csv.reader(stream, delimiter=delimiter, strict=True)
            start = 1
            above: HeaderRecord | None = None
            for index in range(_HEADER_SEARCH_RECORDS):
                record = next(reader, None)
                if record is None:
                    break
                cells = [_normalize_header(cell) for cell in record]
                if any(cells):
                    inferred = infer_mapping(cells)
                    # Finding the direction words reads the whole file, and
                    # they only change which column holds the text: without a
                    # date column there is no full mapping to complete.
                    if (
                        inferred is not None
                        and inferred.roles.get("date") is not None
                        and any(_header_name(cell) in _TEXT_SYNONYMS for cell in cells)
                    ):
                        directions = direction_word_columns(source, delimiter=delimiter, encoding=encoding, skip=index)
                        inferred = infer_mapping(cells, directions)
                    if inferred is not None and inferred.spec is not None:
                        return HeaderRecord(start, index, cells, reads=True, delimiter=delimiter)
                    if (
                        fallback is None
                        and above is not None
                        and _transaction_date(cells) is not None
                        and _heads(above.cells, cells)
                    ):
                        fallback = above
                    above = HeaderRecord(start, index, cells, reads=False, delimiter=delimiter)
                start = reader.line_num + 1
    except (OSError, UnicodeDecodeError, csv.Error, UsageError):
        return None
    return fallback


def _reads_as_date(cell: str) -> bool:
    """Whether a known date format reads the cell, a time of day after it allowed."""
    text = cell.strip()
    clock = _TIME_OF_DAY.search(text)
    if clock is not None:
        text = text[: clock.start()]
    return any(_parses(text, candidate) for candidate in _DATE_FORMATS)


#: How many records past the first `first_transaction` reads to tell its
#: amount column from the other numbers on the line (w1/581).
_SAMPLED_RECORDS = 50


@dataclass(frozen=True)
class FirstTransaction:
    """A file's first record when it reads as a transaction, not as column names (w1/540).

    ``example`` is the positional `--csv` spec read off it, as
    `header=none,date=1,amount=2,narration=5`; ``narration`` is None when no
    cell holds text, and the example then says `narration=N`. ``amounts`` is
    empty when the example names the money; otherwise it says `amount=N`,
    and these are the positions, counting from 1, that hold numbers (w1/581).
    ``check`` is what the file leaves for the preview to show, as sentences:
    which way the money goes, mostly (w1/719).
    """

    line: int
    cells: list[str]
    example: str
    narration: int | None
    amounts: tuple[int, ...] = ()
    check: str = ""


def _record_orders(dates: Sequence[str]) -> set[int]:
    """Which way the records may run by their dates: 1 oldest first, -1 newest first, both when they cannot tell."""
    orders: set[int] = set()
    cells = [cell[: clock.start()] if (clock := _TIME_OF_DAY.search(cell)) else cell for cell in dates]
    for candidate in _DATE_FORMATS:
        try:
            days = [datetime.strptime(cell, candidate) for cell in cells]
        except ValueError:
            continue
        rising, falling = days == sorted(days), days == sorted(days, reverse=True)
        orders |= {1, -1} if rising == falling else {1 if rising else -1}
    return orders or {1, -1}


def _transaction_date(cells: list[str]) -> int | None:
    """The position of a record's date cell when the record reads as a transaction: a date and another amount cell."""
    date = next((index for index, cell in enumerate(cells) if _reads_as_date(cell)), None)
    if date is None or not any(index != date and reads_as_amount(cell) for index, cell in enumerate(cells)):
        return None
    return date


def _transaction_example(
    records: list[list[str]], *, account: str | None, ledger_sign: bool
) -> tuple[str, int | None, Money] | None:
    """The positional spec for a first record with a date cell and another amount cell.

    The date and the amount are values, and a header row holds no date, so
    they decide it. Its words do not: a description such as `DEPOSIT` or
    `Memo` is spelled like a column name, and judging by the words read that
    first transaction as the header again (w1/553). The records after it
    whose cell under that date reads as one too tell which of the numbers are
    the money (`MoneyColumns`).
    """
    cells = records[0]
    date = _transaction_date(cells)
    if date is None:
        return None
    dated = [cells, *(record for record in records[1:] if _reads_as_date(record[date]))]
    columns = {index: [record[index] for record in dated] for index in range(len(cells)) if index != date}
    money = MoneyColumns(
        columns,
        dates={index for index, column in columns.items() if all(_reads_as_date(cell) for cell in column if cell)},
        direction=next(
            (index for index, column in columns.items() if all(cell.casefold() in DIRECTION_WORDS for cell in column)),
            None,
        ),
        orders=_record_orders([record[date] for record in dated]),
        account=account,
        ledger_sign=ledger_sign,
    ).money()
    texts = [
        index
        for index, cell in enumerate(cells)
        if index not in (date, *money.columns)
        and cell.casefold() not in DIRECTION_WORDS
        and any(c.isalpha() for c in cell)
    ]
    narration = max(texts, key=lambda index: sum(c.isalpha() for c in cells[index]), default=None)
    shown = "N" if narration is None else str(narration + 1)
    return f"header=none,date={date + 1},{money.spec},narration={shown}", narration, money


def first_transaction(
    source: Path,
    *,
    delimiter: str | None,
    encoding: str,
    skip: int = 0,
    account: str | None = None,
    ledger_sign: bool = False,
) -> FirstTransaction | None:
    """The first record after `skip`, when it reads as a transaction rather than a header row.

    Some banks (Wells Fargo's account activity) export no header row at all.
    Taken as the header, the first transaction's cells were listed as the
    file's columns, and a mapping naming them read every row but that one
    (w1/540). A record reads as a transaction when a known date format reads
    one cell and another reads as an amount, whatever its other cells say
    (w1/553). A title line that also holds a date and an amount above a real
    header is the `skip=` hint's (`find_header_record`), which the refusals
    ask first. Anything unreadable is None: the refusal stands on its own terms.
    The records after it are read too, up to a malformed one, to tell the
    money among the line's numbers (w1/581), and with `account` and a typed
    `sign=ledger`, which way it goes (w1/719).
    """
    try:
        with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip, headerless=True) as (
            _positions,
            rows,
        ):
            first = next(rows, None)
            if first is None:
                return None
            records = [[_normalize_header(cell) for cell in first[1].values()]]
            try:
                for _line, row in rows:
                    records.append([_normalize_header(cell) for cell in row.values()])
                    if len(records) > _SAMPLED_RECORDS:
                        break
            except UsageError:
                pass  # The import refuses a malformed record itself; the ones above it still tell the amount.
    except (OSError, UnicodeDecodeError, UsageError):
        return None
    found = _transaction_example(records, account=account, ledger_sign=ledger_sign)
    if found is None:
        return None
    example, narration, money = found
    return FirstTransaction(
        line=first[0],
        cells=records[0],
        example=example,
        narration=narration,
        amounts=tuple(index + 1 for index in money.candidates),
        check=money.check,
    )


@dataclass(frozen=True)
class HeaderRow:
    """A file's first record when it is a header row, though `--csv header=none` says there is none (w1/554).

    ``skip`` is the `--csv skip=` value that starts past it: every record
    before it, blank lines included, and the header itself. ``named`` is the
    typed spec with each position named by the header's cell there, and
    without `header=none`; None when a position holds no name of its own.
    """

    line: int
    cells: list[str]
    skip: int
    named: str | None


def _named_by(spec: str, mapping: CsvMapping, cells: list[str]) -> str | None:
    """A `header=none` spec with its positions named by the header row's cells, its other parts kept."""
    parts: list[str] = []
    for part in split_spec(spec):
        role = part.partition("=")[0].strip()
        if role == "header":
            continue
        column = mapping.columns.get(role)
        if column is None or not column.isdigit():
            # Not a column (`sign=`, `skip=`), or a constant `currency=EUR`.
            # Spaces only: a literal tab is a delimiter's value (w5/621).
            parts.append(part.strip(" "))
            continue
        cell = cells[int(column) - 1] if int(column) <= len(cells) else ""
        if not cell or cells.count(cell) > 1:
            return None
        parts.append(f"{role}={_spec_column(cell)}")
    return ",".join(parts)


def header_row(
    source: Path, spec: str, mapping: CsvMapping, *, delimiter: str | None, encoding: str, skip: int = 0
) -> HeaderRow | None:
    """The first record after `skip`, as the `header=none` mapping reads it, when it is a header row.

    Read as the first transaction, its `Date` was refused as a malformed date
    with `--date-format` advice no format could follow (w1/554). A header
    row holds no date (w1/553), and it names its columns: the cell at the
    mapped date position is a date header (`Posted Date`), or the header
    inference reads a full mapping off it. Anything unreadable is None: the
    import refuses it on its own terms.
    """
    try:
        delim = delimiter if delimiter is not None else detect_delimiter(source, encoding=encoding, skip=skip)
        with open(source, encoding=_read_codec(encoding), newline="") as stream:
            reader = csv.reader(stream, delimiter=delim, strict=True)
            # `open_records`' reading: `skip` records, then any blank lines.
            consumed, start = 0, 1
            record = next(reader, None)
            while record is not None and (consumed < skip or not any(cell.strip() for cell in record)):
                consumed, start = consumed + 1, reader.line_num + 1
                record = next(reader, None)
    except (OSError, UnicodeDecodeError, csv.Error, UsageError):
        return None
    if record is None:
        return None
    cells = [_normalize_header(cell) for cell in record]
    if any(_reads_as_date(cell) for cell in cells):
        return None
    position = int(mapping.columns["date"]) - 1
    names_date = position < len(cells) and _header_name(cells[position]) in _HEADER_SYNONYMS["date"]
    inferred = infer_mapping(cells)
    if not names_date and (inferred is None or inferred.spec is None):
        return None
    return HeaderRow(line=start, cells=cells, skip=consumed + 1, named=_named_by(spec, mapping, cells))


def header_signature(headers: list[str] | None) -> str | None:
    """Identify a CSV source by its header row without storing file contents."""
    if not headers:
        return None
    # Normalized here too: a record stored before headers were read NFC —
    # or with zero-width characters still in them — keeps matching (w5/716).
    joined = "\0".join(_normalize_header(header) for header in headers)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def read_header(
    source: Path, *, delimiter: str | None = None, encoding: str = "utf-8", skip: int = 0, headerless: bool = False
) -> list[str] | None:
    """Read a CSV header row, or None when the file is not a readable CSV.

    Decode failures raise ``UsageError`` so import does not claim the header
    had zero columns and suggest a ``--csv`` mapping that cannot help.
    ``headerless`` names the columns by position (`open_records`), which is
    how a remembered mapping knows a headerless file: by its width.
    """
    try:
        with open_records(source, delimiter=delimiter, encoding=encoding, skip=skip, headerless=headerless) as (
            headers,
            _rows,
        ):
            return headers or None
    except UnicodeDecodeError as exc:
        raise _decode_usage_error(source, exc, encoding) from None
    except OSError:
        return None
