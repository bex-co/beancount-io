"""Amount-string validation shared by structured input and CSV extraction."""

from __future__ import annotations

import functools
import math
import re
import unicodedata
from collections.abc import Callable, Iterator, Sequence
from decimal import Decimal, Inexact, InvalidOperation, Rounded, localcontext
from typing import Any, NamedTuple

_PLAIN_DECIMAL = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)")
"""A decimal without exponent notation, the only spelling that reaches here."""

_QUOTED_OR_COMMENT = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\r\n]*')
"""Quoted strings and comments, inside which an `@@` is text, not a price."""

#: U+2212 MINUS SIGN. Statements, PDFs, spreadsheets and chat answers write it,
#: and on screen it is the same sign as `-`, which is the only one Beancount's
#: grammar reads (w1/397).
TYPOGRAPHIC_MINUS = "\u2212"

_RESPELLED_OR_TEXT = re.compile(
    r'"(?:[^"\\]|\\.)*"|;[^\r\n]*|(?<![^\s";])[^\s";]*:[^\s";]*'
    r"|(?<![\w.:#^'])\.(?=\d)|(?<![^\W\d])(?<![#^'\-])\u2212"
)
"""Quoted strings, comments, account names, the dot that starts a number
written without its zero, and a U+2212 that is a sign or a subtraction.

A U+2212 inside a name stays as typed: Beancount reads non-ASCII characters
in account components, so `Assets:Bank:A−B` is a valid account, and so are
`Q1−5`, `O'Brien−X` and `X-−Y`. An account name always holds a `:` and a
number or its arithmetic never does, so a word holding one is matched whole
and kept. Elsewhere the sign stays as typed after a letter, `_`, `#`, `^`,
`'` or `-`, where it stands in a currency, tag or link, and reads as `-`
after a digit, `.` or `)`: `10.50−0.50` and `3*4−1` subtract, as they did
before #290 judged the digit in `Q1−5` and in `10.50−0.50` alike (w1/452).
"""

_LEADING_TYPOGRAPHIC_MINUS = re.compile(r"^(\s*)\u2212")

#: The characters statements, PDFs, spreadsheets and chat answers group
#: thousands with: U+00A0 NO-BREAK SPACE, U+202F NARROW NO-BREAK SPACE (the
#: CLDR group separator for French) and U+2009 THIN SPACE (w1/399), and the
#: Swiss and Liechtenstein apostrophe, typed as `'` or turned by smart
#: punctuation into U+2019 RIGHT SINGLE QUOTATION MARK (w1/411). `bea import`
#: reads all five. Twin of `cli.amounts.GROUP_SEPARATORS`; keep the two in step.
GROUP_SEPARATORS = "\u00a0\u202f\u2009'\u2019"

#: A number token that may hold one of them between its digits. It starts
#: where a number can: not after a name character, `.`, `,`, an apostrophe,
#: or a sign that follows one, where the digits belong to an account,
#: currency, tag or another number and the space sits between fields. Its
#: sign may be a U+2212, which these paths read as `-` (w1/397): left out of
#: the token, a refusal's suggested number dropped it (w1/414).
_SPACED_NUMBER = re.compile(
    r"(?<![\w.:#^'\u2019,+\-\u2212])[+\-\u2212]?[0-9](?:[.,]?[0-9]|[\u00a0\u202f\u2009'\u2019](?=[0-9]))*\.?"
)
_GROUPED_IN_THREES = re.compile(
    r"[+\-\u2212]?[0-9]{1,3}([\u00a0\u202f\u2009'\u2019])[0-9]{3}(?:\1[0-9]{3})*(?:\.[0-9]*)?"
)
#: The same grouping with its fraction after a decimal comma, as French and
#: Belgian statements write `1<U+202F>250,50` and Swiss ones `1'250,50`. The
#: separators group in threes; the comma is what `bea` does not read (w1/413).
_GROUPED_BEFORE_A_DECIMAL_COMMA = re.compile(
    r"[+\-\u2212]?[0-9]{1,3}([\u00a0\u202f\u2009'\u2019])[0-9]{3}(?:\1[0-9]{3})*,[0-9]+"
)
#: A number grouped in threes by a group separator or an ordinary space, with
#: any fraction after a point or a comma, as it is typed beside a currency
#: sign or code (`€1 250,50`, `EUR 1<U+202F>250.50`). Never the start of a
#: longer number (`1 234.567,50`). Advice names it whole (w1/607).
_ANY_GROUPED = rf"[0-9]{{1,3}}(?:[ {GROUP_SEPARATORS}][0-9]{{3}})+(?:\.[0-9]*|,[0-9]+)?(?![.,]?[0-9])"
#: Zeros alone before one comma and three digits (`0,250`): nobody groups
#: thousands behind a lone zero, so the comma is a decimal comma, as `bea
#: import` reads it. Beancount's grammar reads 250, a thousandfold (w32/001).
_LONE_ZERO = r"0{1,3},[0-9]{3}"
_GROUPED_BY_COMMAS = re.compile(rf"[+-]?(?!{_LONE_ZERO}\Z)[0-9]{{1,3}}(?:,[0-9]{{3}})+(?:\.[0-9]*)?")
#: A number as Beancount's lexer reads one, without a sign.
_NUMBER_TOKEN = re.compile(r"[0-9](?:,?[0-9])*(?:\.[0-9]*)?")
#: Such a number in typed text, with its sign, as `number`. Strings, comments,
#: dates, names and other numbers are matched whole and skipped, as
#: Beancount's lexer reads them: `{2025-01-10,250 EUR}` costs 250.
_LONE_ZERO_OR_TEXT = re.compile(
    r'"(?:[^"\\]|\\.)*"|;[^\r\n]*|[0-9]{4,}[-/][0-9]+[-/][0-9]+|[^\W\d][\w:.\'-]*'
    rf"|(?P<number>(?:(?<![\w.)])[+\-\u2212])?{_LONE_ZERO}(?![0-9.]|,[0-9]))"
    rf"|{_NUMBER_TOKEN.pattern}"
)
#: Digits after spaces or a group separator: the number before them goes on.
_MORE_DIGITS = re.compile(rf"[ \t{GROUP_SEPARATORS}]+[0-9]")
#: Digits and spaces or a group separator before a position: a number ends there.
_DIGITS_BEFORE = re.compile(rf"[0-9][ \t{GROUP_SEPARATORS}]+\Z")

_ZERO_DIVISOR = re.compile(r"/\s*[-+]?(?:0+(?:\.0*)?|\.0+)(?![\d.]|[A-Z0-9'._-]*[A-Z])")
#: Ledger text no amount arithmetic is in: strings, `;` comments, `#tag`
#: and `^link` tokens (a hierarchical `#proj/0` holds a `/0` that is not a
#: divisor), and the org-mode and other lines Beancount skips at a line start.
#: Twin of `cli.amounts._NOT_ARITHMETIC`: the two execution environments
#: cannot import each other, so keep the alternatives in step (w5/759).
_NOT_ARITHMETIC = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\n]*|#[^\s;"\']*|\^[^\s;"\']*|^[*:#!&?%][^\n]*', re.MULTILINE)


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


def zero_divisor_line(text: str) -> int | None:
    """The first literal zero divisor in ledger text, before the parser can crash.

    The frontend twin in `cli.amounts` protects batch syntax scans. This copy
    protects text already read by the engine, including piped formatter input.
    Strings, comments, tags, links and skipped org-mode lines contain no
    amount arithmetic.
    """
    code = _NOT_ARITHMETIC.sub(lambda found: re.sub(r"[^\n]", " ", found.group()), text)
    for number, line in enumerate(code.split("\n"), start=1):
        if _ZERO_DIVISOR.search(line):
            return number
    return None


def evaluated_zero_divisor_line(text: str) -> int | None:
    """The first line whose amount arithmetic divides by zero, computed or literal.

    The literal scan above cannot see a divisor the grammar evaluates, like
    `100/(2-2)`: Beancount's parser crashes on it outright, so a path that
    parses text it has read (such as the formatter's render of a file or
    piped input) must refuse it before parsing, naming the line the same way.
    Tags, links, strings, comments and skipped lines hold no arithmetic and
    are stripped first, exactly as the literal scan strips them.
    """
    code = _NOT_ARITHMETIC.sub(lambda found: re.sub(r"[^\n]", " ", found.group()), text)
    for number, line in enumerate(code.split("\n"), start=1):
        if _divides_by_zero(line):
            return number
    return None


def divides_by_zero_at(text: str, number: int) -> bool:
    """Whether line `number` of ledger text divides by zero, by the scan `evaluated_zero_divisor_line` uses.

    A zero divisor whose result feeds more arithmetic, like `(30/0)*2`, does
    not crash the parser: it records CPython's `SystemError` at that line and
    drops the entry. This tells that error apart from any other (w1/489).
    """
    code = _NOT_ARITHMETIC.sub(lambda found: re.sub(r"[^\n]", " ", found.group()), text)
    lines = code.split("\n")
    return 0 < number <= len(lines) and _divides_by_zero(lines[number - 1])


DECIMAL_COMMA_HELP = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25'; "
    "write the fraction after a decimal point, or remove the separators."
)
#: Why a decimal comma after digits grouped in threes is refused (w1/413).
#: Twin of `cli.amounts._DECIMAL_COMMA_RULE`.
_DECIMAL_COMMA_RULE = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25', "
    "so the fraction goes after a decimal point"
)


class JsonFloat:
    """A JSON float's source text, kept so the refusal quotes what was typed.

    Parsing into a `float` first loses the literal: `1.10` becomes `1.1`,
    long decimals lose digits, and `1E400` becomes `inf` — and the hint then
    names a different amount, precision or tolerance than the user sent
    (w5/735). JSON entry points parse floats into this instead, and refuse it
    quoting the literal. Deliberately not a `str` or `float`, so nothing
    coerces or serializes it by accident.
    """

    __slots__ = ("literal",)

    def __init__(self, literal: str) -> None:
        self.literal = literal

    def __repr__(self) -> str:
        return f"JsonFloat({self.literal!r})"

    def __eq__(self, other: Any) -> bool:
        return isinstance(other, JsonFloat) and other.literal == self.literal


#: The transport marker for a `JsonFloat` between the frontend and the engine.
#: The frontend cannot import this module (and the engine cannot import the
#: frontend's twin), so a marked float crosses the request pipe as
#: `{"__json_float__": <literal>}`, and the engine's request parser restores
#: it with `restore_json_float`. A user object of exactly that shape in a
#: numeric position is refused as the float it claims to be.
JSON_FLOAT_MARKER = "__json_float__"


def restore_json_float(mapping: Any) -> Any:
    """The `object_hook` half of the `JsonFloat` transport: the marker dict back to a marked float."""
    if isinstance(mapping, dict) and set(mapping) == {JSON_FLOAT_MARKER}:
        literal = mapping[JSON_FLOAT_MARKER]
        if isinstance(literal, str):
            return JsonFloat(literal)
    return mapping


def parse_decimal_number(value: str, *, grouping: bool = True) -> Decimal:
    """The frontend's finite ASCII decimal rule, repeated across the engine boundary.

    Comma grouping in threes (`1,538.25`) is the flag spelling Beancount's own
    grammar reads; a structured field passes `grouping=False`, because its
    text is converted as written rather than through this result.
    """
    typed = value.strip()
    require_decimal_notation(typed)
    # `−250` is the `-250` it looks like, as `bea import` reads it (w1/397).
    text = with_ascii_sign(typed)
    if grouping and _GROUPED_BY_COMMAS.fullmatch(text):
        return Decimal(text.replace(",", ""))
    if grouping:
        # `1<U+202F>250.00` or `1'250.00`, grouped with a no-break or thin
        # space or an apostrophe, as `bea import` reads it (w1/399, w1/411).
        if _GROUPED_IN_THREES.fullmatch(text):
            return Decimal(_without_group_separators(text))
        misplaced = misgrouped(text)
        if misplaced is not None:
            # `misgrouped` names a token inside text; here it may advise only when
            # that token is the whole amount, never an operand behind a sign.
            index, number = misplaced
            whole = _without_group_separators(text)
            whole = whole.replace(",", ".") if text[index] == "," else decimal_comma_reading(whole) or whole
            if whole == number:
                raise ValueError(
                    f"Invalid amount {value!r}: it holds {misgrouping_name(text[index])}. "
                    f"{grouping_rule(text[index], number)}"
                )
        # `1 250,50` is refused naming 1250.50, never the generic sentence (w1/607).
        joined = space_joined_numbers(typed)
        if joined and joined[0].typed == typed:
            raise ValueError(space_joined_refusal(joined[0]))
    if not re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)", text):
        if grouping and _comma_is_the_obstacle(text):
            raise ValueError(decimal_comma_refusal(value, text))
        # `$1000` has ASCII digits; its sign is what Beancount does not read (w1/602).
        raise ValueError(
            _signed_number_advice(value)
            or f"Invalid amount {value!r}. Use finite decimal notation with ASCII digits, such as '1538.25'."
        )
    return Decimal(text)


def _comma_is_the_obstacle(text: str) -> bool:
    """Whether a refused number fails on its commas rather than on something else.

    The frontend twin's rule: only digits, commas and points, with commas that
    are not grouping in threes before the fraction. `$1,500.00`, `~1,500` and
    `1,500.5.5` group correctly and get the generic message (w1/370).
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
#: Twin of `cli.amounts`; the two execution environments cannot import each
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

    Euro amounts are often written with a decimal comma (`€12,50`), and with a
    point between thousands (`€1.234,50`), as `bea import` reads them. The
    advice copied the comma, which the comma rule refused next, or stopped at
    it and suggested `1.234 EUR`, a thousandth of the amount. A comma that
    groups in threes (`1,000`, `1,234.50`) is how `bea` reads it already and
    stays, as does any number no locale reads one way.
    """
    # `1 250,50` and `1<U+202F>250,50` are 1250.50, as `bea import` reads them (w1/607).
    number = "".join(character for character in number if character not in " " + GROUP_SEPARATORS)
    if not _GROUPED_BY_COMMAS.fullmatch(number) and re.fullmatch(
        rf"[0-9]+,[0-9]+|{_POINT_GROUPED_DECIMAL_COMMA}", number
    ):
        return number.replace(".", "").replace(",", ".")
    return number


#: A number, with the sign typed before it, whose comma can only be a decimal
#: comma: points group its thousands in threes before it (`1.234,50`), one or
#: two digits follow it (`12,50`, `0,9`) (w1/606), or a lone zero does not
#: group the three that do (`0,250`, w32/001).
_DECIMAL_COMMA_ONLY = re.compile(
    rf"(?P<sign>[+\-\u2212]?)(?P<digits>{_POINT_GROUPED_DECIMAL_COMMA}|[0-9]+,[0-9]{{1,2}}|{_LONE_ZERO})"
)


def decimal_comma_refusal(typed: str, number: str) -> str:
    """The refusal of `typed`, whose `number` holds a comma that does not group in threes.

    A comma that can only be a decimal comma is named as one, with the number
    `bea import` reads from the same cell (w1/606): `Invalid amount
    '1.234,50': it holds a decimal comma. …; write this number as 1234.50.`
    The two remedies offered before, read literally, gave `1.234.50`, refused
    next, and `1.23450`, a thousandth of the amount, written with exit 0. A
    number either reading fits (`1,5000`, the Indian `1,00,000.00`) keeps
    them. Twin of `cli.amounts._decimal_comma_refusal`.
    """
    reading = decimal_comma_reading(number)
    if reading is None:
        return f"Invalid amount {typed!r}. {DECIMAL_COMMA_HELP}"
    return f"Invalid amount {typed!r}: it holds {misgrouping_name(',')}. {grouping_rule(',', reading)}"


def decimal_comma_reading(number: str) -> str | None:
    """`number` as `bea import` reads it when its comma can only be a decimal comma (`-1.234,50` is -1234.50)."""
    found = _DECIMAL_COMMA_ONLY.fullmatch(number)
    return None if found is None else found["sign"].replace("\u2212", "-") + _number_bea_reads(found["digits"])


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
    separator is read whole (`€1 250,50` is 1250.50); one that spaces part
    otherwise (`€12 50`) has no sign advice, since naming `€12` alone dropped
    the rest of the digits (w1/607). Twin of `cli.amounts`, kept in step by a
    test.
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
    `cli.amounts`, kept in step by a test.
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

#: Number tokens with only ordinary spaces or tabs between them, as French,
#: Belgian, Polish, Czech, Swedish and Russian statements group thousands
#: when typed by hand (`1 250,50`). It starts where `_SPACED_NUMBER` starts a
#: number, with the sign typed before it, and each token starts and ends with
#: a digit.
_SPACE_JOINED = re.compile(
    r"(?<![\w.,:#^'\u2019+\-\u2212])(?P<sign>[+\-\u2212]?)"
    r"(?P<digits>[0-9](?:[0-9.,]*[0-9])?(?:[ \t]+[0-9](?:[0-9.,]*[0-9])?)+)"
)
#: The same digits grouped in threes by single spaces, with any fraction after a point or a comma.
_SPACE_GROUPED = re.compile(r"[0-9]{1,3}(?: [0-9]{3})+(?:[.,][0-9]+)?")
#: Why a space between digits is refused. Twin of `cli.amounts._SPACE_RULE`.
_SPACE_RULE = "Beancount ends a number at a space, so a space between digits is not read as a thousands separator"


class SpaceJoined(NamedTuple):
    """Digits an ordinary space joins in typed text, with the sign typed before them: `-1 250,50` (w1/607).

    `reading` is the number `bea import` reads from the same text when single
    spaces group the digits in threes (`-1250.50`), else None: `1 2,50` and
    `1234 567,89` have no one reading, so no number is named for them.
    """

    typed: str
    reading: str | None

    def holds(self, token: str) -> bool:
        """Whether `token`, a number Beancount's lexer read, is one of those the spaces part this into."""
        return token in re.split(r"[ \t]+", self.typed.lstrip("+-\u2212"))


def space_joined_numbers(text: str) -> list[SpaceJoined]:
    """Every number in `text` that an ordinary space splits, outside quoted strings and comments.

    Beancount ends a number at a space, so its lexer quoted only the group
    after it: `1 250,50` was refused as `'250,50'` and told to write
    `250.50`, a thousand short, which then wrote with exit 0, and the minus
    of `-1 250,50` was dropped too. Twin of `cli.amounts`, kept in step by a
    test. The space is never read as grouping: these numbers are refused.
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

    w1/413's sentence for `1<U+202F>250,50`, with the space named as what
    Beancount does not read between digits. The number named keeps the sign
    typed before it. Digits that spaces part otherwise (`1 2,50`) are refused
    without one. Twin of `cli.amounts`, kept in step by a test.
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
    otherwise (`EUR 12 50`), since naming `EUR 12` alone dropped digits
    (w1/607). Twin of `cli.amounts`, kept in step by a test.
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
    stripped (w1/602). Twin of `cli.amounts`, kept in step by a test.
    """
    return f"{typed!r}: Beancount writes the commodity after the number; write '{written}'."


def require_plain_decimal(value: Any) -> Any:
    """`require_decimal_notation`, plus `parse_decimal_number`'s ASCII rule for text.

    `Decimal()` also reads `1_000`, Arabic-Indic and full-width digits, which
    Beancount's own grammar — and so `add transaction --posting` — refuses.
    A leading U+2212 is read as `-`, as `--posting` reads it. Already-converted
    Decimals and integers pass unchanged.
    """
    require_decimal_notation(value)
    if isinstance(value, str):
        parse_decimal_number(value, grouping=False)
        # The text is converted as written, so a sign Decimal cannot read is respelled.
        return with_ascii_sign(value)
    return value


class Repeating(Decimal):
    """A quotient that does not terminate (`100/3`), at Beancount's own 28-digit reading.

    `parse_exact` marks each one, so a write can refuse it instead of storing
    `33.33333333333333333333333333 USD`: every report in that currency then
    printed 26 decimals, and the trial balance grew a rounding line (w1/313).
    The grammar divides a `@@` total into a unit price, which is marked too
    when the units do not divide it (`@@ 100 USD` over 3), so a total is
    judged as typed, never by that divided price (w1/317).
    """


def refuse_repeating(subject: str, number: Any, currency: Any, instead: str = "") -> None:
    """Refuse an amount whose arithmetic does not terminate, naming what to write instead.

    `subject` names the input as the user typed it, such as `--amount '100/3
    USD'`; `instead` adds another way to write it. Exact arithmetic (`84/2`,
    `10/4`) is not marked and passes.
    """
    if not isinstance(number, Repeating):
        return
    unit = f" {currency}" if isinstance(currency, str) else ""
    raise ValueError(
        f"{subject} does not divide exactly: Beancount would store {format(number, 'f')}{unit}, and every report "
        f"in its currency would then print that many decimal places. Write the amount to the precision you mean, "
        f"such as {format(written_example(number), 'f')}{unit}{instead}."
    )


def written_example(number: Decimal) -> Decimal:
    """A repeating `number` cut to what a person would write: cents, or its first significant digit if finer."""
    return number.quantize(Decimal(1).scaleb(-max(2, 1 - number.adjusted())))


def refuse_repeating_posting(subject: str, posting: Any, text: str) -> None:
    """`refuse_repeating` for a parsed posting's units, cost and price.

    `text` is the posting as typed, `subject` how to name it. A per-unit cost
    or `@` price that does not terminate (`{100/3 USD}`) wrote 28 digits just
    as units did (w1/317). A `@@` total is judged as typed: the grammar
    divides even an exact one (`@@ 100 USD` over 3) into a repeating price.
    """
    units = posting.units
    refuse_repeating(subject, getattr(units, "number", None), getattr(units, "currency", None))
    cost = posting.cost
    if cost is not None:
        currency = getattr(cost, "currency", None)
        lot = ", or give the lot's total cost instead, which stays exact"
        refuse_repeating(f"The cost in {subject}", getattr(cost, "number_per", None), currency, lot)
        refuse_repeating(f"The total cost in {subject}", getattr(cost, "number_total", None), currency)
    price = posting.price
    if price is None:
        return
    if "@@" in _QUOTED_OR_COMMENT.sub("", text):
        total = split_total_price(text)
        if total is not None:
            refuse_repeating(f"The total price in {subject}", *total)
        return
    total_instead = ", or give the total price with @@ instead, which stays exact"
    refuse_repeating(
        f"The price in {subject}", getattr(price, "number", None), getattr(price, "currency", None), total_instead
    )


def grammar_spelling(text: str) -> str:
    """`text` as Beancount's grammar reads the numbers in it: `.5` as `0.5`, U+2212 as `-`, and grouping spaces.

    The grammar has no number written without its leading zero (`.5`, `-.5`,
    `+.25`), so `add transaction --posting` and `add balance --amount` refused
    `.5 USD` with a bare `Invalid token: '.5'` while `add price`, bulk rows,
    `add custom` and `init --opening-balance` wrote it as 0.5 (w1/347), as the
    hosted ledger reads it (w21/969). A dot after a letter, digit, `.`, `:`,
    `#`, `^` or `'` belongs to a name, tag, link or number.

    The grammar has no U+2212 MINUS SIGN either, and refused a pasted `−10.00`
    as an `Invalid token` that looked like a plain `-10.00`, while `bea
    import` reads it as `-` (w1/397), as a sign or a subtraction
    (`10.50−0.50`, w1/452). Account names can hold U+2212 (Beancount reads
    non-ASCII characters in their components), so a word holding a `:`
    reaches the grammar unchanged, and so does a U+2212 after a letter, `_`,
    `#`, `^`, `'` or `-`. Quoted strings and `;` comments stay as typed.

    A no-break or thin space or an apostrophe that groups a number's digits
    in threes (`1<U+202F>250.00`, `1'250.00`) is dropped, as `bea import`
    reads it (w1/399, w1/411); see `group_separator_indexes`.
    """

    def respell(found: re.Match[str]) -> str:
        return {".": "0.", TYPOGRAPHIC_MINUS: "-"}.get(found[0], found[0])

    return _RESPELLED_OR_TEXT.sub(respell, ungrouped(text))


def ungrouped(text: str) -> str:
    """`text` without the group separators that group its numbers in threes (w1/399, w1/411)."""
    grouping = group_separator_indexes(text)
    return "".join(character for index, character in enumerate(text) if index not in grouping)


def _spaced_numbers(text: str) -> Iterator[tuple[re.Match[str], bool]]:
    """Each number token with a group separator between its digits, and whether it groups them in threes.

    It does in `1<U+202F>250,50` too: `misgrouped` refuses that number for its
    decimal comma, not for the separator (w1/413). Quoted strings and `;`
    comments are text, and are skipped.
    """
    masked = _QUOTED_OR_COMMENT.sub(lambda found: " " * len(found[0]), text)
    for found in _SPACED_NUMBER.finditer(masked):
        if any(character in GROUP_SEPARATORS for character in found[0]):
            yield found, _groups_in_threes(found[0])


def _groups_in_threes(token: str) -> bool:
    """Whether a number token's group separators group its digits in threes, before a decimal comma too."""
    return any(pattern.fullmatch(token) for pattern in (_GROUPED_IN_THREES, _GROUPED_BEFORE_A_DECIMAL_COMMA))


def _without_group_separators(text: str) -> str:
    return "".join(character for character in text if character not in GROUP_SEPARATORS)


def group_separator_indexes(text: str) -> frozenset[int]:
    """Where a group separator groups a number's digits in threes, as in `1<U+202F>250.00` (w1/399).

    Statements, PDFs, spreadsheets in several European locales and chat
    answers group thousands with U+00A0, U+202F or U+2009, Swiss and
    Liechtenstein banks with an apostrophe (`1'250.00`, or `1’250.00` after
    smart punctuation, w1/411), and `bea import` reads that grouping as comma
    grouping is read. Between digits the character cannot be a field
    separator: `--posting` refused a space there, saying to retype it as a
    space, which made two numbers of one, and split an apostrophe off as a raw
    `Invalid token`.
    """
    return frozenset(
        found.start() + offset
        for found, grouped in _spaced_numbers(text)
        if grouped
        for offset, character in enumerate(found[0])
        if character in GROUP_SEPARATORS
    )


def misgrouped(text: str) -> tuple[int, str] | None:
    """The first group separator between digits that does not group them in threes (`12<U+202F>50`, `12'50`),
    or the decimal comma after one that does (`1<U+202F>250,50`, `1'250,50`) or after a lone zero (`0,250`).

    Returns its index in `text` and the number it sits in, written without
    the separators, for a refusal that names the character (w1/399, w1/411).
    After a decimal comma that number takes a decimal point, the only one
    these flags read: refusing `1'250,50` for its well-placed apostrophe
    suggested `1250,50`, which the comma rule refused next (w1/413). A
    U+2212 sign is written as the `-` it reads as: left out, pasting the
    suggestion booked the amount the other way (w1/414). A number grouped in
    threes beside a currency sign is left to the sign's advice, which names
    the whole amount, the minus before the sign included: `-€1<U+00A0>250,50`
    was told to write 1250.50 (w1/607). So is a `0,250` in text the grammar
    refuses for a sign, a code or a space, with the amount named whole.
    """
    signed = [(found.start, found.start + len(found.typed)) for found in _signed_amounts(text)]
    for found, grouped in _spaced_numbers(text):
        if any(start <= found.start() and found.end() <= end for start, end in signed):
            continue
        token = found[0]
        number = with_ascii_sign(_without_group_separators(token))
        if _GROUPED_BEFORE_A_DECIMAL_COMMA.fullmatch(token):
            return found.start() + token.index(","), number.replace(",", ".")
        if not grouped:
            offset = next(index for index, character in enumerate(token) if character in GROUP_SEPARATORS)
            # `1<U+202F>2,50` is told 12.50: `12,50` was refused next (w1/607).
            return found.start() + offset, decimal_comma_reading(number) or number
    if signed or code_first_amounts(text) or space_joined_numbers(text):
        return None
    before = None
    for found in _LONE_ZERO_OR_TEXT.finditer(text):
        lone = found["number"]
        # An unsigned one that only a space parts from the number before it is
        # that number's last group: alone, `1<U+2007>000,500` was told 000.500.
        if lone and not (lone[0] == "0" and before and text[before.end() : found.start()].isspace()):
            return found.start() + lone.index(","), with_ascii_sign(lone).replace(",", ".")
        before = found if _NUMBER_TOKEN.fullmatch(found[0]) else None
    return None


def space_name(character: str) -> str:
    """`U+202F (Narrow No-Break Space)`: a character many terminals show like a plain space or apostrophe."""
    return f"U+{ord(character):04X} ({unicodedata.name(character, 'a Unicode space').title()})"


def misgrouping_name(character: str) -> str:
    """What `misgrouped` found, as a refusal names it: `U+0027 (Apostrophe) between digits`, or `a decimal comma`."""
    return "a decimal comma" if character == "," else f"{space_name(character)} between digits"


def grouping_rule(character: str, number: str) -> str:
    """Why `misgrouped` refused a character, and the number to write instead."""
    if character == ",":
        return f"{_DECIMAL_COMMA_RULE}; write this number as {number}."
    example = f"1{character}250.00"
    return (
        f"Between digits it is read only as a thousands separator, in groups of three such as {example!r}; "
        f"write this number as {number}."
    )


def with_ascii_sign(text: str) -> str:
    """`text` with a leading U+2212 MINUS SIGN written as the `-` it looks like (w1/397).

    For one number standing alone (an opening balance, a structured
    `units.number`), where only the sign position can hold it.
    """
    return _LEADING_TYPOGRAPHIC_MINUS.sub(r"\1-", text)


def parse_exact(text: str) -> tuple[list[Any], list[Any], dict[str, Any]]:
    """Beancount's `parser.parse_string`, with every typed number kept digit for digit.

    The grammar evaluates a leading minus as arithmetic under the active
    decimal context, so `-12345678901.123456789012345678` came back rounded to
    28 significant digits while its positive twin was read exactly, and the
    rounded figure was what `bea` then wrote (w5/263). A parse that rounded is
    repeated under a context wide enough for any number the text can spell.
    A quotient that does not terminate (`1/3`) fills that precision; it
    keeps Beancount's own 28-digit reading, marked `Repeating` (w1/313). One
    that sheds digits past a later addition or subtraction (`100 + 2.5 / 11
    - 7`) fills no precision, however wide: parsed again wider still, only a
    terminating value reads back the same, so a number that changes is marked
    too.
    """
    from beancount.parser import parser as beancount_parser

    with localcontext() as narrow:
        narrow.clear_flags()
        parsed: tuple[list[Any], list[Any], dict[str, Any]] = beancount_parser.parse_string(text)
        if not narrow.flags[Rounded]:
            return parsed
    with localcontext() as wide:
        # No literal, sum or product in the text has more digits than the text has characters.
        wide.prec = max(wide.prec, len(text)) + 2
        wide.clear_flags()
        exact: tuple[list[Any], list[Any], dict[str, Any]] = beancount_parser.parse_string(text)
        if not wide.flags[Inexact]:
            return exact
        width = wide.prec
    with localcontext() as wider:
        wider.prec = width * 2
        wider.clear_flags()
        confirmed: tuple[list[Any], list[Any], dict[str, Any]] = beancount_parser.parse_string(text)
    return _typed_digits(parsed[0], exact[0], confirmed[0], width), parsed[1], parsed[2]


def _typed_digits(rounded: Any, exact: Any, wider: Any, precision: int) -> Any:
    """`rounded`, with each number the wider parses read exactly taken from `exact`.

    A number that fills even the wide precision does not terminate, and keeps
    its rounded reading marked `Repeating`. So does one the widest parse reads
    back differently: a quotient that does not terminate sheds digits past a
    later addition or subtraction, and no fixed precision fills it.
    """
    if isinstance(exact, Decimal):
        if isinstance(wider, Decimal) and len(exact.as_tuple().digits) < precision and exact == wider:
            return exact
        return Repeating(rounded) if isinstance(rounded, Decimal) else rounded
    if (
        isinstance(exact, list)
        and isinstance(rounded, list)
        and isinstance(wider, list)
        and len(exact) == len(rounded) == len(wider)
    ):
        return [_typed_digits(*trio, precision) for trio in zip(rounded, exact, wider, strict=True)]
    if isinstance(exact, tuple) and hasattr(exact, "_fields") and type(exact) is type(rounded) is type(wider):
        return type(exact)(*(_typed_digits(*trio, precision) for trio in zip(rounded, exact, wider, strict=True)))
    return rounded


def split_total_price(text: str) -> tuple[Decimal, str] | None:
    """The `@@` total from a posting line as `(number, currency)`, or None.

    The caller has already validated the line through Beancount's parser, so
    a total that cannot be read here means the split misread the text — never
    a user error — and the caller falls back to the parsed unit price. Past
    the plain fast path the whole tail is read by that same parser rather
    than split on whitespace: the currency may be glued to the number
    (`@@ 100USD`), and a total written as native arithmetic
    (`@@ (40+60) USD`, `@@ 200/2 USD`) is evaluated by it too — the fallback
    would otherwise record either as a divided, repeating `@` price (w5/802).
    A total whose own arithmetic does not terminate comes back `Repeating`.
    """
    unquoted = _QUOTED_OR_COMMENT.sub("", text)
    if "@@" not in unquoted:
        return None
    tail = unquoted.rsplit("@@", 1)[1].split()
    if len(tail) == 2 and _PLAIN_DECIMAL.fullmatch(tail[0]):
        return Decimal(tail[0]), tail[1]
    if not tail:
        return None
    return _probed_amount(" ".join(tail))


# A cost a lot's opening writes as a total: `{{…}}`, or a compound `{… # …}`.
_TOTAL_COST = re.compile(r"\{\{[^{}]*\}\}|\{[^{}#]*#[^{}]*\}")
# The same with its amount first and written plainly; a date or label may follow.
_PLAIN_TOTAL_COST = re.compile(
    rf"\{{\{{\s*(?P<total>{_PLAIN_DECIMAL.pattern})\s+(?P<currency>[^\s,{{}}#]+)\s*(?:,[^{{}}]*)?\}}\}}"
    rf"|\{{\s*(?P<per>{_PLAIN_DECIMAL.pattern})?\s*#\s*(?P<part>{_PLAIN_DECIMAL.pattern})"
    rf"\s+(?P<unit>[^\s,{{}}#]+)\s*(?:,[^{{}}]*)?\}}"
)


def split_total_cost(text: str) -> tuple[Decimal, Decimal, str] | None:
    """The cost a posting line writes as a total, `(per-unit part, total part, currency)`, or None.

    The twin of `split_total_price` for a lot's opening line. Booking divides
    a `{{T}}` cost, or a compound `{P # T}` one, into `(T + P × units) ÷
    units` and keeps only that per-unit cost, so a total the units do not
    divide leaves a residue in every later sale's basis. `{{T}}` and `{# T}`
    read a per-unit part of `0`. A plain spelling with its amount first
    (`{{1000.00 USD, 2025-01-02}}`, `{300.00 # 10.00 USD}`) is read directly,
    any other (`1000USD`, a date first, grouping, arithmetic) by Beancount's
    own parser, as for `@@`.
    """
    # A label's quotes stay, emptied, so the probe still reads the spec.
    unquoted = _QUOTED_OR_COMMENT.sub(lambda found: '""' if found.group(0).startswith('"') else "", text)
    match = _TOTAL_COST.search(unquoted)
    if match is None:
        return None
    spec = match.group(0)
    plain = _PLAIN_TOTAL_COST.fullmatch(spec)
    if plain is not None:
        if plain["total"] is not None:
            return Decimal(0), Decimal(plain["total"]), plain["currency"]
        return Decimal(plain["per"] or 0), Decimal(plain["part"]), plain["unit"]
    return _probed_cost(spec)


def _probed_cost(spec: str) -> tuple[Decimal, Decimal, str] | None:
    """A total cost spec as `split_total_cost` returns it, read by Beancount's own grammar, or None.

    A total left to interpolation (`{300.00 # USD}`) is no written total. A
    per-unit part left out (`{# 10.00 USD}`) is Beancount's MISSING, which
    booking adds nothing for, so it reads `0`.
    """
    from beancount.core.position import CostSpec

    entries, errors, _ = parse_exact(f'2026-01-02 * "probe"\n  Assets:Probe 1 PROBE {spec}\n  Equity:Probe\n')
    entry: Any = entries[0] if len(entries) == 1 and not errors else None
    cost: Any = entry.postings[0].cost if entry is not None and len(entry.postings) == 2 else None
    if (
        not isinstance(cost, CostSpec)
        or not isinstance(cost.number_total, Decimal)
        or not isinstance(cost.currency, str)
    ):
        return None
    per = cost.number_per if isinstance(cost.number_per, Decimal) else Decimal(0)
    return per, cost.number_total, cost.currency


def _probed_amount(tail: str) -> tuple[Decimal, str] | None:
    """The tail after `@@` as `(number, currency)`, read by Beancount's own grammar, or None.

    The probe reports what the grammar makes of the exact tail text — a glued
    currency (`100USD`), grouping (`1,000USD`), or arithmetic (`(40+60)USD`)
    included — so this accepts exactly what the validated line meant. None
    means the probe did not read back as one plain amount, and the caller
    falls back to the parsed unit price.
    """
    from beancount.core.number import MISSING

    # Exact like every other parse here: the default 28-digit context rounded
    # a wide arithmetic total before it was written (w5/898).
    entries, errors, _ = parse_exact(f'2026-01-02 * "probe"\n  Assets:Probe {tail}\n  Equity:Probe\n')
    entry: Any = entries[0] if len(entries) == 1 and not errors else None
    if entry is None or len(entry.postings) != 2:
        return None
    posting: Any = entry.postings[0]
    units: Any = posting.units
    if posting.cost is not None or posting.price is not None or units is None or units is MISSING:
        return None
    if units.number is MISSING or not isinstance(units.currency, str):
        return None
    return units.number, units.currency


def refuse_zero_divisor(text: str) -> None:
    """Refuse a zero divisor, which crashes Beancount's parser instead of erroring.

    The frontend's `check_decimal_notation` makes the same check for flag
    input; a bulk row's amount fragment reaches the engine without passing
    it. Quoted labels and comments are text. A computed divisor
    (`100/(2-2)`) is evaluated and refused like a literal one (w1/274).
    Slash currencies such as /0-J need a letter in their token; /0-5
    instead divides by zero.
    """
    # The grammar reads a U+2212 as `-` and a number grouped in threes without
    # its separators, so `/−0`, `/(2−2)` and `/(1'000 - 1'000)` must be seen as
    # it reads them: the last crashed the parser past the check (w1/411).
    if _divides_by_zero(ungrouped(_QUOTED_OR_COMMENT.sub(" ", text)).replace(TYPOGRAPHIC_MINUS, "-")):
        raise ValueError(
            f"Division by zero in {text.strip()!r}. Beancount evaluates amount arithmetic while parsing, "
            "and a zero divisor crashes it outright, so bea refuses the expression instead of sending it."
        )


_EXPONENT_TOKEN = re.compile(r"(?<![\w.:#^'\-])[-+]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+(?![\w.])")


def refuse_scientific_notation(text: str) -> None:
    """Refuse an exponent-looking numeric token with the shared message.

    The frontend's `check_decimal_notation` makes the same check for flag
    input; a bulk row's amount fragment reaches the engine without passing
    it, and the grammar only reports the token's tail (`Invalid token:
    'e2'`) (w5/722). Quoted labels and comments are text, and the token rule
    leaves native arithmetic alone, exactly as the frontend's does. A number
    grouped in threes is read as the grammar reads it, so `1'000e5` is one
    token (w1/411).
    """
    match = _EXPONENT_TOKEN.search(ungrouped(_QUOTED_OR_COMMENT.sub("", text)))
    if match is not None:
        require_decimal_notation(match[0])


#: The longest number Beancount's lexer reads. It copies the token (the sign
#: is a token of its own) into a 256-byte buffer and refuses a longer one as
#: `Invalid number format`, so a hint naming a longer string is refused too.
NUMBER_TOKEN_LIMIT = 255

#: Why a finite float has no string to send in its place: `1E400` written out.
TOO_LONG_FOR_BEANCOUNT = (
    f"Written out in decimal, it has more than the {NUMBER_TOKEN_LIMIT} characters a Beancount number can hold"
)


def _written_out(text: str) -> str | None:
    """`text`'s exact decimal spelling, keeping every digit: `1.250e1` is `12.50`."""
    try:
        number = Decimal(text)
    except InvalidOperation:
        return None  # A transport marker can carry any string.
    exponent = number.as_tuple().exponent
    # Bounded before formatting, which would spell all of `1e999999999`.
    if not isinstance(exponent, int) or exponent < -NUMBER_TOKEN_LIMIT:
        return None
    if exponent > NUMBER_TOKEN_LIMIT and not number.is_zero():
        return None
    return format(number, "f")


def exact_decimal_form(value: float | JsonFloat) -> str | None:
    """The decimal string to send instead of a refused float, or None when there is none.

    A literal without an exponent is quoted as typed, so `1.10` is not told
    `'1.1'` (w5/735). An exponent literal is written out exactly (`1.25e1` as
    `12.5`), since the exponent spelling is itself refused on the next run
    (w1/346). A non-finite value has no decimal form, and one longer than a
    Beancount number can hold (`1E400`) has none that can be recorded.
    """
    if isinstance(value, JsonFloat):
        text = value.literal if _PLAIN_DECIMAL.fullmatch(value.literal) else _written_out(value.literal)
    elif math.isfinite(value):
        text = _written_out(repr(value))
    else:
        return None
    if text is None or len(text.lstrip("+-")) > NUMBER_TOKEN_LIMIT:
        return None
    return text


def decimal_string_hint(value: float | JsonFloat, noun: str) -> str:
    """What to send instead of a JSON float: a string this same input accepts.

    `str()` of a float is scientific for large or tiny values (`1e+20`,
    `1e-08`) and `nan`/`inf` for the rest, each refused on the next run; an
    agent following the hint looped between two errors (w5/335). The hint
    names `exact_decimal_form`, so following it never changes the amount,
    its precision or the tolerance, and is never refused for its spelling.
    """
    form = exact_decimal_form(value)
    if form is not None:
        return f"Send the {noun} as a decimal string, such as '{form}'."
    if isinstance(value, float) and not math.isfinite(value):
        return f"{value!r} is not a finite number, so it has no decimal form."
    return f"{TOO_LONG_FOR_BEANCOUNT}, so no decimal string can stand in for it."


def require_decimal_notation(value: Any) -> Any:
    """Reject exponent notation and JSON floats before conversion; internal Decimals remain valid.

    A float is refused even when it prints cleanly: the double is already the
    wrong value (0.1 + 0.2 arrives as 0.30000000000000004), so accepting it
    would record binary error as accounting fact. Integers are exact and stay.
    """
    if isinstance(value, JsonFloat):
        raise ValueError(
            f"JSON number {value.literal} is not supported in Beancount amounts; "
            f"floats cannot represent decimals exactly. {decimal_string_hint(value, 'amount')}"
        )
    if isinstance(value, float):
        raise ValueError(
            f"JSON number {value!r} is not supported in Beancount amounts; "
            f"floats cannot represent decimals exactly. {decimal_string_hint(value, 'amount')}"
        )
    if isinstance(value, str) and re.fullmatch(
        r"[+\u2212-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+", value.strip().replace("_", "")
    ):
        raise ValueError(
            f"Scientific notation {value!r} is not supported in Beancount amounts. "
            "Use decimal notation, such as '1000' instead of '1e3'."
        )
    return value
