"""Numeric notation checks for frontend write commands, without loading the engine."""

from __future__ import annotations

import functools
import re
import unicodedata
from collections.abc import Callable, Iterator, Sequence
from decimal import Decimal, localcontext
from typing import Any, NamedTuple

from cli.errors import UsageError


class JsonFloat:
    """A JSON float's source text, kept so the engine's refusal quotes what was typed.

    The engine twin in `bea_engine.amounts` refuses it; the two execution
    environments cannot import each other's modules, so a marked float
    crosses the request pipe as `{JSON_FLOAT_MARKER: <literal>}` (see
    `json_float_default`) and the engine restores it there. Deliberately not
    a `str` or `float`, so `json.dumps` has no native spelling for it and
    must come through the default.
    """

    __slots__ = ("literal",)

    def __init__(self, literal: str) -> None:
        self.literal = literal

    def __repr__(self) -> str:
        return f"JsonFloat({self.literal!r})"

    def __eq__(self, other: Any) -> bool:
        return isinstance(other, JsonFloat) and other.literal == self.literal


#: Transport marker for a `JsonFloat`; must match `bea_engine.amounts.JSON_FLOAT_MARKER`.
JSON_FLOAT_MARKER = "__json_float__"


def json_float_default(value: Any) -> Any:
    """The `json.dumps` default that carries a marked float's literal to the engine (w5/735)."""
    if isinstance(value, JsonFloat):
        return {JSON_FLOAT_MARKER: value.literal}
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")


_SCIENTIFIC_NOTATION_MESSAGE = (
    "Scientific notation {!r} is not supported in Beancount amounts. "
    "Use decimal notation, such as '1000' instead of '1e3'."
)
_GROUPING_MESSAGE = (
    "Invalid amount {!r}. A comma is read only as a thousands separator between groups of three digits, "
    "such as '1,538.25'; write the fraction after a decimal point, or remove the separators."
)


#: U+2212 MINUS SIGN, the same sign as `-` on screen; must match `bea_engine.amounts.TYPOGRAPHIC_MINUS`.
TYPOGRAPHIC_MINUS = "\u2212"

#: U+00A0 NO-BREAK SPACE, U+202F NARROW NO-BREAK SPACE and U+2009 THIN SPACE,
#: the thousands separators statements and several European locales write
#: (w1/399), and the Swiss and Liechtenstein apostrophe, as `'` or as the
#: U+2019 RIGHT SINGLE QUOTATION MARK smart punctuation turns it into
#: (w1/411). Twin of `bea_engine.amounts.GROUP_SEPARATORS`, and the three
#: patterns below twins of its `_SPACED_NUMBER`, `_GROUPED_IN_THREES` and
#: `_GROUPED_BEFORE_A_DECIMAL_COMMA`: the two execution environments cannot
#: import each other's modules.
GROUP_SEPARATORS = "\u00a0\u202f\u2009'\u2019"
#: A number's sign may be a U+2212, which reads as `-` (w1/397, w1/414).
_SPACED_NUMBER = re.compile(
    r"(?<![\w.:#^'\u2019,+\-\u2212])[+\-\u2212]?[0-9](?:[.,]?[0-9]|[\u00a0\u202f\u2009'\u2019](?=[0-9]))*\.?"
)
_GROUPED_IN_THREES = re.compile(
    r"[+\-\u2212]?[0-9]{1,3}([\u00a0\u202f\u2009'\u2019])[0-9]{3}(?:\1[0-9]{3})*(?:\.[0-9]*)?"
)
#: The same grouping with its fraction after a decimal comma (`1<U+202F>250,50`,
#: `1'250,50`): the separators group in threes, and the comma is refused (w1/413).
_GROUPED_BEFORE_A_DECIMAL_COMMA = re.compile(
    r"[+\-\u2212]?[0-9]{1,3}([\u00a0\u202f\u2009'\u2019])[0-9]{3}(?:\1[0-9]{3})*,[0-9]+"
)
#: A number grouped in threes by a group separator or an ordinary space, as it
#: is typed beside a currency sign or code (`€1 250,50`), never the start of a
#: longer number, and the digits around a number that go on past it. Twins of
#: `bea_engine.amounts._ANY_GROUPED`, `_MORE_DIGITS` and `_DIGITS_BEFORE` (w1/607).
_ANY_GROUPED = rf"[0-9]{{1,3}}(?:[ {GROUP_SEPARATORS}][0-9]{{3}})+(?:\.[0-9]*|,[0-9]+)?(?![.,]?[0-9])"
_MORE_DIGITS = re.compile(rf"[ \t{GROUP_SEPARATORS}]+[0-9]")
_DIGITS_BEFORE = re.compile(rf"[0-9][ \t{GROUP_SEPARATORS}]+\Z")
#: Zeros alone before one comma and three digits (`0,250`) group no thousands:
#: the comma is a decimal comma. Twins of `bea_engine.amounts` (w32/001).
_LONE_ZERO = r"0{1,3},[0-9]{3}"
_GROUPED_BY_COMMAS = re.compile(rf"[+-]?(?!{_LONE_ZERO}\Z)[0-9]{{1,3}}(?:,[0-9]{{3}})+(?:\.[0-9]*)?")
#: Twin of `bea_engine.amounts._DECIMAL_COMMA_RULE`.
_DECIMAL_COMMA_RULE = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25', "
    "so the fraction goes after a decimal point"
)


def _without_group_separators(text: str) -> str:
    return "".join(character for character in text if character not in GROUP_SEPARATORS)


def _groups_in_threes(token: str) -> bool:
    """Whether a number token's group separators group its digits in threes, before a decimal comma too."""
    return any(pattern.fullmatch(token) for pattern in (_GROUPED_IN_THREES, _GROUPED_BEFORE_A_DECIMAL_COMMA))


def _misgrouped(text: str) -> tuple[int, str] | None:
    """The first group separator between digits not grouping them in threes, or the decimal comma after one that is.

    Its index in `text`, and the number it sits in without the separators,
    with a decimal point for the decimal comma: refusing `1'250,50` for its
    well-placed apostrophe suggested `1250,50`, which the comma rule refused
    next (w1/413). A U+2212 sign is written as `-`: left out, pasting the
    suggestion booked the amount the other way (w1/414). A number grouped in
    threes beside a currency sign is left to the sign's advice, which names
    the whole amount, the minus before the sign included (w1/607).
    """
    signed = _signed_spans(text)
    for found in _SPACED_NUMBER.finditer(text):
        if any(start <= found.start() and found.end() <= end for start, end in signed):
            continue
        token = found[0]
        number = _without_group_separators(token).replace(TYPOGRAPHIC_MINUS, "-")
        if _GROUPED_BEFORE_A_DECIMAL_COMMA.fullmatch(token):
            return found.start() + token.index(","), number.replace(",", ".")
        offsets = [index for index, character in enumerate(token) if character in GROUP_SEPARATORS]
        if offsets and not _GROUPED_IN_THREES.fullmatch(token):
            # `1<U+202F>2,50` is told 12.50: `12,50` was refused next (w1/607).
            return found.start() + offsets[0], _decimal_comma_reading(number) or number
    return None


def _signed_spans(text: str) -> list[tuple[int, int]]:
    """Where `text` holds a number written with a currency sign, as `(start, end)`."""
    return [(signed.start, signed.start + len(signed.typed)) for signed in _signed_amounts(text)]


def _misgrouping(character: str, number: str) -> str:
    """`holds U+0027 (Apostrophe) between digits.` or `holds a decimal comma.`, and the number to write instead."""
    if character == ",":
        return f"holds a decimal comma. {_DECIMAL_COMMA_RULE}; write this number as {number}."
    label = unicodedata.name(character, "a Unicode space").title()
    example = f"1{character}250.00"
    return (
        f"holds U+{ord(character):04X} ({label}) between digits. Between digits it is read only as a thousands "
        f"separator, in groups of three such as {example!r}; write this number as {number}."
    )


def ungrouped(text: str, subject: str) -> str:
    """`text` with each number grouped in threes by a group separator written without it (w1/399, w1/411).

    `1<U+202F>250.00 USD` is one number, as `bea import` reads it, where a
    plain `split` parts it into three words, and so is `1'250.00 USD`, which
    the number check refused. Such a separator anywhere else between digits
    is refused, naming it, with `subject` naming the input.
    """
    misplaced = _misgrouped(text)
    if misplaced is not None:
        raise UsageError(f"{subject} {_misgrouping(text[misplaced[0]], misplaced[1])}")
    return _without_grouping(text)


def _without_grouping(text: str) -> str:
    """`text` without the separators that group its numbers in threes, leaving any other in place."""
    grouping = {
        found.start() + offset
        for found in _SPACED_NUMBER.finditer(text)
        if _groups_in_threes(found[0])
        for offset, character in enumerate(found[0])
        if character in GROUP_SEPARATORS
    }
    return "".join(character for index, character in enumerate(text) if index not in grouping)


def parse_decimal_number(value: str) -> Decimal:
    """Parse a finite ASCII decimal without Python's extra numeric spellings.

    Comma grouping is read as Beancount's own grammar reads it for
    `add balance` and `--posting`: groups of exactly three digits, dropped
    from the result, and so is grouping with a no-break or thin space
    (w1/399) or an apostrophe (w1/411). A leading U+2212 MINUS SIGN is the `-` it looks like, as
    `bea import` reads it (w1/397). The engine twin in `bea_engine.amounts`
    has the same grammar and diagnostic; the two execution environments
    cannot import each other's modules.
    """
    typed = value.strip()
    # Match the engine's scalar check, including Python's underscore forms.
    # The native-expression check below instead looks for individual tokens.
    if re.fullmatch(r"[+\u2212-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+", typed.replace("_", "")):
        raise UsageError(_SCIENTIFIC_NOTATION_MESSAGE.format(typed))
    text = "-" + typed[1:] if typed.startswith(TYPOGRAPHIC_MINUS) else typed
    if _GROUPED_BY_COMMAS.fullmatch(text):
        return Decimal(text.replace(",", ""))
    # `1<U+202F>250.00` or `1'250.00`, grouped with a no-break or thin space
    # or an apostrophe, as `bea import` reads it (w1/399, w1/411).
    if _GROUPED_IN_THREES.fullmatch(text):
        return Decimal(_without_group_separators(text))
    misplaced = _misgrouped(text)
    if misplaced is not None:
        # `_misgrouped` names a token inside text; here it may advise only when
        # that token is the whole amount, never an operand behind a sign.
        index, number = misplaced
        whole = _without_group_separators(text)
        whole = whole.replace(",", ".") if text[index] == "," else _decimal_comma_reading(whole) or whole
        if whole == number:
            raise UsageError(f"Invalid amount {value!r}: it {_misgrouping(text[index], number)}")
    # `1 250,50` is refused naming 1250.50, never the generic sentence (w1/607).
    joined = space_joined_numbers(typed)
    if joined and joined[0].typed == typed:
        raise UsageError(space_joined_refusal(joined[0]))
    if not re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)", text):
        if _comma_is_the_obstacle(text):
            raise UsageError(_decimal_comma_refusal(value, text))
        # `$1000` has ASCII digits; its sign is what Beancount does not read (w1/602).
        raise UsageError(
            _signed_number_advice(value)
            or f"Invalid amount {value!r}. Use finite decimal notation with ASCII digits, such as '1538.25'."
        )
    return Decimal(text)


def _comma_is_the_obstacle(text: str) -> bool:
    """Whether a refused number fails on its commas rather than on something else.

    Only digits, commas and points, with commas that are not grouping in
    threes before the fraction (`4,50`, `1.234,56`, `1,5000`). `$1,500.00`,
    `~1,500` and `1,500.5.5` group correctly, so the comma advice would send
    the user to a second refusal (w1/370).
    """
    return (
        re.fullmatch(r"[+-]?[0-9.,]*,[0-9.,]*", text) is not None
        and re.fullmatch(r"[+-]?[0-9]{1,3}(?:,[0-9]{3})+\.[0-9.]*", text) is None
    )


# --------------------------------------------------------------------------- #
# A currency sign written with a number (w1/602)
# --------------------------------------------------------------------------- #

#: Symbols that name the commodity an amount is in, most exactly one. `bea
#: import` refuses a cell whose symbol names another commodity than its row
#: posts. `£` is also GIP, FKP, SHP and EGP, and `₩` is also KPW, so those
#: accept any commodity they name (w5/757). `$` (dollars of a dozen countries)
#: and `¥` (JPY and CNY) are deliberately absent: they say nothing a row can be
#: refused over, and every existing `$` column must keep importing unchanged.
#: Twin of `bea_engine.amounts`; the two execution environments cannot import each
#: other, so keep them in step.
SYMBOL_CURRENCIES: dict[str, tuple[str, ...]] = {
    "€": ("EUR",),
    "£": ("GBP", "GIP", "FKP", "SHP", "EGP"),
    # The fullwidth forms name the same commodities (w5/1064).
    "￡": ("GBP", "GIP", "FKP", "SHP", "EGP"),
    "￦": ("KRW", "KPW"),
    "₹": ("INR",),
    "₽": ("RUB",),
    "₩": ("KRW", "KPW"),
    "₪": ("ILS",),
    "₺": ("TRY",),
    "₫": ("VND",),
    "₴": ("UAH",),
    "฿": ("THB",),
    "₱": ("PHP",),
    "₦": ("NGN",),
    "₾": ("GEL",),
    "₸": ("KZT",),
    "₮": ("MNT",),
    "₼": ("AZN",),
    "₲": ("PYG",),
    "₿": ("BTC",),
    "₭": ("LAK",),
    "៛": ("KHR",),
    "֏": ("AMD",),
    "؋": ("AFN",),
    # The cedi sign names the current GHS and the 1979–2007 GHC (w5/924).
    "₵": ("GHS", "GHC"),
}
_DOLLARS = (
    "USD", "CAD", "AUD", "NZD", "HKD", "SGD", "TWD", "MXN", "ARS", "CLP", "COP", "UYU", "DOP", "CUP",
    "BSD", "BBD", "BMD", "BND", "BZD", "FJD", "GYD", "JMD", "KYD", "LRD", "NAD", "SBD", "SRD", "TTD", "XCD",
)  # fmt: skip
#: The commodities a sign the table leaves out may still stand for. A refusal
#: offers the ledger's operating currency for `$` only when it is one of them.
_SIGN_MAY_BE: dict[str, tuple[str, ...]] = {
    "$": _DOLLARS,
    "＄": _DOLLARS,  # FULLWIDTH DOLLAR SIGN
    "﹩": _DOLLARS,  # SMALL DOLLAR SIGN
    "¥": ("JPY", "CNY"),
    "￥": ("JPY", "CNY"),  # FULLWIDTH YEN SIGN
}
_QUOTED_TEXT = re.compile(r'"(?:[^"\\]|\\.)*"')
_COMMODITY_AFTER = re.compile(r" +([A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)(?![^\s{}@,~#;)])")
#: A point between thousands and a comma before the fraction, as euro amounts
#: are often written: `1.234,50` (w1/603).
_POINT_GROUPED_DECIMAL_COMMA = r"[0-9]{1,3}(?:\.[0-9]{3})+,[0-9]+"


class SignedAmount(NamedTuple):
    """A number typed with a currency sign at one end: `$12.50`, `-$12.50`, `$-12.50`, `12.50 $`, `€12.50`.

    `number` is the one `bea` reads as the typed amount (`€12,50` is 12.50).
    """

    typed: str
    sign: str
    number: str
    code: str | None
    start: int


def _number_bea_reads(number: str) -> str:
    """A number typed beside a sign, written as `bea` reads the same amount: `12,50` as `12.50` (w1/603).

    A comma that groups in threes (`1,000`, `1,234.50`) stays; a decimal comma
    becomes a point, and a point between thousands before it is dropped
    (`1.234,50` is 1234.50), as are spaces and group separators (`1 250,50`
    is 1250.50, w1/607). Twin of `bea_engine.amounts`.
    """
    number = "".join(character for character in number if character not in " " + GROUP_SEPARATORS)
    if not _GROUPED_BY_COMMAS.fullmatch(number) and re.fullmatch(
        rf"[0-9]+,[0-9]+|{_POINT_GROUPED_DECIMAL_COMMA}", number
    ):
        return number.replace(".", "").replace(",", ".")
    return number


#: A number whose comma can only be a decimal comma (`1.234,50`, `12,50`, `0,250`).
#: Twin of `bea_engine.amounts._DECIMAL_COMMA_ONLY` (w1/606).
_DECIMAL_COMMA_ONLY = re.compile(
    rf"(?P<sign>[+\-\u2212]?)(?P<digits>{_POINT_GROUPED_DECIMAL_COMMA}|[0-9]+,[0-9]{{1,2}}|{_LONE_ZERO})"
)


def _decimal_comma_refusal(value: str, text: str) -> str:
    """The refusal of `value`, whose number `text` holds a comma that does not group in threes.

    A comma that can only be a decimal comma is named as one, with the number
    to write (`1.234,50` is 1234.50), as `bea import` reads the same cell; a
    number either reading fits (`1,5000`) keeps the two remedies (w1/606).
    Twin of `bea_engine.amounts.decimal_comma_refusal`.
    """
    reading = _decimal_comma_reading(text)
    if reading is None:
        return _GROUPING_MESSAGE.format(value)
    return f"Invalid amount {value!r}: it {_misgrouping(',', reading)}"


def _decimal_comma_reading(number: str) -> str | None:
    """`number` as `bea import` reads it when its comma can only be a decimal comma (`-1.234,50` is -1234.50).

    Twin of `bea_engine.amounts.decimal_comma_reading`.
    """
    found = _DECIMAL_COMMA_ONLY.fullmatch(number)
    return None if found is None else found["sign"].replace(TYPOGRAPHIC_MINUS, "-") + _number_bea_reads(found["digits"])


@functools.lru_cache(maxsize=32)
def _signed_number(signs: str) -> re.Pattern[str]:
    sign = f"[{re.escape(signs)}]"
    number = rf"(?:{_ANY_GROUPED}|{_POINT_GROUPED_DECIMAL_COMMA}|[0-9](?:[0-9,]*[0-9])?(?:\.[0-9]*)?|\.[0-9]+)"
    minus = r"[+\-\u2212]?"
    start = r"(?<![^\s{}@~(])"
    return re.compile(
        rf"{start}(?P<outer>{minus})(?P<lead>{sign}) ?(?P<inner>{minus})(?P<led>{number})(?![\w.])"
        rf"|{start}(?P<minus>{minus})(?P<trailed>{number}) ?(?P<trail>{sign})(?![^\s{{}}@,~#;)])"
    )


def signed_amount(text: str) -> SignedAmount | None:
    """The first number in `text` written with a currency sign (Unicode category Sc) at either end, or None.

    Beancount takes a commodity code after the number, and its lexer refused
    `$12.50` as a bare `Invalid token`, quoting `-$12.50` without its minus
    (w1/602). The sign may sit on either side, one space apart, with the
    minus before or after it. A sign glued to a word (`US$12`) or away from
    a number (`12.50 USD $`) is not one, and neither is text inside a quoted
    string. A commodity typed after a leading-sign number (`$12.50 USD`) is
    part of what was typed. A number grouped in threes by a space or a group
    separator is read whole (`€1 250,50` is 1250.50), and one that spaces
    part otherwise (`€12 50`) gets no sign advice (w1/607). Twin of
    `bea_engine.amounts`, kept in step by a test.
    """
    return next(_signed_amounts(text), None)


def _signed_amounts(text: str) -> Iterator[SignedAmount]:
    """Every number in `text` written with a currency sign, as `signed_amount` reads the first."""
    signs = "".join(sorted({character for character in text if unicodedata.category(character) == "Sc"}))
    if not signs:
        return
    masked = _QUOTED_TEXT.sub(lambda found: "x" * len(found[0]), text)
    for found in _signed_number(signs).finditer(masked):
        start, end = found.span()
        led_on = found["led"] is not None and _MORE_DIGITS.match(masked, found.end("led"))
        if led_on or _DIGITS_BEFORE.search(masked, 0, start):
            continue
        if found["led"] is None:
            number = found["minus"].replace("\u2212", "-") + _number_bea_reads(found["trailed"])
            yield SignedAmount(text[start:end], found["trail"], number, None, start)
            continue
        if found["outer"] and found["inner"]:
            continue
        after = _COMMODITY_AFTER.match(masked, end)
        code = None if after is None else after[1]
        number = (found["outer"] + found["inner"]).replace("\u2212", "-") + _number_bea_reads(found["led"])
        yield SignedAmount(text[start : end if after is None else after.end()], found["lead"], number, code, start)


def _sign_code(sign: str, operating: Callable[[], Sequence[str]]) -> str | None:
    """The code a sign stands for here: the one commodity it names, else the sole operating currency it may be."""
    named = SYMBOL_CURRENCIES.get(sign, ())
    if len(named) == 1:
        return named[0]
    candidates = named or _SIGN_MAY_BE.get(sign, ())
    if not candidates:
        return None
    currencies = list(operating())
    return currencies[0] if len(currencies) == 1 and currencies[0] in candidates else None


def currency_sign_advice(
    signed: SignedAmount, operating: Callable[[], Sequence[str]], *, bare: Callable[[], str | None] | None = None
) -> str:
    """`'$12.50': Beancount amounts take a commodity code …; write '12.50 USD'.` for a number typed with a sign.

    The code is one typed after the number, else the commodity the sign names
    when it names one (`€` is EUR), else the ledger's sole operating currency
    when the sign may stand for it (`$` on a USD or CAD ledger), and else a
    `CURRENCY` placeholder. `operating` is read only when it decides. `bare`,
    the operating currency a number alone would take, adds that the number
    alone is enough. The sign is never stripped silently (w1/602). Twin of
    `bea_engine.amounts`, kept in step by a test.
    """
    code = signed.code or _sign_code(signed.sign, operating)
    advice = f"{signed.typed!r}: Beancount amounts take a commodity code after the number, not a currency sign; "
    if code is None:
        examples = (SYMBOL_CURRENCIES.get(signed.sign) or _SIGN_MAY_BE.get(signed.sign) or ())[:2]
        such = f", such as {' or '.join(examples)}" if examples else ""
        return advice + f"write '{signed.number} CURRENCY' with the commodity's code{such}."
    advice += f"write '{signed.number} {code}'"
    if bare is not None and bare() == code:
        advice += f", or '{signed.number}' alone, which takes the operating currency {code}"
    return advice + "."


def _signed_number_advice(value: str) -> str | None:
    """The refusal of a whole number value typed with a currency sign (`$1000`), or None."""
    signed = signed_amount(value)
    if signed is None or signed.typed != value.strip() or signed.code is not None:
        return None
    return f"Invalid amount {value!r}: write the number without its currency sign, such as '{signed.number}'."


# --------------------------------------------------------------------------- #
# A number an ordinary space splits (w1/607)
# --------------------------------------------------------------------------- #

#: Twins of `bea_engine.amounts._SPACE_JOINED`, `_SPACE_GROUPED` and `_SPACE_RULE`.
_SPACE_JOINED = re.compile(
    r"(?<![\w.,:#^'\u2019+\-\u2212])(?P<sign>[+\-\u2212]?)"
    r"(?P<digits>[0-9](?:[0-9.,]*[0-9])?(?:[ \t]+[0-9](?:[0-9.,]*[0-9])?)+)"
)
_SPACE_GROUPED = re.compile(r"[0-9]{1,3}(?: [0-9]{3})+(?:[.,][0-9]+)?")
_SPACE_RULE = "Beancount ends a number at a space, so a space between digits is not read as a thousands separator"
_QUOTED_OR_COMMENT = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\r\n]*')


class SpaceJoined(NamedTuple):
    """Digits an ordinary space joins, with the sign typed before them, and the number `bea import` reads, if one.

    Twin of `bea_engine.amounts.SpaceJoined` (w1/607).
    """

    typed: str
    reading: str | None


def space_joined_numbers(text: str) -> list[SpaceJoined]:
    """Every number in `text` that an ordinary space splits (`1 250,50`), outside quoted strings and comments.

    Beancount ends a number at a space, so a refusal quoted only the group
    after it and named `250.50`, a thousand short (w1/607). The space is never
    read as grouping. Twin of `bea_engine.amounts`, kept in step by a test.
    """
    masked = _QUOTED_OR_COMMENT.sub(lambda found: "x" * len(found[0]), text)
    joined = []
    for found in _SPACE_JOINED.finditer(masked):
        digits = found["digits"]
        reading = None
        if _SPACE_GROUPED.fullmatch(digits):
            reading = found["sign"].replace(TYPOGRAPHIC_MINUS, "-") + digits.replace(" ", "").replace(",", ".")
        joined.append(SpaceJoined(text[found.start() : found.end()], reading))
    return joined


def space_joined_refusal(joined: SpaceJoined) -> str:
    """`Invalid amount '1 250,50': it holds a space between digits and a decimal comma. …; write … as 1250.50.`

    No number is named for digits that spaces part otherwise (`1 2,50`).
    Twin of `bea_engine.amounts.space_joined_refusal` (w1/607).
    """
    said = f"Invalid amount {joined.typed!r}: it holds a space between digits"
    comma = "," in joined.typed
    if joined.reading is None:
        fraction = ", with its fraction after a decimal point" if comma else ""
        return (
            f"{said} that does not group them in threes. {_SPACE_RULE}; write the number you mean without it{fraction}."
        )
    if comma:
        said += f" and a decimal comma. {_SPACE_RULE}. {_DECIMAL_COMMA_RULE}"
        return f"{said}; write this number as {joined.reading}."
    return f"{said}. {_SPACE_RULE}; write this number as {joined.reading}."


# --------------------------------------------------------------------------- #
# A commodity code written before its number (w1/604)
# --------------------------------------------------------------------------- #

#: A commodity code typed before its number, as statements and invoices print
#: amounts (`EUR 12.50`, `CHF 1'234.50`, `EUR 1.234,50`), with a sign before
#: the code or the number. The code starts a field, after a space, `{` or `@`
#: (`EUR12` is one commodity), and the number is one `bea` reads: grouped in
#: threes, or with a decimal comma it reads as a point.
_CODE_FIRST = re.compile(
    r"(?<![^\s{@])(?P<outer>[+\-\u2212]?)(?P<code>[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)[ \t]+(?P<inner>[+\-\u2212]?)"
    rf"(?P<number>{_POINT_GROUPED_DECIMAL_COMMA}|[0-9]{{1,3}}(?:,[0-9]{{3}})+(?:\.[0-9]*)?"
    rf"|{_ANY_GROUPED}|[0-9]+,[0-9]+|[0-9]+(?:\.[0-9]*)?|\.[0-9]+)"
    r"(?![\w.'\u2019/-]|,[0-9])"
)


class CodeFirstAmount(NamedTuple):
    """A commodity code typed before its number: `EUR 12.50`, `-EUR 12.50`, `EUR -12.50` (w1/604).

    `number` is the one `bea` reads as the typed amount, with its sign (`-EUR
    1.234,50` is -1234.50); `start` and `end` span `typed` in the text.
    """

    typed: str
    number: str
    code: str
    start: int
    end: int

    @property
    def written(self) -> str:
        """The amount as Beancount writes it, number first: `12.50 EUR`."""
        return f"{self.number} {self.code}"


def code_first_amounts(text: str) -> list[CodeFirstAmount]:
    """Every amount in `text` typed with its commodity code before its number, outside quoted strings.

    Beancount writes the commodity after the number, and its parser refused
    `EUR 12.50` as `unexpected NUMBER` and `-EUR 12.50` as `unexpected
    CURRENCY`, naming tokens and no remedy (w1/604). A sign may sit before the
    code or the number, not both. The number is read whole when a space groups
    it in threes (`EUR 1 250,50`), and not at all when spaces part it
    otherwise (`EUR 12 50`) (w1/607). Twin of `bea_engine.amounts`, kept in
    step by a test.
    """
    masked = _QUOTED_TEXT.sub(lambda found: "x" * len(found[0]), text)
    amounts = []
    for found in _CODE_FIRST.finditer(masked):
        if (found["outer"] and found["inner"]) or _MORE_DIGITS.match(masked, found.end()):
            continue
        number = (found["outer"] + found["inner"]).replace("\u2212", "-") + _number_bea_reads(found["number"])
        amounts.append(CodeFirstAmount(text[found.start() : found.end()], number, found["code"], *found.span()))
    return amounts


def code_first_advice(typed: str, written: str) -> str:
    """`'EUR 12.50': Beancount writes the commodity after the number; write '12.50 EUR'.` (w1/604).

    The amount is never reordered for you, as a currency sign is never
    stripped (w1/602). Twin of `bea_engine.amounts`, kept in step by a test.
    """
    return f"{typed!r}: Beancount writes the commodity after the number; write '{written}'."


# A slash currency needs a letter somewhere in its token: /0-J is a currency,
# while /0-5 holds a zero divisor followed by subtraction.
_ZERO_DIVISOR = re.compile(r"/\s*[-+]?(?:0+(?:\.0*)?|\.0+)(?![\d.]|[A-Z0-9'._-]*[A-Z])")
"""A literal zero divisor in amount arithmetic, which segfaults Beancount's parser."""

# A slash currency is one token to Beancount's lexer, the longest match at
# its slash: /0J and /0-J are currencies, while /0-5 divides by zero and then
# subtracts. Its token needs a letter.
_SLASH_CURRENCY = re.compile(r"/[A-Z0-9'._-]*[A-Z]")
_NUMBER = re.compile(r"(?:\d+(?:,\d{3})*(?:\.\d*)?|\.\d+)")


class _NotArithmetic(Exception):
    """The text after a slash is not an expression this check can read; the parser reports it."""


class _ZeroDivisor(Exception):
    """A division whose divisor is exactly zero."""


class _Expression:
    """Beancount's `number_expr`: numbers, unary `+`/`-`, `+ - * /` and parentheses.

    Evaluated iteratively with an explicit frame stack — matching the grammar
    and `Decimal` under the active context — so deeply nested divisors
    (`10/((((...))))` or `10/---...0`) never hit Python's recursion limit or
    overflow the C stack on any platform. Every division checks its divisor
    before dividing.
    """

    def __init__(self, text: str, start: int) -> None:
        self.text = text
        self.at = start

    def _peek(self) -> str:
        while self.at < len(self.text) and self.text[self.at] in " \t":
            self.at += 1
        return self.text[self.at] if self.at < len(self.text) else ""

    def unary(self) -> Decimal:
        # Each frame represents an open `(` waiting for its inner expression
        # and closing `)`: [paren_sign, expr_acc, expr_op, term_acc, term_op],
        # where paren_sign is 0 (no minus), -1 (odd minuses), or 1 (even >0
        # minuses, which still rounds under the active Decimal context).
        frames: list[list[Decimal | str | int | None]] = []

        while True:
            # Unary signs bind tightest in the grammar, so `/-0-5` divides by `-0`.
            sign = 0
            while (char := self._peek()) in ("+", "-"):
                self.at += 1
                if char == "-":
                    sign = -1 if sign >= 0 else 1

            if char == "(":
                self.at += 1
                frames.append([sign, None, None, None, None])
                continue

            number = _NUMBER.match(self.text, self.at)
            if number is None:
                raise _NotArithmetic
            self.at = number.end()
            value = Decimal(number[0].replace(",", ""))
            if sign < 0:
                value = -value
            elif sign > 0:
                value = +value

            while True:
                if not frames:
                    return value

                frame = frames[-1]
                term_acc = frame[3]
                term_op = frame[4]
                if term_op is None:
                    term_val = value
                elif term_op == "*":
                    assert isinstance(term_acc, Decimal)
                    term_val = term_acc * value
                else:
                    if value == 0:
                        raise _ZeroDivisor
                    assert isinstance(term_acc, Decimal)
                    term_val = term_acc / value

                op = self._peek()
                if op in ("*", "/") and not _SLASH_CURRENCY.match(self.text, self.at):
                    self.at += 1
                    frame[3] = term_val
                    frame[4] = op
                    break

                expr_acc = frame[1]
                expr_op = frame[2]
                if expr_op is None:
                    expr_val = term_val
                elif expr_op == "+":
                    assert isinstance(expr_acc, Decimal)
                    expr_val = expr_acc + term_val
                else:
                    assert isinstance(expr_acc, Decimal)
                    expr_val = expr_acc - term_val

                if op in ("+", "-"):
                    self.at += 1
                    frame[1] = expr_val
                    frame[2] = op
                    frame[3] = None
                    frame[4] = None
                    break

                if op != ")":
                    raise _NotArithmetic
                self.at += 1
                paren_sign = frame[0]
                frames.pop()
                if paren_sign == -1:
                    value = -expr_val
                elif paren_sign == 1:
                    value = +expr_val
                else:
                    value = expr_val


def _divides_by_zero(text: str) -> bool:
    """Whether any division in one line of amount text has a divisor that evaluates to zero.

    The divisor of a slash is the unary operand right after it, because `*`
    and `/` bind tighter than `+` and `-`; every slash is tried, so a zero
    divisor nested inside another divisor or a dividend is found too.
    """
    for slash in re.finditer("/", text):
        if _SLASH_CURRENCY.match(text, slash.start()):
            continue
        # The parser reads under the active context, and again under a wide
        # one when that rounded, so a divisor zero under either crashes it.
        for wide in (False, True):
            with localcontext() as context:
                if wide:
                    context.prec = max(context.prec, len(text)) + 2
                try:
                    if _Expression(text, slash.end()).unary() == 0:
                        return True
                except _ZeroDivisor:
                    return True
                except (_NotArithmetic, ArithmeticError):
                    break
    return False


#: Ledger text no amount arithmetic is in: strings, `;` comments, `#tag`
#: and `^link` tokens (a hierarchical `#proj/0` holds a `/0` that is not a
#: divisor), and the org-mode and other lines Beancount skips at a line start.
_NOT_ARITHMETIC = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\n]*|#[^\s;"\']*|\^[^\s;"\']*|^[*:#!&?%][^\n]*', re.MULTILINE)


def zero_divisor_line(text: str) -> int | None:
    """The first line of ledger text holding a literal zero divisor outside strings, comments, and tags."""
    code = _NOT_ARITHMETIC.sub(lambda found: re.sub(r"[^\n]", " ", found.group()), text)
    for number, line in enumerate(code.split("\n"), start=1):
        if _ZERO_DIVISOR.search(line):
            return number
    return None


def evaluated_zero_divisor_line(text: str) -> int | None:
    """The first line whose amount arithmetic divides by zero, computed or literal.

    The literal scan above cannot see a divisor the grammar evaluates, such
    as `100/(2-2)`, and Beancount's parser crashes on it all the same. The
    engine twin guards the formatter's render with this scan; here it guards
    the batch syntax scan and names the line of a ledger whose load crashed.
    """
    code = _NOT_ARITHMETIC.sub(lambda found: re.sub(r"[^\n]", " ", found.group()), text)
    for number, line in enumerate(code.split("\n"), start=1):
        if _divides_by_zero(line):
            return number
    return None


def crashing_divisor_line(text: str) -> int | None:
    """The line the engine's render refuses for a zero divisor: a literal one first, then a computed one.

    In that order, so every mode of `bea format` and a crashed load name
    the same line of a file.
    """
    line = zero_divisor_line(text)
    return line if line is not None else evaluated_zero_divisor_line(text)


def check_decimal_notation(text: str) -> None:
    """Reject the amount spellings that never reach a useful engine answer.

    Both checks run here, at the input boundary, because both cost more to
    diagnose once the expression is inside the engine: an exponent is rejected
    by a parser that cannot say which posting it came from, and a zero divisor
    crashes it outright.
    """
    # A cost label or comment may contain an exponent-looking string. Only
    # reject numeric tokens, leaving native arithmetic and quoted text alone.
    # The engine reads a number grouped in threes (`1'000e5`) without its
    # separators (w1/411), so both checks read it that way too.
    unquoted = _without_grouping(re.sub(r'"(?:[^"\\]|\\.)*"|;[^\r\n]*', "", text))
    match = re.search(r"(?<![\w.:#^'\-])[-+]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+(?![\w.])", unquoted)
    if match:
        raise UsageError(_SCIENTIFIC_NOTATION_MESSAGE.format(match[0]))
    # Upstream's parser segfaults on a zero divisor rather than reporting it,
    # which takes the whole engine process down and leaves nothing to attribute
    # to a posting. One amount's arithmetic is small enough to evaluate here,
    # so a computed divisor (`100/(2-2)`) is refused like a literal one (w1/274).
    # The engine reads a U+2212 as `-` (w1/397), so `/−0` and `/(2−2)` are judged as it will read them,
    # and `/(1'000 - 1'000)` as the zero it is: it crashed the parser past this check.
    masked = re.sub(r'"(?:[^"\\]|\\.)*"|;[^\r\n]*', " ", text)
    if _divides_by_zero(_without_grouping(masked).replace(TYPOGRAPHIC_MINUS, "-")):
        raise UsageError(
            f"Division by zero in {text.strip()!r}. Beancount evaluates amount arithmetic while parsing, "
            "and a zero divisor crashes it outright, so bea refuses the expression instead of sending it."
        )
