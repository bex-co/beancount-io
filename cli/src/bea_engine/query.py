"""BQL, engine-side: upstream's dispatch with bea's path and rendering fixes.

This is where `bea query` runs after ADR014 t005. The frontend has no Beanquery
and no shell subclass; it passes a ledger path and a query string across the
process boundary and renders whatever comes back.

Upstream owns everything that makes a query a query: parsing, the statement
dispatch that makes `PRINT` print directives rather than a `ROW(*)` table,
`.run` and the rest of the dot commands, and the interactive shell. The fixes
below need Beancount objects, which is why they live here and not in `bea`:

- **Exact paths.** Beanquery attaches a ledger through a `beancount:<path>` DSN
  that it hands to `urlparse`, so a `#` or `?` in a filename reads as a
  fragment or query marker and a *different* file gets loaded, silently. We
  load the resolved path ourselves and attach the entries to a pathless DSN.
- **Result precision.** Beanquery formats a column with the ledger's display
  context, which rounds a computed value to the precision of the inputs
  (`convert()` of eight decimal places came back with five) and raises
  `decimal.InvalidOperation` outright on a balance wider than twelve integer
  digits. `_Digits` derives the precision from the values being rendered
  instead. A text table shows each currency in a column at the finer of the
  precision the ledger writes it in and the meaningful digits of that
  column's values: trailing zeros, and the digits of a quotient that ran to
  the decimal context's full precision (a `{{100 USD}}` lot over 3 units, an
  `@@` total), count for nothing (w1/325). Nor does the residue such a
  quotient leaves in a sum that should cancel, past a run of ten zeros or
  nines: `sum(weight)` over that lot and its cash leg reads `0.00 USD`, not
  `-1E-26 USD` (w1/326). A per-unit cost and a `price` column's rate keep
  their own digits without setting the amounts': one `{191.559998 USD}` lot
  printed every USD amount in the table with six decimals (w1/330). A bare
  number column (`number`, `cost_number`, `sum(number)`) holds no currency,
  so each value keeps its digits as written, `3` beside `1000.00`; one whose
  digits are such a quotient, or a `sum()`'s residue, prints at the digits
  of the column's other values, or at the ledger's finest written precision
  when they have none: `-100.00`, not `-99.99999999999999999999999999`
  (w1/334). A currency the ledger never writes, such as a `convert()` target
  it only quotes, takes the reports' two decimals, and a quotient rounded to
  its column's digits keeps at least two significant digits, so a nonzero
  value never prints as zero: `1657.92 EUR` and `0.00026 BTC`, not `1658 EUR`
  and `0 BTC` (w1/385). `-m` cells in CSV and JSON stay lossless.
- **Directive exports.** The shared writer printer preserves negative custom
  values, small decimal metadata, string escapes and whole cost specifications
  so reloading an export does not silently change those values. The entries
  Beancount sums up for an OPEN, CLOSE or CLEAR open the accounts they use
  (w1/718), which `check` asks for, and state no quotient's residue, which
  every report of the new file would print (w1/723).
"""

from __future__ import annotations

import ast
import difflib
import itertools
import json
import numbers
import operator
import os
import re
import shlex
import stat
import sys
import unicodedata
import warnings
from collections.abc import Callable, Collection, Hashable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from decimal import ConversionSyntax, Decimal, DecimalException, InvalidOperation, localcontext
from functools import cache, lru_cache, partial
from pathlib import Path
from typing import Any, NamedTuple, TextIO, get_args, get_origin

from bea_engine import protocol, stopping
from bea_engine.compat import without_line_editor
from bea_engine.paths import expand_path, is_descriptor_path

LEDGER_DSN = "beancount:"
"""A pathless beanquery DSN: the source attaches the entries handed to it instead of loading a file."""

# Table names that are also BQL keywords: unquoted FROM binds wrongly (accounts →
# postings) or is a syntax error (balances). Quote them before execute.
_RESERVED_TABLE_FROM = re.compile(r'(?i)\b(FROM|JOIN)\s+(?<!")(accounts|balances)\b(?!")')


def _code_mask(text: str, *, literals: bool = True, keep_quotes: bool = False) -> str:
    """The query with every string literal and comment blanked to spaces.

    `literals=False` blanks only the comments, for a caller asking whether any
    code is there at all rather than where the keywords are. `keep_quotes`
    blanks only a literal's inside, for a caller that must find the literal
    an operator takes in code and then read it from the text.

    Exactly as long as the input, so a match found in the mask has the offsets
    of the real thing. That is what lets the relation rewrite below see only
    code: searching the raw text rewrote the insides of literals, so a
    narration search for `transfer from accounts` became `transfer from
    "accounts"` and matched nothing, and a double-quoted literal with more
    words after `balances` became a syntax error.

    Blanking a literal whole — quotes included — also means an already-quoted
    relation is invisible here, which is the right answer: it needs no
    rewriting. BQL escapes a quote by doubling it and comments with `/* */`;
    it has no line-comment form, so `--`, `#` and a bare `;` are syntax errors
    rather than text to skip (probed against the parser, not assumed).
    """
    out: list[str] = []
    index = 0
    length = len(text)
    while index < length:
        char = text[index]
        if char in "'\"":
            end = index + 1
            while end < length:
                if text[end] == char:
                    if end + 1 < length and text[end + 1] == char:  # A doubled quote is content.
                        end += 2
                        continue
                    end += 1
                    break
                end += 1
            if not literals:
                out.append(text[index:end])
            elif keep_quotes:
                closed = end - index >= 2 and text[end - 1] == char
                out.append(char + " " * (end - index - 1 - closed) + (char if closed else ""))
            else:
                out.append(" " * (end - index))
            index = end
        elif text.startswith("/*", index):
            end = text.find("*/", index + 2)
            end = length if end == -1 else end + 2
            out.append(" " * (end - index))
            index = end
        else:
            out.append(char)
            index += 1
    return "".join(out)


def _refuse_statement_tail(query_string: str, ledger_errors: list[str] | None = None) -> None:
    """Refuse BQL text carrying more than one statement.

    Beanquery parses the first statement and silently drops whatever follows
    a `;` — even text that is not BQL at all — so `SELECT 1; SELECT 2` stored
    in a `query` directive, or typed at the prompt, answered half and exited 0.
    Separators are found in the code mask, so a `;` inside a literal or a
    comment does not count, and a trailing `;` is not a second statement: the
    same rules as the frontend's one-shot `_split_statements`. Nor is a
    fragment of only whitespace and comments, so `SELECT 1; /* note */` is one.
    """
    masked = _code_mask(query_string)
    uncommented = _code_mask(query_string, literals=False)
    statements = 0
    start = 0
    for index in [*(i for i, char in enumerate(masked) if char == ";"), len(masked)]:
        if uncommented[start:index].strip():
            statements += 1
        start = index + 1
    if statements > 1:
        raise protocol.UsageError(
            f"One BQL statement per query; got {statements}. Beanquery would run only the first.",
            details=["Split the statements into separate queries."],
            ledger_errors=ledger_errors,
        )


def _quote_reserved_tables(query_string: str) -> str:
    """Rewrite `FROM accounts|balances` to the quoted form discovery documents.

    Matched against the code mask and spliced back by offset, so the user's own
    text — literals, comments — is returned byte-for-byte. The name is matched
    in any case but quoted in lower case: a quoted name is looked up as
    written, and `FROM ACCOUNTS` became a table that does not exist (w5/560).
    """
    masked = _code_mask(query_string)
    pieces: list[str] = []
    cursor = 0
    for match in _RESERVED_TABLE_FROM.finditer(masked):
        start, end = match.span(2)
        pieces.append(query_string[cursor:start])
        pieces.append(f'"{query_string[start:end].lower()}"')
        cursor = end
    pieces.append(query_string[cursor:])
    return "".join(pieces)


def load(file: Path) -> dict[str, Any]:
    """Load exactly this ledger file, for attaching to a pathless connection."""
    from bea_engine import managed_load

    entries, errors, options = managed_load.load_file(str(file))
    return {"entries": entries, "errors": errors, "options": options}


def _settle_price_map(connection: Any) -> None:
    """Replace the connection's price map with the shared settlement rule.

    `beanquery` builds it with Beancount's whole-ledger counts, so a later
    quote valued an earlier conversion there even once the reports stopped
    doing it (w5/740). The prices table keeps its raw entries; only the map
    conversions read is replaced.
    """
    from bea_engine.ledger.prices import settled_bql_price_map

    table = connection.tables["prices"]
    table.price_map = settled_bql_price_map(table.entries)


def connect(file: Path) -> Any:
    """A beanquery connection on the exact ledger file, includes and load errors intact."""
    import beanquery

    _patch_beanquery()
    connection = beanquery.connect(LEDGER_DSN, **load(file))
    _settle_price_map(connection)
    return connection


class _Column:
    """The kinds of value one ORDER BY column holds, gathered before any comparison.

    `list.sort` builds every key before it compares any two, so by the time the
    first comparison runs the column is known whole.
    """

    __slots__ = ("kinds",)

    def __init__(self) -> None:
        self.kinds: set[Any] = set()

    def add(self, value: Any) -> None:
        # Ints and Decimals compare natively; anything else is its own kind.
        self.kinds.add(numbers.Number if isinstance(value, numbers.Number) else type(value))

    @property
    def mixed(self) -> bool:
        return len(self.kinds) > 1


class _Orderable:
    """A sort key that compares natively in a uniform column, and by `str()` in a mixed one.

    Metadata mixes types (`ref: "A-12"` beside `ref: 5`), and `ORDER BY` on
    it raised a bare TypeError once same-type rows stopped proving the
    column uniform (w5/760). Comparing each pair by whatever it could manage
    gave `2 < 10 < "11" < 2`, a cycle, so the answer depended on source
    order and a mixed Amount raised AttributeError. One rule per column
    instead: when its values are of different kinds, all are ordered by their
    text, the `ORDER BY str(...)` control's order; a uniform column keeps its
    native order, so numbers stay 2, 10, 11 (w5/965).
    """

    __slots__ = ("column", "value")

    def __init__(self, value: Any, column: _Column) -> None:
        self.value = value
        self.column = column

    def _comparable(self) -> Any:
        return str(self.value) if self.column.mixed else _null_aware(self.value)

    def __eq__(self, other: Any) -> bool:
        if not isinstance(other, _Orderable):
            return NotImplemented
        try:
            return bool(self._comparable() == other._comparable())
        except TypeError:
            return str(self.value) == str(other.value)

    def __lt__(self, other: Any) -> bool:
        if not isinstance(other, _Orderable):
            return NotImplemented
        try:
            return bool(self._comparable() < other._comparable())
        except TypeError:
            return str(self.value) < str(other.value)


def _null_aware(value: Any) -> Any:
    """A plain tuple's fields with each None ordered first, as a NULL cell is.

    A Cost compares field by field, and an inferred lot's has no date: native
    comparison raised on `None < date`, the text fallback took over for just
    those pairs, and the three costs ordered A < B < C < A, so source order
    picked the result (w5/965). A type with its own order, such as Amount,
    keeps it.
    """
    if isinstance(value, tuple) and type(value).__lt__ is tuple.__lt__:
        return tuple((False, 0) if field is None else (True, _null_aware(field)) for field in value)
    return value


def _column_key() -> Callable[[Any], tuple[bool, Any]]:
    """ORDER BY's key for one column's values: NULL first, then the column's own rule.

    It owns one `_Column`, so build one per column and per sort.
    """
    column = _Column()

    def present(value: Any) -> tuple[bool, Any]:
        if value is None:
            return (False, 0)
        column.add(value)
        return (True, _Orderable(value, column))

    return present


def _pivot(self: Any) -> tuple[tuple[Any, ...], list[tuple[Any, ...]]]:
    """Upstream `EvalPivot.__call__`, with both of its sorts on ORDER BY's key (w1/333).

    Upstream sorted the pivot keys and the rows natively, so a transaction
    without a payee (`PIVOT BY month, payee`) or metadata mixing `ref: "A-12"`
    with `ref: 5` raised a bare TypeError. A NULL key's column is headed
    `NULL`, as the hosted engine heads it.
    """
    from beanquery import cursor

    columns, rows = self.query()
    col1, col2 = self.pivots
    othercols = [i for i in range(len(columns)) if i not in self.pivots]
    nother = len(othercols)
    keys = sorted({row[col2] for row in rows}, key=_column_key())
    labels = ["NULL" if key is None else f"{key}" for key in keys]

    head = cursor.Column(f"{columns[col1].name}/{columns[col2].name}", columns[col1].datatype)
    cells = itertools.product(labels, (columns[i] for i in othercols))
    columns = (
        head,
        *(cursor.Column(f"{label}/{col.name}" if nother > 1 else label, col.datatype) for label, col in cells),
    )

    pivoted = []
    first = _column_key()
    # The type breaks a tie between `5` and `"5"` in a mixed column, so each
    # value's rows stay together for groupby.
    rows.sort(key=lambda row: (first(row[col1]), type(row[col1]).__name__))
    for field1, group in itertools.groupby(rows, key=operator.itemgetter(col1)):
        outrow = [field1] + [None] * (len(columns) - 1)
        for row in group:
            index = keys.index(row[col2]) * nother + 1
            outrow[index : index + nother] = [row[i] for i in othercols]
        pivoted.append(tuple(outrow))
    return columns, pivoted


def _extreme(pick: Callable[..., Any], values: list[Any]) -> Any:
    """`min()` or `max()` of one group's values, by ORDER BY's rule (w1/333).

    Upstream compared each value with the best so far, so metadata mixing
    `ref: "A-12"` with `ref: 5` raised a bare TypeError. Whether a group mixes
    kinds is known only once it is whole, so the aggregate keeps its values
    until then: a mixed group picks by text, a uniform one natively, as
    `_Orderable` sorts them.
    """
    if not values:
        return None
    column = _Column()
    for value in {type(value): value for value in values}.values():
        column.add(value)
    if column.mixed:
        return pick(values, key=str)
    try:
        return pick(values)
    except TypeError:
        return pick(values, key=lambda value: _Orderable(value, column))


def _keep_values(self: Any, store: Any) -> None:
    store[self.handle] = []


def _keep_value(self: Any, store: Any, context: Any) -> None:
    value = self.operands[0](context)
    if value is not None:
        store[self.handle].append(value)


def _pick_extreme(pick: Callable[..., Any]) -> Callable[[Any, Any], None]:
    def finalize(self: Any, store: Any) -> None:
        self.value = _extreme(pick, store[self.handle])

    return finalize


def _null_safe_ordering() -> None:
    """Sort a NULL first without comparing it to a value (w5/562).

    Beanquery's ORDER BY swaps a None for a NULL meant to compare smaller than
    anything, but the value's own `__lt__` runs first, and Beancount's
    `Amount` reads `.currency` off its argument: `ORDER BY price` raised a bare
    AttributeError whenever an unpriced posting sorted against a priced one,
    and posting order decided whether it did. Each key is a (present, value)
    pair instead, so a NULL is only ever compared with another NULL.

    PIVOT BY and `min()`/`max()` compare values too, and follow the same rule
    (w1/333).
    """
    from beanquery import query_compile, query_env, query_execute

    if getattr(query_execute.nullitemgetter, "_bea_null_safe", False):
        return

    def nullitemgetter(item: int, *items: int) -> Callable[[Any], Any]:
        if items:
            keys = [(index, _column_key()) for index in (item, *items)]
            return lambda row: tuple(key(row[index]) for index, key in keys)
        key = _column_key()
        return lambda row: key(row[item])

    query_compile.EvalPivot.__call__ = _pivot
    for aggregate, pick in ((query_env.Min, min), (query_env.Max, max)):
        aggregate.initialize = _keep_values
        aggregate.update = _keep_value
        aggregate.finalize = _pick_extreme(pick)
    nullitemgetter._bea_null_safe = True  # type: ignore[attr-defined]
    query_execute.nullitemgetter = nullitemgetter


def _joinstr(self: Any, row: Any) -> str | None:
    """Upstream `joinstr`, with a set's members in sorted order (w1/501).

    Upstream joins a set in its iteration order, which for two tags on one
    hash slot is the order they were written in: `#car #bike` and `#bike #car`
    joined as two strings in one run, so `SELECT DISTINCT joinstr(tags)` listed
    one combination twice and `GROUP BY joinstr(tags)` split its count, with
    the seed deciding which. A set has no written order, so its members join
    sorted, as the bare `tags` cell prints them (w5/105) and upstream's
    `findfirst()` reads them. A list (`other_accounts`) keeps its own order.
    """
    values = self.operands[0](row)
    if values is None:
        return None
    if isinstance(values, (set, frozenset)):
        values = sorted(values)
    return ",".join(values)


def _str(self: Any, row: Any) -> str | None:
    """Upstream `str()`, with one text for equal metadata and equal sets (w1/517, w1/519).

    Upstream is Python's `str()`, whose text of a metadata dictionary carries
    the loader's `filename`, `lineno` and `__tolerances__` keys. That made
    every posting's and directive's text unique, so `GROUP BY str(meta)` — the
    recipe bea's own refusals give for metadata — grouped nothing, and each
    group printed the ledger's absolute path. The text is now the cell's,
    the keys the author wrote as one-line JSON, in sorted order: the same
    keys written in another order are the same group, as DISTINCT counts
    them. Where a row was written stays in the `filename` and `lineno`
    columns, and `meta('KEY')` still reads any key.

    A set (`tags`, `links`) keeps upstream's text with its members sorted, as
    `joinstr` joins them: Python lists a set in hash order, so `GROUP BY
    str(tags)` split one combination in some runs and not in others. Like
    `joinstr`, this holds for `--source` too, which gives the same refusals.
    """
    from beanquery.query_env import str_

    value = self.operands[0](row)
    if value is None:
        return None
    if type(value) is dict:
        return _metadata_key(value)
    if isinstance(value, (set, frozenset)):
        return _sorted_set_text(value)
    text: str = str_(value)
    return text


def _sorted_set_text(values: set[Any] | frozenset[Any]) -> str:
    """Python's text of a set, `frozenset({'bike', 'car'})`, with its members in sorted order."""
    if not values:
        return repr(values)
    members = "{" + ", ".join(map(repr, sorted(values))) + "}"
    return f"frozenset({members})" if isinstance(values, frozenset) else members


#: True while a `--source` query runs: its rows print the loader's keys, so
#: its DISTINCT keeps comparing them.
_NATIVE_QUERY: ContextVar[bool] = ContextVar("bea_native_query", default=False)


class _Unique:
    """Upstream's DISTINCT, comparing metadata by the keys it shows and a set by its members (w1/517, w1/652).

    Upstream compares the raw dictionary, whose loader keys differ on every
    directive and posting: `SELECT DISTINCT entry.meta` printed
    `{"category": "groceries"}` once per transaction. Here a metadata column is
    compared by its user keys in sorted order, so one row stands for each
    distinct set of keys and values. A `--source` query keeps upstream's rows.

    Upstream also unpacks a set or a dictionary into the row's hash. That
    raised a bare TypeError on a NULL, which `tags` holds on every `open` in
    `#entries`, and on the `__tolerances__` dictionary in a transaction's
    metadata. It did not compile with a set as the only column, and followed
    the order a set was written in. Such a cell is compared by `_frozen`
    instead. Every other column compares as upstream's does.
    """

    def __init__(self, columns: Sequence[Any]) -> None:
        from beanquery import hashable
        from beanquery.cursor import Column
        from beanquery.sources.beancount import Metadata

        metadata_key = _frozen if _NATIVE_QUERY.get() else _metadata_key
        self.keys: dict[int, Callable[[Any], Any]] = {}
        for index, column in enumerate(columns):
            if column.datatype in (dict, Metadata):
                self.keys[index] = metadata_key
            elif column.datatype is set or get_origin(column.datatype) is set:
                self.keys[index] = _frozen
        # `frozenset` stands for any type Beanquery hashes as it is.
        self.wrap = hashable.make(
            [Column(column.name, frozenset) if index in self.keys else column for index, column in enumerate(columns)]
        )

    def __call__(self, iterable: Iterable[tuple[Any, ...]]) -> Iterator[tuple[Any, ...]]:
        seen: set[Any] = set()
        for row in iterable:
            cells = list(row)
            for index, key in self.keys.items():
                if cells[index] is not None:
                    cells[index] = key(cells[index])
            hashed = self.wrap(tuple(cells))
            if hashed not in seen:
                seen.add(hashed)
                yield row


def _frozen(value: Any) -> Any:
    """A set, list or dictionary as an equal value that hashes, whatever it nests."""
    if isinstance(value, dict):
        return frozenset((key, _frozen(item)) for key, item in value.items())
    if isinstance(value, (set, frozenset)):
        return frozenset(value)
    if isinstance(value, (list, tuple)):
        return tuple(_frozen(item) for item in value)
    return value


def _metadata_key(meta: Mapping[str, Any]) -> str:
    """A metadata cell's text with its user keys sorted: what `str()` and DISTINCT compare.

    Both read this one function, so `GROUP BY str(entry.meta)` and `SELECT
    DISTINCT entry.meta` agree on what one set of keys is (w1/519). Only the
    top-level keys are sorted; a value such as an amount keeps its cell shape.
    """
    user = _user_metadata(meta)
    return _metadata_cell({key: user[key] for key in sorted(user)})


def _inventory_columns(name: str, rows: Sequence[Sequence[Any]], index: int) -> list[_PresentCell]:
    """Upstream's `-m` split of an inventory column, a NULL cell left blank (w1/627).

    A `PIVOT BY` over `sum(position)` holds NULL wherever a row key never met a
    column key, such as an account with no postings in one of the pivoted years.
    Upstream's numberify skips a NULL amount or position, but read
    `.currencies()` off every inventory: `-m` on such a pivot stopped with a bare
    AttributeError in text, CSV, `--json` and `--source` alike. A NULL cell now
    names no currency and fills each currency's column as an empty inventory
    would, blank.
    """
    from beanquery.numberify import convert_col_Inventory

    present = [row for row in rows if row[index] is not None]
    return [_PresentCell(converter) for converter in convert_col_Inventory(name, present, index)]


class _PresentCell:
    """A numberify converter that leaves a NULL cell blank instead of reading it."""

    def __init__(self, converter: Any) -> None:
        self.converter = converter
        self.name = converter.name
        self.dtype = converter.dtype

    def __call__(self, row: Sequence[Any], dformat: Any) -> Any:
        return None if row[self.converter.index] is None else self.converter(row, dformat)


def _plain_frozensets() -> None:
    """Type a note's and a document's `tags` and `links` as the hashable `frozenset` they hold (w1/649).

    Upstream types a transaction's as `set` but leaves `#notes` and
    `#documents` with the annotation, `frozenset[str]`. `issubclass` raises on
    that, so `GROUP BY tags` was refused as unhashable, and DISTINCT compared
    pickled bytes, which follow the set's own order: `#car #bike` and
    `#bike #car` stayed two rows.
    """
    from beanquery.sources.beancount import _TABLES

    for table in _TABLES:
        for column in table.columns.values():
            if get_origin(column.dtype) is frozenset:
                column.dtype = frozenset


def _patch_beanquery() -> None:
    """bea's corrections to upstream's evaluation, in place before a query compiles."""
    from beancount.core.inventory import Inventory
    from beanquery import query_compile, query_env, query_execute  # noqa: F401 - query_env registers functions
    from beanquery.compiler import Compiler
    from beanquery.numberify import CONVERTING_TYPES
    from beanquery.parser import ast as bql
    from beanquery.parser.parser import BQLParser, tatsumasu

    _null_safe_ordering()
    # Every `-m` path reads this table: bea's own calls and upstream's shell behind `--source`.
    CONVERTING_TYPES[Inventory] = _inventory_columns
    _plain_frozensets()
    # Every function upstream registers for `set` reads those columns too (w1/649, w1/650).
    for intypes, outtype, function in (
        ([frozenset], str, query_env.joinstr),
        ([str, frozenset], str, query_env.findfirst),
        ([frozenset], int, query_env.length),
    ):
        if intypes not in [known.__intypes__ for known in query_compile.FUNCTIONS[function.__name__]]:
            query_env.function(intypes, outtype)(function)
    for joinstr in query_compile.FUNCTIONS["joinstr"]:
        joinstr.__call__ = _joinstr
    for str_function in query_compile.FUNCTIONS["str"]:
        str_function.__call__ = _str
    query_execute.Unique = _Unique
    compile_node = vars(Compiler)["_compile"]
    for quantifier in (bql.Any, bql.All):
        compile_node.register(quantifier, _any_or_all)
    BQLParser._op_ = tatsumasu()(_op_)


#: The comparisons ANY and ALL take, each longer token before the one it starts with.
_QUANTIFIED_OPERATORS = ("<=", "<", ">=", ">", "=", "!=", "~", "!~", "?~")


def _op_(self: Any) -> None:
    """Upstream's `op` rule, trying `<=` before `<` and `>=` before `>` (w1/525).

    Beanquery 0.2.0 tried `<` first, so in `'a' <= ANY(tags)` it matched `<`,
    failed on the `=`, and read the comparison as `<=` against a call to a
    function named `any`: the query was refused `no function matches
    "any(set)"` while `'a' < ANY(tags)` answered. Upstream's 69ca05df6 puts
    each longer token first; this is that rule. TatSu names a rule after its
    function, hence `_op_`.
    """
    with self._choice():
        for token in _QUANTIFIED_OPERATORS:
            with self._option():
                self._token(token)
        self._error("expecting one of: '!=' '!~' '<' '<=' '=' '>' '>=' '?~' '~'")


#: Beanquery's set and list columns that it types without a member type,
#: though each member is text: a tag, a link, an account, a currency.
_TEXT_MEMBERS = frozenset({"tags", "links", "other_accounts", "currencies"})


def _any_or_all(self: Any, node: Any) -> Any:
    """Upstream's ANY and ALL, knowing that a tag, a link and an account are text (w1/524).

    Upstream types `tags`, `links`, `other_accounts` and an Open's `currencies`
    as a bare set or list, so a member's type was `object` and no comparison
    matched it: `'food' = ANY(tags)` was refused `operator "equal(str, object)"
    not supported` while `'food' IN tags` answered. Their members are text, as
    upstream types those of `accounts`. A note's or a document's tags, a
    `frozenset`, are a set too, of text under any alias: no other column has
    that type. An untyped left operand is cast to the members' type, as
    upstream casts one side of a comparison to the other's.
    """
    from beanquery import types
    from beanquery.compiler import CompilationError
    from beanquery.parser import ast as bql
    from beanquery.query_compile import (
        FUNCTIONS,
        OPERATORS,
        EvalAll,
        EvalAny,
        EvalColumn,
        EvalConstantSubquery1D,
        EvalGetter,
        EvalQuery,
    )

    right = self._compile(node.right)
    if isinstance(right, EvalQuery):
        if len(right.columns) != 1:
            raise CompilationError("subquery has too many columns", node.right)
        right = EvalConstantSubquery1D(right)
    # `right_dtype` and `node` are what `_any_operand_refusal` reads back.
    right_dtype = get_origin(right.dtype) or right.dtype
    if right_dtype not in {list, set, frozenset}:
        raise CompilationError(f"not a list or set but {right_dtype}", node.right)
    column = right.getter if isinstance(right, EvalGetter) else right
    name = getattr(column, "name", type(column).__name__)
    text = right_dtype is frozenset or (isinstance(column, EvalColumn) and name in _TEXT_MEMBERS)
    untyped = str if text else object
    (member,) = get_args(right.dtype) or (untyped,)
    left = self._compile(node.left)
    if left.dtype is object and (cast := types.MAP.get(member)) is not None:
        left = types.function_lookup(FUNCTIONS, cast, [left])(self.context, [left])
    op = self._OPERATORS[node.op]
    implementation = next((func for func in OPERATORS[op] if func.__intypes__ == [member, left.dtype]), None)
    if implementation is None:
        # Worded as upstream refuses `number = account`: `equal(decimal, str)`.
        raise CompilationError(
            f'operator "{op.__name__.lower()}({types.name(left.dtype)}, {types.name(member)})" not supported', node
        )
    quantified = EvalAll if type(node) is bql.All else EvalAny
    return quantified(implementation(None, None).operator, left, right)


#: The command a printed `.tables` or `.help` remedy runs: the ledger and mode
#: the query was about. A bare `bea query .tables` failed "No ledger file"
#: when pasted, or lost `--json` (w5/838).
_REMEDY: ContextVar[Callable[[], str]] = ContextVar("bea_query_remedy", default=lambda: "bea query")


def _remedy_for(file: Path, *, json_mode: bool) -> str:
    from bea_engine.ledger.text import bea_command

    prefix = bea_command(file)
    return f"{prefix.replace('bea', 'bea --json', 1) if json_mode else prefix} query"


def rows_answer(
    file: Path,
    query_string: str,
    *,
    allow_errors: bool = False,
    numberify: bool = False,
    display_digits: bool = False,
) -> dict[str, Any]:
    """Columns, rows and load errors for one query, as JSON the frontend renders.

    The rows are JSON-ready: amounts as strings, a lot keeping the acquisition
    date and label that tell it from another lot at the same price. Numbers
    are exact, division residue included, unless `display_digits` asks for
    the digits the text table prints (`_displayed_rows`).
    """
    if display_digits and numberify:
        raise protocol.UsageError("--display-digits cannot be combined with --numberify.")
    # Built only when a hint is printed: a query that succeeds asks nothing of the cwd.
    _REMEDY.set(lambda: _remedy_for(file, json_mode=True))
    conn = connect(file)
    errors = _gate(format_errors(conn.errors, file), allow_errors, file)
    if display_digits:
        description, rows = _executed(conn, query_string, partial(_displayed_rows, conn), errors, file=file)
    else:
        cursor = _executed(conn, query_string, conn.execute, errors, file=file)
        rows = cursor.fetchall() if cursor.description is not None else []
        description = cursor.description
    if numberify and description is not None:
        from beanquery.numberify import numberify_results

        description, rows = numberify_results(description, rows, result_context(rows).build())
    return {
        "columns": columns(description),
        "rows": [[protocol._jsonable(_public_value(value)) for value in row] for row in rows],
        "errors": errors,
    }


def text_answer(
    file: Path,
    query_string: str,
    *,
    output: Path | None = None,
    format: str = "text",
    numberify: bool = False,
    allow_errors: bool = False,
    spreadsheet_safe: bool = False,
) -> dict[str, Any]:
    """Upstream's own rendering of one query, plus the ledger's load errors.

    Dispatched through the shell rather than through a bare `execute`, which is
    what makes `PRINT` print directives and `.run NAME` run a stored query
    instead of both arriving as a `ROW(*)` table. The text comes back in the
    envelope rather than on stdout so that the frontend stays the only place
    that renders: `bea` decides whether a ledger with errors may answer at all,
    and it cannot unprint a table.
    """
    _REMEDY.set(lambda: _remedy_for(file, json_mode=False))
    import io

    output_spelling = output
    if output is not None:
        # Keep the approved target stable if the user's symlink is retargeted
        # while the query runs. The alias check below sees this same path.
        output = output.resolve()
    # The shell renders into a buffer and the destination is opened only once
    # the whole query has succeeded. Opening it before the load would truncate
    # a `-o` naming the ledger under read before the load saw a byte of it;
    # opening it before the *query*, which is what this used to do, truncated
    # whatever the last good export was the moment the query failed — against
    # `USAGE.md`'s "a failed query or write preserves an existing export" — and
    # left a partial file behind if a query failed mid-render.
    buffer = io.StringIO()
    with _shell_warning_hook():
        # `show_errors=False`: the load errors travel in the envelope, and
        # upstream printing them to stderr too would report each one twice.
        shell = build_shell(file, buffer, format=format, numberify=numberify, show_errors=False)
        shell.spreadsheet_safe = spreadsheet_safe
        errors = _gate(format_errors(shell.context.errors, file), allow_errors, file)
        if output is not None:
            # Still before the query: refusing to write over the ledger being read
            # is a refusal, and a refusal has to happen before any work is done.
            _refuse_alias(output, file, shell.context, spelling=output_spelling)
        _replay_init(shell, buffer if output is not None else None)
        _executed(shell.context, query_string, shell.onecmd, errors, file=file)
        if output is not None:
            # Rendered whole, then swapped in atomically. w3-routine/380 moved this past
            # the *query*; the write itself still had to become atomic.
            _export(shell, output, buffer.getvalue())
            # The export is the result; the frontend has nothing left to print.
            return {"text": "", "errors": errors}
        return {"text": buffer.getvalue(), "errors": errors}


@contextmanager
def _shell_warning_hook() -> Iterator[None]:
    """Give `warnings.showwarning` back once a shell is done with it (w5/575).

    Upstream's `BQLShell.__init__` installs its own method as the hook, which
    kept the shell, its context and every entry reachable until interpreter
    shutdown: a text query on a large ledger spent as long tearing down as
    answering, about twice what `--json` took.
    """
    import warnings

    saved = warnings.showwarning
    try:
        yield
    finally:
        warnings.showwarning = saved


def _loaded_files(root: Path, context: Any) -> list[Path]:
    """Every file this query reads, so none of them may be a destination.

    The loader records its whole include closure in `options["include"]`, which
    is the only complete answer: a child holding nothing but `option` lines,
    comments or further includes produces no entries at all, so deriving
    membership from `entries[].meta.filename` silently left it unprotected and
    `.output` truncated it. Entry filenames are still folded in as a
    belt-and-braces fallback for a connection that carries no options.
    """
    files = [root]
    includes = (getattr(context, "options", None) or {}).get("include") or ()
    files.extend(Path(name) for name in includes if name)
    table = context.tables.get("entries")
    entries = getattr(table, "entries", None) or ()
    for entry in entries:
        name = (getattr(entry, "meta", None) or {}).get("filename")
        if name:
            files.append(Path(name))
    return files


def same_file(left: Path, right: Path) -> bool:
    """True when two paths name one file, through symlinks and hard links alike."""
    try:
        first, second = left.stat(), right.stat()
        return (first.st_ino, first.st_dev) == (second.st_ino, second.st_dev)
    except OSError:
        pass
    try:
        return left.resolve() == right.resolve()
    except OSError:
        return False


def _find_alias(destination: Path, root: Path, context: Any) -> Path | None:
    """The ledger file a destination would overwrite, or None when it is safe."""
    for member in _loaded_files(root, context):
        if same_file(destination, member):
            return member
    return None


def _claiming_include(destination: Path, root: Path) -> str | None:
    """The include pattern that would make a destination part of the ledger once written (w5/072)."""
    from bea_engine.ledger.write import LedgerSnapshot, _included_new_file

    try:
        target = expand_path(destination, "--output").resolve()
        patterns = LedgerSnapshot.capture(root).patterns
    except (OSError, protocol.UsageError):
        return None
    return next((pattern for pattern in patterns if _included_new_file(target, pattern, any_spelling=True)), None)


def _refuse_alias(destination: Path, root: Path, context: Any, *, spelling: Path | None = None) -> None:
    """Fail a destination that is one of the files this query reads."""
    member = _find_alias(destination, root, context)
    if member is not None:
        raise protocol.UsageError(
            f"--output {destination} would overwrite the ledger it reads ({member}); choose a different destination."
        )
    from bea_engine.ledger.write import refuse_encrypted_destination

    if (getattr(context, "options", None) or {}).get("include"):
        # CSV sources do not decrypt inputs, whatever their filename suffix.
        members = _loaded_files(root, context)
        refuse_encrypted_destination(destination, members, "--output")
        if spelling is not None:
            refuse_encrypted_destination(spelling, members, "--output")
    pattern = _claiming_include(destination, root)
    if pattern is not None:
        raise protocol.UsageError(
            f"--output {destination} would become part of the ledger it reads: the include pattern {pattern} "
            "matches that path. Choose a destination outside the ledger's includes."
        )


def _shell_destination(arg: str) -> str | None:
    """Read a `.output` argument the way `-o` reads a destination (w1/303).

    No outer shell strips quotes or expands `~` inside the query shell: raw,
    `.output -` wrote a file named `-` and `"my out.csv"` kept its quotes. One
    pair of matching quotes is removed (not `shlex`, so a Windows path keeps its
    backslashes), `-` is the original stream (``""``; `./-` is still a file),
    and a leading `~` expands. None: an unresolvable home, already reported.
    """
    if len(arg) >= 2 and arg[0] == arg[-1] and arg[0] in "\"'":
        arg = arg[1:-1]
    if arg == "-":
        return ""
    if not arg.startswith("~"):
        return arg
    try:
        return str(expand_path(Path(arg), ".output"))
    except protocol.UsageError:
        protocol.note(f"Cannot write to {arg}: could not determine home directory.")
        return None


def _redirect_output(shell: Any, arg: str, stream: TextIO, file: Path | None) -> None:
    """Protect loaded inputs and keep the current stream when redirection fails."""
    target = _shell_destination(arg)
    if target is None:
        return
    if target and file is not None:
        member = _find_alias(Path(target), file, shell.context)
        if member is not None:
            protocol.note(
                f"Refusing to write query output to {target}: it is one of the ledger files under query ({member})."
            )
            return
        from bea_engine.ledger.write import refuse_encrypted_destination

        try:
            if (getattr(shell.context, "options", None) or {}).get("include"):
                refuse_encrypted_destination(Path(target), _loaded_files(file, shell.context), "Query output")
        except protocol.UsageError as exc:
            protocol.note(str(exc))
            return
        pattern = _claiming_include(Path(target), file)
        if pattern is not None:
            protocol.note(
                f"Refusing to write query output to {target}: the include pattern {pattern} would make it "
                "part of the ledger under query."
            )
            return
    try:
        destination = open(target, "w", encoding="utf-8") if target else stream
    except OSError as exc:
        protocol.note(f"Cannot write to {target}: {exc.strerror or exc}.")
        return
    if shell.outfile is not stream:
        shell.outfile.close()
    shell.outfile = destination


def _leave_on_eof(stream: TextIO) -> bool:
    """End the prompt line on the terminal at Ctrl-D, never in an export (w1/265).

    Upstream's `do_EOF` prints `exit` to `outfile`, which is the export file
    whenever `--output` or `.output` is active: the CSV gained a last row
    `exit` and the terminal was left on the prompt line.
    """
    print("exit", file=stream)
    return True


def _unpaged(shell: Any) -> None:
    """Start the shell without upstream's pager, as `bean-query` runs it (w5/585).

    Upstream pages a result only when handed `sys.stdout` itself, which
    `bean-query` never does and bea did: Ctrl-C in `less` interrupted the wait
    without ending it, and the pager and the shell then split every keystroke.
    `.set pager on` still turns it on.
    """
    settings = getattr(shell, "settings", None)
    if settings is not None and hasattr(settings, "pager"):
        settings.pager = False


def _native_shell(source: str, *, interactive: bool, format: str, numberify: bool, show_errors: bool) -> Any:
    """Upstream's `BQLShell` on a native source, with bea's input and exit-status guards.

    Sources and rendering stay upstream's. What changes is what upstream only
    prints: `.run` naming no stored query, and a statement tail Beanquery would
    drop, are usage errors here, so a one-shot exits 2 instead of 0 and an
    interactive session reports them and carries on. `.output` keeps refusing
    the files the source reads.
    """
    from urllib.parse import urlparse

    with without_line_editor():
        from beanquery.shell import BQLShell

    _patch_beanquery()
    dsn = source if re.match("[a-z]{2,}:", source) else "beancount:" + source
    parts = urlparse(dsn)
    file = Path(parts.path) if parts.scheme in {"beancount", "csv"} and parts.path else None
    if parts.scheme in {"beancount", "csv"}:
        # Upstream records a missing root as one more load error and answers
        # from an empty database, which a one-shot exported with exit 0 (w5/249),
        # and opens a `csv:` path, or no path at all, into a traceback (w5/250).
        # The frontend refuses first; this is the path the loader really gets.
        kind = "ledger" if parts.scheme == "beancount" else "CSV"
        if file is None:
            raise protocol.UsageError(
                f"--source '{source}' names no file; pass a ledger path, beancount:<path> or csv:<path>."
            )
        if not file.exists():
            raise protocol.UsageError(f"No {kind} file at '{file}' (from --source).")
        if file.is_dir():
            raise protocol.UsageError(
                f"{kind[0].upper()}{kind[1:]} path '{file}' (from --source) is a directory; expected a {kind} file."
            )
        if is_descriptor_path(parts.path):
            # The frontend refuses first; this is the path the loader really
            # gets, and a descriptor is not one it can open (w5/792).
            label = "Ledger" if parts.scheme == "beancount" else "CSV"
            raise protocol.UsageError(
                f"{label} path '{file}' (from --source) is a file descriptor, not a file. "
                "Save it to a file and pass that file."
            )
        if parts.scheme == "beancount":
            # The loader runs `expandvars` on the root path, so a `$VAR` here
            # silently read another ledger (w5/791). The frontend refuses
            # first; this is the path the loader really gets.
            expanded = os.path.expandvars(str(file))
            if expanded != str(file):
                raise protocol.UsageError(
                    f"Ledger path '{file}' (from --source) contains an environment variable that Beancount "
                    f"would expand, reading '{expanded}' instead. "
                    "Rename the file or directory without '$', or unset that variable."
                )
    if parts.scheme == "beancount":
        from beancount import loader

        from bea_engine.ledger.write import keep_load_cache_private
        from bea_engine.managed_load import (
            _load_encrypted_root_by_name,
            _pad_past_valueless_customs,
            _record_plugin_configs,
        )

        # Native sources bypass managed_load, including its cache setup.
        # Apply the same policy before the shell's first automatic load.
        keep_load_cache_private()
        _record_plugin_configs(loader)
        _pad_past_valueless_customs()
        _load_encrypted_root_by_name()

    class GuardedShell(BQLShell):  # type: ignore[misc]
        source_file = file
        # A Beancount source loads NFC-normalized (`compat`), so its commands are
        # too; a CSV source stays raw text and is matched as written (w5/944).
        reads_ledger = parts.scheme == "beancount"
        debug = False
        replaying_init = False
        ran_query = False

        def error(self, message: str) -> None:
            _shell_error(self, message, super().error)

        def do_output(self, arg: str) -> None:
            """Send output to FILE or restore stdout, preserving source files."""
            _redirect_output(self, arg, sys.stdout, file)

        def do_EOF(self, arg: str) -> bool:
            """Exit the command interpreter."""
            return _leave_on_eof(sys.stdout)

        def do_help(self, arg: str) -> None:
            """List commands, writing to outfile like every other command."""
            _help_to_outfile(self, super().do_help, arg)

        def do_parse(self, arg: str) -> None:
            """Print the parsed sexp to outfile (not process stdout)."""
            _dot_command_bql(
                self, lambda bql: print(self.parse(bql).tosexp(), file=self.outfile), arg, list, native=True
            )

        def do_explain(self, arg: str) -> None:
            """Compile and print a compiled statement for debugging."""
            _dot_command_bql(self, super().do_explain, arg, list, native=True)

        def do_reload(self, arg: Any = None) -> None:
            """Reload the Beancount input file."""
            if parts.scheme == "beancount" and file is not None and os.getenv("BEANCOUNT_LOAD_CACHE_FILENAME"):
                # Native sources bypass managed_load. Guard every reload,
                # including the constructor's, before upstream can discard a
                # supposed cache that is actually a ledger file (w5/670).
                from bea_engine.ledger.write import LedgerSnapshot, refuse_cache_over_ledger

                snapshot = LedgerSnapshot.capture(file)
                refuse_cache_over_ledger(file, snapshot.contents, snapshot.patterns)
            attach = self.context.attach

            def checked_attach(*args: Any, **kwargs: Any) -> Any:
                result = attach(*args, **kwargs)
                # Reject before upstream prints raw LoadError tracebacks or
                # answers from entries whose plugin terminated mid-load.
                from bea_engine.managed_load import is_plugin_exit

                failed = [
                    format_error(error, ledger_file=file) for error in self.context.errors if is_plugin_exit(error)
                ]
                if failed:
                    raise protocol.LedgerError(f"Cannot load --source '{source}': {failed[0]}", details=failed[1:])
                return result

            from bea_engine.managed_load import uncached_if_encrypted

            if parts.scheme == "beancount":
                self.context.attach = checked_attach
            try:
                # Upstream loads the source itself; a Ctrl-C mid-parse waits for
                # it, and its cache never holds what it decrypted (w1/506).
                with (
                    stopping.deferring_interrupt(),
                    uncached_if_encrypted(file) if file is not None and parts.scheme == "beancount" else nullcontext(),
                ):
                    super().do_reload(arg)
            finally:
                self.context.attach = attach

        def do_run(self, arg: str) -> None:
            """Run a named stored query, or list them; missing names are usage errors."""
            _run_stored(self, arg)

        def do_describe(self, arg: str) -> None:
            """Describe table or structured type."""
            _describe_table(self, arg)

        def do_set(self, arg: str) -> None:
            """Set shell settings variables."""
            _split_dot_arguments("set", arg)
            super().do_set(arg)

        _printing = False

        def on_Print(self, statement: Any) -> Any:  # noqa: N802 - beanquery dispatch name
            # Upstream's PRINT runs through `on_Select` with the beancount
            # format; its rows are entries by construction.
            self._printing = True
            try:
                return super().on_Print(statement)
            finally:
                self._printing = False

        def on_Select(self, statement: Any) -> Any:  # noqa: N802 - beanquery dispatch name
            if self.settings.format != "beancount" or self._printing:
                return super().on_Select(statement)
            # Upstream's beancount renderer unpacks every row as a directive, so
            # a column SELECT failed inside it with a traceback; the `--file`
            # shell refuses it as a usage error, and so does this one (w5/293).
            from beanquery.shell import FORMATS

            cursor = self.context.execute(statement)
            description, rows = cursor.description, cursor.fetchall()
            _require_entries(description, rows)
            dcontext = self.context.options.get("dcontext", None)
            with self.output as out:
                return FORMATS["beancount"](description, rows, out, dcontext=dcontext, **self.settings.todict())

        def execute(self, query: Any, **kwargs: Any) -> Any:
            self.ran_query = True
            # Bea-only, so popped before upstream sees it (see PreciseShell).
            kwargs.pop("stored_name", None)
            if self.reads_ledger and isinstance(query, str):
                query = unicodedata.normalize("NFC", query)
            statement = query if isinstance(query, str) else ""
            if statement:
                _refuse_statement_tail(statement)
            context = None if self.interactive else self.context
            return _compiled(partial(super().execute, query, **kwargs), statement, list, context, native=True)

        def onecmd(self, line: str) -> Any:
            return _recovering(self, self._dispatch, line)

        def _dispatch(self, line: str) -> Any:
            # Upstream runs nothing for a line with no leading identifier — a
            # query opening with a comment, or a dash-leading string such as
            # `--output=main.bean` — and the one-shot then exited 0 with no
            # output. Hand it to the parser, which runs it or says why not.
            if self.reads_ledger:
                line = unicodedata.normalize("NFC", line)
            command_name, _, parsed = self.parseline(line)
            if parsed and not command_name:
                return self.execute(parsed)
            return super().onecmd(line)

    # Help topics come from the handler docstrings on this class (see PreciseShell).
    for name, handler in vars(GuardedShell).items():
        if name.startswith("on_") and handler.__doc__ is None:
            handler.__doc__ = getattr(BQLShell, name).__doc__
    # Load before replaying init commands, so .output sees the include closure.
    make = partial(_attach_native, GuardedShell, source, dsn, interactive, format, numberify, show_errors)
    return _with_line_editor(make) if interactive else make()


def _attach_native(
    shell_class: Any, source: str, dsn: str, interactive: bool, format: str, numberify: bool, show_errors: bool
) -> Any:
    """Open a native source, naming a bad source parameter as a usage error (w5/293).

    Upstream builds the source from the URI's query string straight into its
    reader: `csv:t.csv?header=true` passed `header` twice, `?encoding=bogus`
    an unknown codec, `?dialect=nope` an unknown dialect, and each escaped as a
    traceback with exit 1. `-m` on a `csv:` source then failed at the first
    query, because only a Beancount source carries display precision.
    """
    import csv

    try:
        shell = shell_class(dsn, sys.stdout, interactive, False, format, numberify, show_errors)
        _unpaged(shell)
    except (TypeError, LookupError, csv.Error) as exc:
        raise protocol.UsageError(
            f"Cannot open --source '{source}': {exc}.",
            details=["Check the parameters after `?` in the source URI against the source type."],
        ) from None
    if numberify and shell.context.options.get("dcontext") is None:
        raise protocol.UsageError(
            "--numberify (-m) needs a Beancount ledger source: this --source carries no display precision."
        )
    return shell


def _with_line_editor(make: Callable[[], Any]) -> Any:
    """An interactive shell whose history is bea's to load and save (w5/235).

    Upstream's constructor loads `~/.config/beanquery/history` guarded only
    against a missing file and registers an unguarded write at exit. libedit
    refuses a history with no entries, which is exactly what that write left
    when nothing was typed, so one empty session crashed every later one before
    its first prompt. The constructor therefore runs without the line editor,
    which is then set up here as upstream does it, except that a history
    problem costs the history and one line rather than the session.

    The editor is loaded here and nowhere else: upstream's module was imported
    without it (`compat.without_line_editor`). It is handed back to that module
    for `.history` and `.clear`.
    """
    import atexit

    import beanquery.shell as upstream

    try:
        import readline
    except ImportError:
        readline = None  # type: ignore[assignment]  # Python built without one.
    upstream.readline = None
    try:
        shell = make()
    finally:
        upstream.readline = readline
    if readline is None:
        return shell
    if "libedit" in (readline.__doc__ or ""):
        readline.parse_and_bind("bind ^I rl_complete")
    else:
        readline.parse_and_bind("tab: complete")
    readline.set_completer_delims(" \t\n\"\\'`@$><=;|&{(")
    history = Path(upstream.HISTORY_FILENAME).expanduser()
    reason = None
    try:
        history.parent.mkdir(parents=True, exist_ok=True)
        # Python's own open names the real problem; libedit answers EPERM for
        # anything it could not load.
        history.open("rb").close()
    except FileNotFoundError:
        pass
    except OSError as exc:
        reason = exc.strerror or type(exc).__name__
    else:
        try:
            readline.read_history_file(history)
        except OSError:
            reason = "not a history the line editor can read"
    if reason is not None:
        protocol.note(f"Cannot load query history {history}: {reason}; starting with an empty history.")
    readline.set_history_length(2048)
    atexit.register(_save_history, readline, history, reason is None)
    return shell


def _save_history(readline: Any, history: Path, loaded: bool) -> None:
    """Save the session's history at exit, never leaving a file the next load refuses."""
    try:
        if readline.get_current_history_length():
            readline.write_history_file(history)
        elif loaded:
            # Written out, an empty history is the header-only file libedit
            # cannot load. A file that did not load is left for its owner.
            history.unlink(missing_ok=True)
    except OSError:
        if loaded:  # Otherwise the session already said so when it opened.
            protocol.note(f"Cannot save query history to {history}.")


def _replay_init(shell: Any, output: TextIO | None = None) -> None:
    """Replay Beanquery's init file, as `bean-query` does, once the source is loaded.

    Upstream replays it inside the shell's constructor, before the source is
    attached, so a guarded `.output` there could neither see the files it must
    not overwrite nor run at all. An explicit `--output` stream, set here once
    the init file is done, outranks an init-file `.output`.
    """
    from beanquery.shell import INIT_FILENAME

    default = shell.outfile
    init = Path(INIT_FILENAME).expanduser()
    if init.is_file():
        shell.replaying_init = True
        try:
            for line in init.read_text(encoding="utf-8").splitlines():
                shell.onecmd(line)
        finally:
            shell.replaying_init = False
    if output is not None:
        if shell.outfile is not default:
            shell.outfile.close()
        shell.outfile = output


def native_interactive(
    source: str,
    *,
    format: str = "text",
    output: Path | None = None,
    numberify: bool = False,
    show_errors: bool = True,
    debug: bool = False,
) -> None:
    """Native Beanquery sources and rendering, with bea's destination protection."""
    import warnings

    warnings.filterwarnings("always")
    shell = _native_shell(source, interactive=True, format=format, numberify=numberify, show_errors=show_errors)
    shell.debug = debug
    try:
        if output is not None:
            if shell.source_file is not None:
                _refuse_alias(output, shell.source_file, shell.context)
        _replay_init(shell, None if output is None else output.open("w", encoding="utf-8"))
        shell.cmdloop()
    finally:
        if shell.outfile is not sys.stdout:
            shell.outfile.close()


def native_one_shot(
    source: str,
    query_string: str,
    *,
    format: str = "text",
    output: Path | None = None,
    numberify: bool = False,
    show_errors: bool = True,
) -> None:
    """One native query, the way `bean-query SOURCE QUERY` runs it, with a truthful exit status.

    `bean-query` printed `error: query "x" not found` for a missing stored
    query and still exited 0, so automation could not tell an unavailable
    query from an empty answer. Here that failure raises, and the caller exits
    2. An `--output` export is written only after the query succeeds, so a
    refused query leaves an existing export as it was.
    """
    _REMEDY.set(lambda: f"bea query --source {shlex.quote(source)}")
    import io

    shell = _native_shell(source, interactive=False, format=format, numberify=numberify, show_errors=show_errors)
    buffer = io.StringIO()
    output_spelling = output
    if output is not None:
        output = output.resolve()
        if shell.source_file is not None:
            _refuse_alias(output, shell.source_file, shell.context, spelling=output_spelling)
    _replay_init(shell, buffer if output is not None else None)
    from beanquery import Error as BeanqueryError

    try:
        shell.onecmd(query_string)
    except BeanqueryError as exc:
        # `bean-query` let these escape as a Python traceback; name the problem instead.
        raise _usage_error(exc, query_string, shell.context, []) from None
    except (ValueError, OverflowError) as exc:
        evaluation = _evaluation_error(exc, query_string, [])
        if evaluation is None:
            raise
        raise evaluation from None
    if output is not None:
        _export(shell, output, buffer.getvalue())


def _run_stored(shell: Any, arg: str) -> None:
    """`.run`: list stored queries, run one or all; a missing name is a usage error.

    Upstream prints `error: query "x" not found` and returns, which a one-shot
    then reports as success.
    """
    import shlex

    cleaned = arg.rstrip("; \t")
    if not cleaned:
        if shell.queries:
            print("\n".join(name for name in sorted(shell.queries)), file=shell.outfile)
        return
    if cleaned == "*":
        for name, query in sorted(shell.queries.items()):
            if _stored_body_is_empty(query.query_string):
                # One placeholder must not stop every other stored query answering.
                protocol.note(f'Skipped stored query "{name}": its body is empty.')
                continue
            if shell.source_file is not None:
                # The same window check `execute` runs, before the "name:"
                # header: a skipped query leaves no header behind. Anything
                # else — a broken query, a bare CLOSE — still stops the run,
                # like a bad statement anywhere else.
                try:
                    _refuse_empty_window(
                        _quote_reserved_tables(unicodedata.normalize("NFC", query.query_string)),
                        [],
                        file=shell.source_file,
                        stored_on=query.date,
                        stored_name=name,
                    )
                except protocol.EmptyStoredWindow:
                    protocol.note(
                        f'Skipped stored query "{name}": its window covers no days '
                        f"(query directive dated {query.date})."
                    )
                    continue
            print(f"{name}:", file=shell.outfile)
            shell.execute(query.query_string, default_close_date=query.date, stored_name=name)
            print(file=shell.outfile)
            print(file=shell.outfile)
        return
    known = ", ".join(sorted(shell.queries)) or "(none)"
    # A name works exactly as `.run` lists it: `this month's food` is one
    # stored query, not an unterminated shell quote (w5/237).
    # The listed name first, as written: `Cash report;` is a name of its own,
    # and trimming its `;` as a terminator ran `Cash report` instead (w5/1060).
    name = arg.strip(" \t")
    query = shell.queries.get(name)
    if query is None:
        name = cleaned
        query = shell.queries.get(name)
    if query is None:
        try:
            parts = shlex.split(cleaned)
        except ValueError as exc:
            raise protocol.UsageError(
                f'cannot read the "run" query name: {exc}.',
                details=[
                    'Wrap a name containing a quote character in the other kind, e.g. .run "it\'s mine".',
                    f"Stored queries in this ledger: {known}.",
                ],
            ) from None
        if len(parts) != 1:
            raise protocol.UsageError('too many arguments for "run" command')
        name = parts[0]
        query = shell.queries.get(name)
    if query is None:
        raise protocol.UsageError(
            f'query "{name}" not found.',
            details=[f"Stored queries in this ledger: {known}."],
        )
    if _stored_body_is_empty(query.query_string):
        raise protocol.UsageError(
            f'stored query "{name}" has an empty body.',
            details=["Write its BQL between the second pair of quotes of the query directive."],
        )
    shell.execute(query.query_string, default_close_date=query.date, stored_name=name)


def _stored_body_is_empty(body: str) -> bool:
    """Whether a stored `query` directive holds no BQL: blank, or only comments.

    The parser raises a bare `IndexError` on `""` and a caret under nothing on
    whitespace, neither of which says which directive to fix (w5/276).
    """
    return not _code_mask(body, literals=False).strip("; \t\r\n")


def _describe_table(shell: Any, arg: str) -> None:
    """`.describe`: what upstream prints, matched as `FROM` matches it.

    Upstream looks `tables.get(name)` up case-sensitively and skips a miss in
    silence — exit 0, no output — which reads as "no columns" (w5/749). A
    name is matched against tables and structured types case-insensitively,
    and one matching neither is a usage error naming it, like `.run` with a
    missing name. Every name is checked before anything prints.
    """
    from beanquery import types

    names = _split_dot_arguments("describe", arg)
    tables = shell.context.tables
    # The context also keys placeholders no name can spell; only real names
    # fold or list.
    table_names = [key for key in tables if isinstance(key, str) and key]
    type_names = [key for key in types.TYPES if isinstance(key, str) and key]
    lowered_tables = {key.lower(): key for key in table_names}
    lowered_types = {key.lower(): key for key in type_names}
    resolved = []
    for name in names:
        table = name if name in tables else lowered_tables.get(name.lower())
        datatype = name if name in types.TYPES else lowered_types.get(name.lower())
        if table is None and datatype is None:
            raise protocol.UsageError(
                f'cannot describe "{name}": no table or structured type by that name.',
                details=[
                    f"Tables: {', '.join(sorted(table_names))}.",
                    f"Structured types: {', '.join(sorted(type_names))}.",
                ],
            )
        resolved.append((name, table, datatype))
    for name, table, datatype in resolved:
        if table is not None:
            print(f"table {name}:", file=shell.outfile)
            print(_describe_columns(tables[table]), file=shell.outfile)
        if datatype is not None:
            print(f"structured type {name}:", file=shell.outfile)
            print(_describe_columns(types.TYPES[datatype]), file=shell.outfile)


def _describe_columns(obj: Any) -> str:
    """The `name (dtype)` lines upstream's `.describe` prints for one object."""
    from beanquery import types

    return "\n".join(f"  {name} ({types.name(column.dtype)})" for name, column in obj.columns.items())


def _split_dot_arguments(command: str, arg: str) -> list[str]:
    """Split a dot command's arguments, naming an unbalanced quote as a usage error.

    Upstream calls `shlex.split` bare, so `.describe 'x` escaped as a Python
    traceback under `--source` and as `ValueError: No closing quotation` on
    `--file` (w5/293). `.run` already words this (w5/237).
    """
    import shlex

    try:
        return shlex.split(arg)
    except ValueError as exc:
        raise protocol.UsageError(
            f'cannot read the "{command}" arguments: {exc}.',
            details=["Close the quote, or wrap a value containing a quote character in the other kind."],
        ) from None


def _shell_error(shell: Any, message: str, report: Callable[[str], None]) -> None:
    """A shell command's own complaint; in a one-shot it is a usage error (w5/236).

    Upstream prints `error: …` and returns — an unknown command, a bad
    `.set` or `.format` — which is right at the prompt and while the init file
    replays. A one-shot then reported success: exit 0, an empty JSON success
    envelope, and an `--output` export replaced with nothing.
    """
    if shell.interactive or shell.replaying_init:
        report(message)
        return
    raise protocol.UsageError(
        f"Cannot run this shell command: {message}.",
        details=[f"Run {_REMEDY.get()()} .help to list the shell commands."],
    )


def _dot_command_bql(
    shell: Any,
    run: Callable[[str], None],
    statement: str,
    ledger_errors: Callable[[], list[str]],
    *,
    native: bool = False,
) -> None:
    """`.explain` and `.parse`: explain a refusal as `execute` does, against the BQL after the command (w1/653).

    Neither goes through `execute`, so at the prompt their refusals went
    unexplained, and a one-shot counted the caret from the dot command.
    """
    context = None if shell.interactive else shell.context
    _compiled(lambda: run(statement), statement, ledger_errors, context, native=native)


def _help_to_outfile(shell: Any, show: Callable[[str], None], arg: str) -> None:
    """Run upstream's `.help` with its stream pointed at the shell's outfile.

    Upstream `cmd.Cmd.do_help` writes to `self.stdout`, which starts as process
    stdout. That put a second document on the engine's stdout beside the JSON
    envelope, and under `--output` printed the help to the terminal while the
    empty buffer replaced the export (w5/289).
    """
    previous = shell.stdout
    shell.stdout = shell.outfile
    try:
        show(arg)
    finally:
        shell.stdout = previous


def _recovering(shell: Any, dispatch: Callable[[str], Any], line: str) -> Any:
    """Dispatch one shell line; an interactive mistake is reported, not raised.

    A mistake typed at the prompt is ordinary input, not a crash. Upstream's
    `cmdloop` catches everything and renders anything it does not recognize
    with `traceback.format_exc()`, so `.run` naming no stored query printed a
    Python stack — and threw away the `details` line listing the queries that
    do exist, which the one-shot form shows. `--debug` is the documented way
    to ask for a traceback.

    One-shot execution must still propagate: its exit code and its JSON error
    envelope are built from this exception.

    Beanquery's own errors get the one-shot's reason and recipes too
    (w1/653). One with a parse position keeps upstream's `error:` line and
    caret above them; one without — `ORDER BY 3` over two columns — is said
    in the one-shot's sentence (w5/109).
    """
    from beanquery import Error as BeanqueryError

    try:
        return dispatch(line)
    except protocol.EngineError as exc:
        if not shell.interactive:
            raise
        protocol.note(str(exc))
        for detail in exc.details or ():
            protocol.note(detail)
        # The translation raised `from None`; the mistake's own stack is the context.
        _debug_traceback(shell, exc.__context__ or exc)
        return False
    except BeanqueryError as exc:
        if not shell.interactive:
            raise
        refusal = _usage_error(exc, "", shell.context, [], at_prompt=True)
        if getattr(exc, "parseinfo", None):
            from beanquery.shell import render_exception

            caret = render_exception(exc).removeprefix(str(exc))
            shell.error(str(refusal).removeprefix(_CANNOT_RUN).removesuffix(".") + caret)
        else:
            protocol.note(str(refusal))
        for detail in refusal.details or ():
            protocol.note(detail)
        _debug_traceback(shell, exc)
        return False
    except OSError:
        raise
    except Exception as exc:
        # Upstream's loop would print this with its traceback and carry on.
        if not shell.interactive:
            raise
        protocol.note(f"error: {unexpected_failure(exc)}")
        _debug_traceback(shell, exc)
        return False


def unexpected_failure(exc: Exception) -> str:
    """One line for an exception upstream's shell raised and bea has no wording for.

    `query --source` hands the query to upstream, whose display context gives
    an amount twelve integer digits at most: a 10^12 VND balance raised
    `InvalidOperation` there and printed a 200-line traceback, where `--file`
    answers (w5/472).
    """
    if isinstance(exc, DecimalException):
        return decimal_failure(exc, native=True)
    return f"{type(exc).__name__}: {exc}".rstrip(".") + "."


def decimal_failure(exc: ArithmeticError, *, native: bool) -> str:
    """One sentence for a decimal signal a query raised, said by what raised it (w5/628).

    Two things raise one. Upstream's renderer quantizes each amount to its
    display precision, which holds twelve integer digits — the `--source`
    path's limit, which `--file` does not share. Anything else is a NaN or an
    infinity met by an operation that needs a number: ordering, comparing,
    subtracting. w5/472 gave every signal the first explanation, so a NaN
    sorted under `--file` was told to query with `--file`.
    """
    name = type(exc).__name__
    if _display_overflow(exc):
        if native:
            return (
                f"Decimal arithmetic failed while printing this query ({name}). Upstream's rendering holds an "
                "amount to twelve integer digits; query the ledger with --file to print larger ones."
            )
        return f"Decimal arithmetic failed while printing this query ({name}): an amount outgrew its display precision."
    if isinstance(exc, InvalidOperation) and _non_finite_operand(exc):
        return (
            f"Decimal arithmetic failed while running this query ({name}): a NaN or infinite value cannot be "
            "ordered, compared or used in arithmetic. Filter it out with WHERE, for example "
            "WHERE str(<value>) NOT IN ('NaN', 'Infinity', '-Infinity')."
        )
    if isinstance(exc, InvalidOperation) and _conversion_syntax(exc):
        # A typed column's converter met text that is not a decimal number (a
        # blank cell, `12,50`); no rounding repairs the data (w5/1082).
        return (
            f"Decimal conversion failed while running this query ({name}): a value is not valid decimal text, "
            "such as a blank cell or a decimal comma. Correct that value in the source."
        )
    if isinstance(exc, InvalidOperation):
        # No NaN in sight: `round(number, 30)` or `decimal('1e30') % 7` needs
        # more digits than the 28 the arithmetic keeps (w5/846).
        return (
            f"Decimal arithmetic failed while running this query ({name}): a result needs more than the 28 "
            "significant digits the arithmetic keeps. Round to fewer places, or keep the numbers smaller."
        )
    return f"Decimal arithmetic failed while running or printing this query ({name})."


def _conversion_syntax(exc: InvalidOperation) -> bool:
    """Whether the signal is `ConversionSyntax`: text handed to `Decimal` that is no number."""
    return any(ConversionSyntax in arg for arg in exc.args if isinstance(arg, list))


def _non_finite_operand(exc: BaseException) -> bool:
    """Whether a NaN or an infinity is among the values the failing Python frames held.

    The C decimal module raises from inside the operation, so the frames
    above it hold its operands.
    """
    traceback = exc.__traceback__
    while traceback is not None:
        if any(_holds_non_finite(value, 3) for value in traceback.tb_frame.f_locals.values()):
            return True
        traceback = traceback.tb_next
    return False


def _holds_non_finite(value: Any, depth: int) -> bool:
    """A non-finite Decimal in `value`, or in the rows and cells it holds: a sort's operands are cells of rows."""
    if isinstance(value, Decimal):
        return not value.is_finite()
    if depth and isinstance(value, tuple | list):
        return any(_holds_non_finite(item, depth - 1) for item in value)
    return False


def _display_overflow(exc: BaseException) -> bool:
    """Whether a decimal signal is a finite amount too wide for the precision it was quantized to.

    The C decimal module raises from inside `quantize`, so the innermost
    Python frame is the caller's `quantize` — Beancount's display context —
    and its `number` is the amount. An infinity fails there too, but it is
    not an amount too wide to print.
    """
    tb = exc.__traceback__
    if tb is None:
        return False
    while tb.tb_next is not None:
        tb = tb.tb_next
    number = tb.tb_frame.f_locals.get("number")
    return tb.tb_frame.f_code.co_name == "quantize" and isinstance(number, Decimal) and number.is_finite()


def _debug_traceback(shell: Any, exc: BaseException) -> None:
    """Under `bea --debug`, follow a prompt explanation with the stack behind it."""
    import traceback

    if shell.debug:
        protocol.note("".join(traceback.format_exception(exc)).rstrip())


def _export(shell: Any, output: Path, text: str) -> None:
    """Write a one-shot's `--output` export, unless a shell command printed nothing.

    `.history`, `.reload`, `.run` over a ledger with no stored queries, and
    `.errors` over one that has errors (upstream prints those to the terminal)
    leave the buffer empty, and writing it replaced the last good export with a
    zero-byte file under exit 0 (w5/289). A query that renders nothing is still
    an answer and is written.
    """
    if not text and not shell.ran_query:
        protocol.note(f"Nothing was written to {output}: this shell command printed no result to export.")
        return
    _write_export(output, text)


def _write_export(output: Path, text: str) -> None:
    """Replace `output` with `text` atomically, keeping an existing file's mode.

    Opening the destination itself truncated it before the bytes were safely
    down, so a write that failed partway — a full disk, a size limit — left a
    fragment of the new result where the last good export had been.
    `candidate_file` is the engine's own sibling-temp primitive: same
    directory, so the replace is atomic, with fsync and cleanup already
    handled. The frontend has its own `cli.utils.atomic_write` for the JSON
    path.
    """
    from bea_engine.ledger.write import candidate_file, on_read_only_file_system, read_only_refusal, release_candidate

    try:
        status = output.stat()
    except FileNotFoundError:
        mode = None
    else:
        if not stat.S_ISREG(status.st_mode):
            # A device or FIFO (`-o /dev/null`): there is no sibling to stage
            # in, and replacing it would swap the device for a regular file.
            with output.open("w", encoding="utf-8") as stream:
                stream.write(text)
            return
        mode = stat.S_IMODE(status.st_mode)
        if not os.access(output, os.W_OK):
            # The rename would succeed in a writable directory; a read-only
            # export is refused the way the frontend's JSON writer refuses it,
            # a read-only mount included (w1/532).
            if on_read_only_file_system(output):
                raise read_only_refusal(output)
            raise protocol.AuthError(f"Output file {output} is read-only and cannot be replaced. Nothing was written.")
    with candidate_file(output, text, mode=0o666 if mode is None else 0o600) as candidate:
        if mode is not None:
            candidate.chmod(mode)
        release_candidate(candidate)
        os.replace(candidate, output)


def _gate(errors: list[str], allow_errors: bool, file: Path | None = None) -> list[str]:
    """Refuse to answer from a ledger that does not load, unless told otherwise.

    A total computed from a ledger with errors reads as authoritative and is
    not, so the refusal happens here — before the query runs — and the caller
    opts into a partial answer. `bea` decides which it wants from whether
    stdout is a terminal and whether `--allow-errors` was passed.
    """
    if errors and not allow_errors:
        from bea_engine.ledger.write import root_read_hint

        hint = root_read_hint(file) if file is not None else None
        raise protocol.LedgerError(
            f"Ledger has {len(errors)} error(s). Pass --allow-errors to report anyway.",
            details=[*errors, *([hint] if hint else [])],
        )
    return errors


def interactive(
    file: Path,
    *,
    format: str = "text",
    output: Path | None = None,
    numberify: bool = False,
    show_errors: bool = True,
    allow_errors: bool = False,
    spreadsheet_safe: bool = False,
    debug: bool = False,
) -> None:
    """Upstream's interactive shell, on this process's terminal.

    `bea` runs this command with the streams inherited, so stdin really is the
    customer's terminal: readline, the pager and Ctrl-C behave as they do under
    `bean-query` itself.

    A strict read refuses the session before the prompt appears, the same way
    it refuses a one-shot query: every answer this session gives would come
    from the same partially-loaded ledger. `--strict` used to be dropped here,
    so the shell answered leniently — and `--no-errors`, which is only meant to
    quieten the startup banner, then hid the one remaining sign that the ledger
    was invalid.
    """
    import warnings

    warnings.filterwarnings("always")
    with _shell_warning_hook():
        _interactive_session(file, format, numberify, show_errors, spreadsheet_safe, debug, allow_errors, output)


def _interactive_session(
    file: Path,
    format: str,
    numberify: bool,
    show_errors: bool,
    spreadsheet_safe: bool,
    debug: bool,
    allow_errors: bool,
    output: Path | None,
) -> None:
    shell = build_shell(file, sys.stdout, interactive=True, format=format, numberify=numberify, show_errors=show_errors)
    _unpaged(shell)
    shell.spreadsheet_safe = spreadsheet_safe
    shell.debug = debug
    # After build_shell, which is what loads the ledger, and before cmdloop.
    _gate(format_errors(shell.context.errors, file), allow_errors, file)
    # The policy outlives startup: `.reload` swaps in whatever the file holds
    # now, and every later query re-checks it (see PreciseShell.execute).
    shell.allow_errors = allow_errors
    destination = None
    if output is not None:
        _refuse_alias(output, file, shell.context)
        destination = output.open("w")
    try:
        _replay_init(shell, destination)
        shell.cmdloop()
    finally:
        # An in-shell `.output FILE` replaces `destination` and is still open
        # when the session ends; closing it here avoids the ResourceWarning
        # at shutdown (w1/265).
        if shell.outfile is not sys.stdout:
            shell.outfile.close()
        if destination is not None:
            destination.close()


def build_shell(
    file: Path,
    stream: TextIO,
    *,
    interactive: bool = False,
    format: str = "text",
    numberify: bool = False,
    show_errors: bool = True,
) -> Any:
    """Upstream's `BQLShell`, attached to the exact file and rendering at result precision."""
    from beanquery.cursor import Column
    from beanquery.numberify import numberify_results
    from beanquery.sources.beancount import Metadata

    with without_line_editor():
        from beanquery.shell import FORMATS, BQLShell

    _patch_beanquery()

    class PreciseShell(BQLShell):  # type: ignore[misc]  # beanquery does not ship type annotations
        outfile: TextIO
        source_file = file
        # The read policy for queries after a `.reload`. One-shot callers gate
        # the load themselves before executing, so only `interactive()` turns
        # this off, once the startup load has passed its own gate.
        allow_errors: bool = True
        # `--spreadsheet-safe`: neutralise formula-looking text in CSV cells.
        spreadsheet_safe: bool = False
        # Why the last `.reload` could not read the ledger, until one can.
        reload_failure: str | None = None
        # `bea --debug`: a mistake at the prompt also prints its traceback.
        debug: bool = False
        # The init file is being replayed: its mistakes stay upstream's notes.
        replaying_init: bool = False
        # BQL reached `execute`: an empty rendering is then a result, not silence.
        ran_query: bool = False

        def error(self, message: str) -> None:
            _shell_error(self, message, super().error)

        def do_output(self, arg: str) -> None:
            """Send output to FILE or restore the original output stream."""
            # Beanquery 0.2.0 calls open(sys.stdout) on reset and closes the old
            # stream before opening its replacement. Remove this override when
            # upstream supports reset and failed redirection without losing output.
            _redirect_output(self, arg, stream, file)

        def do_EOF(self, arg: str) -> bool:
            """Exit the command interpreter."""
            return _leave_on_eof(stream)

        def do_reload(self, arg: Any = None) -> None:
            """Reload the Beancount input file."""
            # Upstream attaches by DSN and therefore inherits its urlparse()
            # path mangling; attach the freshly loaded entries instead.
            # Load first, swap on success. Clearing the errors before a load
            # that then raised — the file unreadable or gone — left the old
            # entries beside an empty error list: the strict gate passed and
            # the session answered from the earlier load (w5/106).
            try:
                # A Ctrl-C mid-parse is raised here, after the load: the
                # startup load ends the session and this one is not swapped in.
                with stopping.deferring_interrupt():
                    loaded = load(file)
            except Exception as exc:
                if "entries" not in self.context.tables:
                    # The constructor's first load: there is no session to
                    # keep open, and its failure keeps its own exit status.
                    raise
                reason = str(exc)
                if isinstance(exc, OSError) and exc.strerror:
                    # Name an include that failed; the root is already named.
                    inner = "" if str(exc.filename or file) == str(file) else f": {exc.filename}"
                    reason = exc.strerror + inner
                reason = (reason.strip().splitlines() or [type(exc).__name__])[0]
                self.reload_failure = f"Cannot reload {file}: {reason}; queries are refused until a .reload succeeds."
                raise protocol.LedgerError(self.reload_failure) from None
            self.reload_failure = None
            self.context.errors.clear()
            self.context.options.clear()
            self.context.attach(LEDGER_DSN, **loaded)
            _settle_price_map(self.context)
            self._extract_queries(self.context.tables["entries"].entries)
            if self.context.errors and self.show_load_errors:
                _print_load_errors(self.context.errors, sys.stderr)
            if self.context.errors and not self.allow_errors:
                # Said even under `--no-errors`: that flag quietens the banner,
                # it does not waive the strict read the session opened with.
                protocol.note(
                    f"Ledger has {len(self.context.errors)} error(s); queries are refused until "
                    "it loads cleanly. Fix the ledger and .reload, or reopen with --allow-errors."
                )

        def do_errors(self, arg: Any = None) -> None:
            """Print the errors that occurred during Beancount input file parsing."""
            if self.reload_failure:
                print(self.reload_failure, file=self.outfile)
            elif self.context.errors:
                _print_load_errors(self.context.errors, sys.stdout)
            else:
                super().do_errors(arg)

        def do_help(self, arg: str) -> None:
            """List commands, writing to outfile so one-shot JSON stays clean."""
            _help_to_outfile(self, super().do_help, arg)

        def do_parse(self, arg: str) -> None:
            """Print the parsed sexp to outfile (not process stdout)."""
            _dot_command_bql(
                self,
                lambda bql: print(self.parse(bql).tosexp(), file=self.outfile),
                _quote_reserved_tables(arg),
                lambda: format_errors(self.context.errors, file),
            )

        def do_explain(self, arg: str) -> None:
            """Compile and print a compiled statement for debugging."""
            _dot_command_bql(
                self, super().do_explain, _quote_reserved_tables(arg), lambda: format_errors(self.context.errors, file)
            )

        def do_run(self, arg: str) -> None:
            """Run a named stored query, or list them; missing names are usage errors."""
            _run_stored(self, arg)

        def do_describe(self, arg: str) -> None:
            """Describe table or structured type."""
            _describe_table(self, arg)

        def do_set(self, arg: str) -> None:
            """Set shell settings variables."""
            _split_dot_arguments("set", arg)
            super().do_set(arg)

        def execute(self, query: Any, **kwargs: Any) -> Any:
            """Prepare BQL here, where every entry path actually arrives.

            `_executed` wraps the *outer* request, which for `.run accounts` is
            the dot command rather than the stored SQL — so a stored or
            interactively typed query skipped both reserved-table quoting and
            the empty-window refusal. The same text then answered differently
            depending on how it was submitted: `FROM accounts` counted three
            accounts directly and four postings through `.run`, and a zero-day
            window returned `(no rows)` instead of saying it spans no days.

            Upstream funnels every statement through here — dot commands go to
            `do_*` instead — so this is the one place that sees BQL and only
            BQL. Preparation is idempotent (the quoting pattern skips names
            already quoted), which is what lets the outer wrapper stay as it is
            for the JSON path, which never builds a shell.

            It is also where a strict session re-applies its read policy: the
            startup gate saw only the first load, and `.reload` used to swap
            in an invalid ledger that typed and stored queries then answered
            from as if nothing had changed.
            """
            self.ran_query = True
            if self.reload_failure:
                # Lenient sessions too: what is attached is the load before
                # the failed one, not a partial answer to opt into.
                raise protocol.LedgerError(self.reload_failure)
            if not self.allow_errors:
                _gate(format_errors(self.context.errors, file), False, file)
            statement = ""
            if isinstance(query, str):
                _refuse_statement_tail(query)
                query = statement = _quote_reserved_tables(unicodedata.normalize("NFC", query))
                # Bea-only, so popped before upstream sees it: `default_close_date`
                # is upstream's own spelling, `stored_name` is not.
                stored_name = kwargs.pop("stored_name", None)
                _refuse_empty_window(
                    query, [], file=file, stored_on=kwargs.get("default_close_date"), stored_name=stored_name
                )
            return _compiled(
                partial(super().execute, query, **kwargs),
                statement,
                lambda: format_errors(self.context.errors, file),
                None if self.interactive else self.context,
            )

        def onecmd(self, line: str) -> Any:
            return _recovering(self, self._dispatch, line)

        def _dispatch(self, line: str) -> Any:
            # Ledger text loads NFC-normalized, so interactive input is too; a
            # pasted NFD literal would otherwise miss the identical NFC row.
            line = unicodedata.normalize("NFC", line)
            # A query that opens with a comment (`/* … */`, `;`) has no leading
            # identifier, so `cmd.Cmd.parseline` finds no command and upstream
            # returns without running it: empty output, exit 0. Hand any such
            # non-blank line to the parser, which runs it or reports why not.
            command_name, _, parsed = self.parseline(line)
            if parsed and not command_name:
                return self.execute(parsed)
            # Keep familiar shell commands as quiet aliases for beanquery's
            # dot commands. SQL and genuine query warnings are unchanged.
            stripped = line.lstrip()
            command = stripped.split(maxsplit=1)[0].lower() if stripped else ""
            if command in {"clear", "errors", "exit", "help", "history", "parse", "quit", "run", "set"}:
                line = "." + command + stripped[len(command) :]
            return super().onecmd(line)

        _printing = False
        # The entries the precision below was read from, and that precision.
        _written: tuple[Any, dict[str, int]] | None = None

        def _written_precision(self) -> dict[str, int]:
            """The ledger's written precision per currency, read once per load: it parses the source again."""
            from bea_engine.report import written_precision

            table = self.context.tables["entries"]
            if self._written is None or self._written[0] is not table.entries:
                self._written = (table.entries, written_precision(table.entries, table.options))
            return self._written[1]

        def on_Select(self, statement: Any) -> Any:  # noqa: N802 - beanquery dispatch name
            # Compiled here rather than through a cursor, which keeps only the
            # rows: a text table reads which columns sum off the targets.
            query = self.context.compile(statement)
            description, rows = query()
            # A `PRINT` returns entries by construction. With no rows its lone
            # column is typed `object`, which the guard below read as a column
            # `SELECT`: an empty year was refused, with the advice to "use
            # PRINT" (w5/102).
            if self.settings.format == "beancount" and not self._printing:
                _require_entries(description, rows)
            if not rows:
                protocol.note("(no rows)")
            # A text table is read, so each of its columns shows the ledger's
            # own precision and its own values' digits; `-m` CSV cells stay
            # lossless, as JSON's do.
            if self.settings.format == "text":
                written = self._written_precision()
                description = _marked_sums(query, description)
                if self.settings.numberify:
                    description, rows = _numberified_text(description, rows, written)
                dcontext = _text_context(written)
            else:
                dcontext = result_context(rows)
                if self.settings.numberify:
                    description, rows = numberify_results(description, rows, dcontext.build())
            with self.output as out:
                if self.settings.format == "csv":
                    # Upstream CSV reuses text DecimalRenderer padding. Emit
                    # unpadded machine cells so spreadsheets and Decimal() parse.
                    return _render_csv(description, rows, out, spreadsheet_safe=self.spreadsheet_safe)
                if self.settings.format == "beancount":
                    table = self.context.tables["entries"]
                    pads = padding_locations(table.entries)
                    rows = _with_summary_accounts(
                        _with_settled_summary(rows, table, self._written_precision, pads), table
                    )
                    return _render_beancount(rows, out, file, table.options, self._written_precision, pads)
                if self.settings.format == "text":
                    rows = [tuple(_inert_cell(_text_cell(value)) for value in row) for row in rows]
                    # Upstream renders `set` sorted and separated but has no
                    # renderer for `frozenset`, the type of `tags` and
                    # `links` on `#notes` and `#documents`: those cells printed
                    # the Python repr in hash order (w5/179).
                    description = [
                        Column(column.name, set) if column.datatype is frozenset else column for column in description
                    ]
                    # A metadata cell is already its text (`_metadata_cell`);
                    # upstream's renderers for these columns expect the dict.
                    description = [
                        Column(column.name, str) if column.datatype in (dict, Metadata) else column
                        for column in description
                    ]
                if self.settings.format == "text":
                    with _fixed_point_text():
                        return _render_text_display_width(
                            description, rows, out, dcontext=dcontext, **self.settings.todict()
                        )
                renderer = FORMATS[self.settings.format]
                return renderer(description, rows, out, dcontext=dcontext, **self.settings.todict())

        def on_Print(self, statement: Any) -> Any:  # noqa: N802 - beanquery dispatch name
            # Upstream PRINT forces the beancount renderer, silently ignoring
            # `--format csv`. Refuse that combination so agents do not get
            # directive text labeled as CSV.
            if self.settings.format == "csv":
                raise protocol.UsageError(
                    "PRINT renders Beancount directives; --format csv cannot represent them. "
                    "Use --format text or --format beancount, or SELECT for a CSV table."
                )
            self._printing = True
            try:
                return super().on_Print(statement)
            finally:
                self._printing = False

    # Upstream builds each statement's help topic from the docstring of the
    # handler defined on this class; an override without one crashes `help
    # select` and `help print` formatting a missing docstring.
    for name, handler in vars(PreciseShell).items():
        if name.startswith("on_") and handler.__doc__ is None:
            handler.__doc__ = getattr(BQLShell, name).__doc__
    # `runinit=False`: upstream would replay the init file inside the
    # constructor, before `self.context` exists, so a guarded `.output` there
    # failed every query. Callers replay it once the ledger is loaded.
    make = partial(PreciseShell, LEDGER_DSN, stream, interactive, False, format, numberify, show_errors)
    shell = _with_line_editor(make) if interactive else make()
    # Both one-shot and interactive tables keep full headers by default.
    # Upstream narrow=True treats the boolean as width 1 and cuts count(*)
    # to c/co. Interactive users can still explicitly `.set narrow true`.
    shell.settings.narrow = False
    return shell


def _print_load_errors(errors: Any, out: TextIO) -> None:
    """Upstream's load-error block, with control characters as visible `\\xNN`.

    `printer.print_errors` renders each offending entry verbatim, and the shell
    owns the terminal, so the frontend's inert-text filter never sees it: a
    payee carrying `\\x1b[2J` erased the "does not balance" line printed just
    above it — the only sign in a lenient session that answers are partial.
    Line feeds keep the block's shape; a carriage return would redraw over the
    line it sits on, so it is escaped with the rest.
    """
    from beancount.parser import printer

    from bea_engine.ledger.text import CONTROL_CHARACTERS, visible_escape

    for error in errors:
        block = printer.format_error(error) + "\n"  # type: ignore[no-untyped-call]
        out.write(CONTROL_CHARACTERS.sub(visible_escape, block.replace("\r", "\\x0d")))


_BARE_CARRIAGE_RETURN = re.compile(r"\r(?!\n)")


def _inert_cell(value: Any) -> Any:
    """A text-table cell whose control characters print as visible `\\xNN`.

    Ledger strings are untrusted: a narration carrying `\\x1b[2J` cleared the
    reader's terminal, because the table goes straight to a TTY (Click only
    strips such sequences on a pipe). Line breaks stay, so a multi-line value
    keeps its shape; JSON, CSV and `beancount` output keep the exact value.

    A carriage return is a line break only as part of CRLF. On its own it is
    cursor movement: the rest of the cell was drawn over the row's first
    columns, so a narration could replace the date and payee beside it (w5/108).
    """
    from bea_engine.ledger.text import CONTROL_CHARACTERS, visible_escape

    if isinstance(value, str):
        value = _BARE_CARRIAGE_RETURN.sub(r"\\x0d", value)
        return CONTROL_CHARACTERS.sub(visible_escape, value)
    if isinstance(value, frozenset | set):
        return type(value)(_inert_cell(item) for item in value)
    if isinstance(value, tuple) and not hasattr(value, "_fields"):
        return tuple(_inert_cell(item) for item in value)
    return value


def _require_entries(description: Any, rows: Any) -> None:
    """Refuse a column result under the beancount format before rendering it.

    Upstream's renderer unpacks every row as a single directive, so a column
    `SELECT` fails inside it with 'too many values to unpack' or a missing
    `meta` attribute. `PRINT` answers one directive per row; the ledger is fine
    either way, so this is a usage failure rather than a validation one.

    An empty result keys on the cursor, not the rows: `SELECT entry` types its
    lone column as the directive, while a column `SELECT` types it scalar, so
    emptiness can no longer hide an incompatible format behind "(no rows)".
    """
    from beancount.core.data import ALL_DIRECTIVES

    columns = tuple(description or ())
    entries_column = len(columns) == 1 and (
        columns[0].datatype in ALL_DIRECTIVES
        or (rows and all(len(row) == 1 and isinstance(row[0], ALL_DIRECTIVES) for row in rows))
    )
    if entries_column:
        return
    raise protocol.UsageError(
        "--format beancount prints directives, so the query must return entries; "
        "use PRINT, or --format text or csv for a column result."
    )


def _source_location(entry: Any) -> tuple[Any, Any]:
    meta = getattr(entry, "meta", None) or {}
    return (meta.get("filename"), meta.get("lineno"))


def padding_locations(entries: Iterable[Any]) -> frozenset[tuple[Any, Any]]:
    """Each `pad`'s own `(filename, lineno)`: where Beancount books the padding it synthesizes (`is_padding`)."""
    from beancount.core.data import Pad

    return frozenset(_source_location(entry) for entry in entries if isinstance(entry, Pad))


def is_padding(entry: Any, pads: frozenset[tuple[Any, Any]]) -> bool:
    """Whether `entry` is the padding transaction Beancount synthesized for a pad at one of `pads`.

    Beancount books it with the `P` flag at its pad's own location. The flag
    alone does not make one: any transaction a ledger line writes may carry
    it (w1/283). Read as padding, such an entry's written amounts were
    rounded in every report, and a write that broke an assertion with it was
    told "the proposed pad of …" or the advice for writing that assertion
    (w1/618).
    """
    from beancount.core.data import Transaction
    from beancount.core.flags import FLAG_PADDING

    return isinstance(entry, Transaction) and entry.flag == FLAG_PADDING and _source_location(entry) in pads


# The options a ledger's validity rests on: the root names its accounts are
# checked against, and how its amounts book and balance (w5/474).
_ROOT_OPTIONS = (
    "name_assets",
    "name_liabilities",
    "name_equity",
    "name_income",
    "name_expenses",
)
_EXPORTED_OPTIONS = (
    *_ROOT_OPTIONS,
    "account_rounding",
    "booking_method",
    "plugin_processing_mode",
    "tolerance_multiplier",
    "infer_tolerance_from_cost",
    "use_precise_interpolation",
)


def _quoted_option(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _option_lines(options: Mapping[str, Any]) -> list[str]:
    """`option` lines for each validity option the ledger changes from Beancount's default.

    An export of `Activos:Banco` without `option "name_assets" "Activos"`
    re-checked as an invalid account name, and a transaction balanced only by
    `inferred_tolerance_default` as unbalanced.
    """
    from enum import Enum

    from beancount.parser.options import OPTIONS_DEFAULTS

    lines = []
    for name in _EXPORTED_OPTIONS:
        value = options.get(name, OPTIONS_DEFAULTS[name])
        if value is None or value == OPTIONS_DEFAULTS[name]:
            continue
        if isinstance(value, Enum):
            text = str(value.value)
        elif isinstance(value, bool):
            text = "TRUE" if value else "FALSE"
        elif isinstance(value, Decimal):
            text = format(value, "f")
        else:
            text = str(value)
        lines.append(f"option {_quoted_option(name)} {_quoted_option(text)}\n")
    for currency, tolerance in (options.get("inferred_tolerance_default") or {}).items():
        lines.append(f'option "inferred_tolerance_default" {_quoted_option(f"{currency}:{tolerance:f}")}\n')
    return lines


def _export_root_changes(rows: Any, options: Mapping[str, Any]) -> tuple[list[str], str]:
    """Plan per-directive parser roots without changing the final account types.

    Includes start on Beancount's defaults, even when the root file renames
    them. A flat export must switch those names back while reading their
    directives, then restore the root's options for booking and reporting.
    Refuse incompatible roots before emitting any part of the result.
    """
    from beancount.core import account, getters
    from beancount.core.data import Custom
    from beancount.parser.options import OPTIONS_DEFAULTS

    original = {name: options.get(name, OPTIONS_DEFAULTS[name]) for name in _ROOT_OPTIONS}
    default_names = {OPTIONS_DEFAULTS[name]: name for name in _ROOT_OPTIONS}

    def changed(before: Mapping[str, Any], after: Mapping[str, Any]) -> str:
        return "".join(
            f"option {_quoted_option(name)} {_quoted_option(after[name])}\n"
            for name in _ROOT_OPTIONS
            if before[name] != after[name]
        )

    current = original
    switches = []
    for (entry,) in rows:
        accounts = getters.get_entry_accounts(entry)
        if isinstance(entry, Custom):
            accounts.update(value.value for value in entry.values if value.dtype == account.TYPE)
        roots = {name.partition(":")[0] for name in accounts}
        needed = original.copy()
        for root in roots - set(original.values()):
            if root in default_names:
                needed[default_names[root]] = root
        if roots - set(needed.values()):
            raise protocol.LedgerError(
                "Cannot export these accounts as one Beancount file using this ledger's root names: "
                + ", ".join(sorted(accounts))
                + ". Keep the original split ledger, or use JSON/text output."
            )
        switches.append(changed(current, needed))
        current = needed
    return switches, changed(current, original)


# Where Beancount's `ops.summarize` says the entries of an OPEN, CLOSE or CLEAR come from.
_SUMMARY_SOURCES = frozenset({"<summarize>", "<transfer_balances>", "<conversions>"})


def _is_summary(entry: Any) -> bool:
    """Whether Beancount made this entry to answer an OPEN, CLOSE or CLEAR."""
    from beancount.core.data import Transaction

    return isinstance(entry, Transaction) and _source_location(entry)[0] in _SUMMARY_SOURCES


def _summary_accounts(options: Any) -> set[str]:
    """Previous earnings, balances and conversions, then current earnings and conversions."""
    from beancount.parser.options import get_current_accounts, get_previous_accounts

    return {*get_previous_accounts(options), *get_current_accounts(options)}  # type: ignore[no-untyped-call]


def _with_settled_summary(
    rows: Any, ledger: Any, reported: Callable[[], Mapping[str, int]], pads: frozenset[tuple[Any, Any]]
) -> Any:
    """The rows, with no quotient's residue in the amounts of a summarizing entry (w1/723).

    `90.00 EUR @@ 100.00 USD` books the leg left blank beside it at
    `-99.99999999999999999999999999 USD`, and the opening entry of a new year's
    file summed it into `2900.000000000000000000000000 USD`: an amount that
    file states, so every report of it printed USD to 24 decimals. Such a sum
    prints at the digits before the residue, and at least at those the reports
    print the currency at, `reported`: `2900.00 USD`. A balance that is all
    residue is none, and gets no entry, as Beancount makes none for zero.

    The residue is what lies past the digits of every amount summed
    (`_stated_places`). A sum with no digits past them prints as Beancount
    has it, `2900.1000` and a coin's eighteen decimals included, and so does
    one whose quotients do not come out even, `66.66666666666666666666666666`.

    An amount and the leg that balances it settle alike. A lot keeps its cost
    to the digit, so the leg beside `3 HOOL {33.33333333333333333333333333
    USD}` is `-100.00 USD`, within the entry's tolerance (`_with_balance_left_open`).

    An assertion in whole units has no tolerance, and a later quotient can
    make up for the residue of an opening balance to the digit. That balance
    keeps it.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Balance, Transaction
    from beancount.core.number import MISSING
    from beancount.ops.balance import check, get_balance_tolerance

    from bea_engine.report import reported_number

    entries = [entry for (entry,) in rows]
    summary = [entry for entry in entries if _is_summary(entry)]
    if all(-leg.units.number.as_tuple().exponent <= _RESIDUE_RUN for entry in summary for leg in entry.postings):
        return rows
    # First: after a reload it drops the source lines read for the load before.
    shown = reported()
    stated = _stated_places(ledger.entries, max(entry.date for entry in summary), pads)
    # They sum other accounts' amounts, so any amount of the ledger may be in theirs.
    named = _summary_accounts(ledger.options)

    def settled(units: Any, account: str | None) -> Any:
        significant, finest = stated.get((None if account in named else account, units.currency), (0, 0))
        places = -units.number.as_tuple().exponent
        before = places if places <= finest else _before_residue(units.number, places, significant)
        # Rounding leaves its last few digits past such a run. More of them are a tiny quotient's own.
        past = (units.number - _quantized(units.number, before)).normalize()
        if before == places or len(past.as_tuple().digits) > _RESIDUE_DIGITS:
            return units
        # The reports of whole amounts may print a quotient's digits, which no amount states.
        finest = stated.get((None, units.currency), (0, 0))[1]
        digits = min(shown.get(units.currency, finest), finest)
        return Amount(reported_number(_quantized(units.number, max(before, digits)), digits), units.currency)

    def settle(entries: Iterable[Any], exact: Collection[tuple[str, str]]) -> list[Any]:
        kept = []
        for entry in entries:
            if not _is_summary(entry):
                kept.append(entry)
                continue
            postings: list[Any] = []
            # A conversion stands alone, at a zero price; any other amount is followed by the leg that balances it.
            alone = _source_location(entry)[0] == "<conversions>"
            for held, other in zip(
                entry.postings if alone else entry.postings[::2],
                itertools.repeat(None) if alone else entry.postings[1::2],
                strict=False,
            ):
                if held.cost is not None:
                    postings += [held, other._replace(units=settled(other.units, None))]
                    continue
                units = held.units
                if not any(_under(held.account, account) and units.currency == currency for account, currency in exact):
                    units = settled(units, held.account)
                if units.number:
                    postings.append(held._replace(units=units))
                    if other is not None:
                        postings.append(other._replace(units=-units))
            if postings:
                kept.append(entry._replace(postings=postings))
        return kept

    def unmet(entries: list[Any]) -> set[tuple[Any, str, str]]:
        checked, _ = check(entries, ledger.options)  # type: ignore[no-untyped-call]
        return {
            (entry.date, entry.account, entry.amount.currency)
            for entry in checked
            if isinstance(entry, Balance) and entry.diff_amount
        }

    sources: dict[str, tuple[tuple[str, ...], list[int]]] = {}

    def as_reloaded(entry: Any) -> Any:
        """The transaction as its printed text books: a leg printed open, at what booking infers again."""
        if not isinstance(entry, Transaction):
            return entry
        printed = _with_settled_units(entry, sources, reported, ledger.options, pads)
        return entry._replace(
            postings=[
                booked if leg.units.number is MISSING else leg
                for booked, leg in zip(entry.postings, printed.postings, strict=True)
            ]
        )

    exact: set[tuple[str, str]] = set()
    if any(isinstance(entry, Balance) and not get_balance_tolerance(entry, ledger.options) for entry in entries):  # type: ignore[no-untyped-call]
        reloaded = [as_reloaded(entry) for entry in entries]
        exact = {(account, currency) for _, account, currency in unmet(settle(reloaded, ())) - unmet(reloaded)}
    return [
        (_with_balance_left_open(entry, ledger.options) if _is_summary(entry) else entry,)
        for entry in settle(entries, exact)
    ]


def _under(account: str, parent: str) -> bool:
    return account == parent or account.startswith(parent + ":")


def _with_balance_left_open(entry: Any, options: Mapping[str, Any]) -> Any:
    """The summarizing entry, one leg printed open for booking to infer where its rounded legs do not balance.

    `-10000 JPY` beside `3 FUND {3333.333333333333333333333333 JPY}` leaves
    `1E-24 JPY`, for which whole yen have no tolerance (`settled_unbalances`).
    The open leg comes last, so that the sum it is inferred from is the one
    `check` makes: sums round to 28 digits, in the order of the legs.

    Beside a quotient that does not come out even, a lot sold in part, the
    entry has the tolerance of that number's last digit. Beancount rounds an
    open leg to it and fails when that takes more than 28 digits, so there the
    rounded legs go back to the digits they had.
    """
    from beancount.core.amount import Amount
    from beancount.core.convert import get_cost
    from beancount.core.interpolate import compute_residual, infer_tolerances
    from beancount.core.number import MISSING

    pairs: list[tuple[Any, Any]] = list(zip(entry.postings[::2], entry.postings[1::2], strict=False))
    rounded: dict[str, list[int]] = {}
    for index, (held, other) in enumerate(pairs):
        if held.cost is not None and other.units != -get_cost(held):  # type: ignore[no-untyped-call]
            rounded.setdefault(other.units.currency, []).append(index)
    if not rounded:
        return entry
    residual = compute_residual(entry.postings)  # type: ignore[no-untyped-call]
    tolerances = infer_tolerances(entry.postings, options)  # type: ignore[no-untyped-call]
    for currency, indexes in rounded.items():
        tolerance = tolerances.get(currency)
        if abs(residual.get_currency_units(currency).number) <= (tolerance or 0):
            continue
        for index in indexes if tolerance else indexes[-1:]:
            held, other = pairs[index]
            units = -get_cost(held) if tolerance else Amount(MISSING, currency)  # type: ignore[arg-type, no-untyped-call]
            pairs[index] = held, other._replace(units=units)
    pairs.sort(key=lambda pair: pair[1].units.number is MISSING)
    return entry._replace(postings=list(itertools.chain.from_iterable(pairs)))


def _stated_places(
    ledger_entries: Iterable[Any], last: Any, pads: frozenset[tuple[Any, Any]]
) -> dict[tuple[str | None, str], tuple[int, int]]:
    """The most fractional digits the ledger states, up to the date `last`, per account and currency.

    Without trailing zeros, and with them. Under the account None, those of the
    whole ledger: its assertions, and its lots at their cost, included.

    A leg that booking left a quotient counts as `PRINT` writes it
    (`settled_number`), `-99.99999999999999999999999999 USD` as `-100.00 USD`.
    One that does not come out even counts for nothing, so that what such legs
    add up to can be told: `6.666…` and `13.333…` make
    `20.00000000000000000000000001`.
    """
    from beancount.core.convert import get_cost, get_weight
    from beancount.core.data import Balance, Transaction

    from bea_engine.report import _computed_units, _cost_digits, _without_trailing_zeros, settled_number

    stated: dict[tuple[str | None, str], tuple[int, int]] = {}

    def state(number: Decimal, currency: str, *accounts: str | None) -> None:
        for account in accounts:
            significant, finest = stated.get((account, currency), (0, 0))
            stated[account, currency] = (
                max(significant, -int(_without_trailing_zeros(number).as_tuple().exponent)),
                max(finest, -int(number.as_tuple().exponent)),
            )

    def divided(entry: Any, posting: Any) -> bool:
        """Whether a quotient's digits can be in the leg, rather than those a ledger line writes."""
        if posting.cost is None:
            return _computed_units(entry, posting, pads)
        return bool(_cost_digits(posting.cost.number) < -posting.cost.number.as_tuple().exponent)

    quotients: list[tuple[Any, Any, Any]] = []
    for entry in ledger_entries:
        if isinstance(entry, Balance):
            state(*entry.amount, None)  # type: ignore[arg-type]
        elif isinstance(entry, Transaction) and entry.date <= last:
            for posting in entry.postings:
                cost: Any = get_cost(posting)  # type: ignore[no-untyped-call]
                if -cost.number.as_tuple().exponent > _RESIDUE_RUN and divided(entry, posting):
                    quotients.append((entry, posting, cost))
                else:
                    state(*cost, None, *([posting.account] if posting.cost is None else []))

    sources: dict[str, tuple[tuple[str, ...], list[int]]] = {}

    def without_residue(entry: Any, posting: Any, number: Decimal, significant: int) -> Decimal | None:
        """The number as the ledger states it; None for a quotient that does not come out even."""
        places = -int(number.as_tuple().exponent)
        if posting.cost is None and not is_padding(entry, pads):
            # What one quotient leaves of another can be shorter than either (w1/630).
            weights = [get_weight(leg) for leg in entry.postings]  # type: ignore[no-untyped-call]
            largest = [weight.number.adjusted() for weight in weights if weight.currency == posting.units.currency]
            if _cost_digits(number, max(largest, default=None)):
                return number
            printed = settled_number(entry, posting, pads, sources)
            if printed is not None:
                return printed
            if not _cost_digits(number) and _before_residue(number, places) < places:
                # Its transaction states the digits past that run, as `@@ 1000000000.000000000000000001` does.
                return number
        before = _before_residue(number, places, significant)
        return None if before == places else _quantized(number, before)

    # Padding last: it makes up for a balance, whose digits the other legs state.
    for padded in (False, True):
        whole = {currency: digits for (account, currency), digits in stated.items() if account is None}
        for entry, posting, cost in quotients:
            if is_padding(entry, pads) is not padded:
                continue
            number, currency = cost
            significant, finest = whole.get(currency, (0, 0))
            # No deeper than amounts the ledger writes, its digits may be real: a coin's last decimal, moved.
            if -number.as_tuple().exponent > finest:
                number = without_residue(entry, posting, number, significant)
            if number is not None:
                state(number, currency, None, *([posting.account] if posting.cost is None else []))
    return stated


def _with_summary_accounts(rows: Any, ledger: Any) -> Any:
    """The rows, with the accounts they use open once they hold a summarizing entry (w1/718).

    `PRINT FROM OPEN ON 2026-01-01` replaces the years before with opening
    entries against `Equity:Opening-Balances` and `Equity:Earnings:Previous`,
    accounts Beancount names and never opens, so the new year's file failed
    `check`. Each gets an `open` with no currency list, dated the first of the
    summarizing entries that post to it. An account the ledger opens gets that
    `open` back where the window or its filter dropped it: one closed before
    the date with a balance left, or named by a later document.

    No account is opened or closed twice. The ledger's own `open` of an account
    Beancount names moves back to the first of those entries and lists their
    currencies too, and its `close` of any account waits for the last of them:
    an income account closed in March is cleared in December.

    Each stands where Beancount sorts it, so a second export leaves it there.
    `ledger` is the whole ledger's entries table. An account that ledger uses
    and never opens stays an error.
    """
    from beancount.core.data import SORT_ORDER, Close, Open, new_metadata
    from beancount.core.getters import get_account_open_close, get_entry_accounts

    summary = [entry for (entry,) in rows if _is_summary(entry)]
    if not summary:
        return rows
    dates: dict[str, list[Any]] = {}
    currencies: dict[str, set[str]] = {}
    for entry in summary:
        for posting in entry.postings:
            dates.setdefault(posting.account, []).append(entry.date)
            currencies.setdefault(posting.account, set()).add(posting.units.currency)
    named = _summary_accounts(ledger.options).intersection(dates)

    def fitted(entry: Any) -> Any:
        if isinstance(entry, Close) and entry.account in dates:
            return entry._replace(date=max(entry.date, *dates[entry.account]))
        if isinstance(entry, Open) and entry.account in named:
            listed = entry.currencies and [*entry.currencies, *sorted(currencies[entry.account] - {*entry.currencies})]
            return entry._replace(date=min(entry.date, *dates[entry.account]), currencies=listed)
        return entry

    def order(entry: Any) -> tuple[Any, int]:
        return entry.date, SORT_ORDER.get(type(entry), 0)

    lives = get_account_open_close(ledger.entries)  # type: ignore[no-untyped-call]
    opened = {entry.account for (entry,) in rows if isinstance(entry, Open)}
    placed = []
    for account in sorted({account for (entry,) in rows for account in get_entry_accounts(entry)} - opened):
        if account in lives and lives[account][0] is not None:
            placed.append(fitted(lives[account][0]))
        elif account in named:
            placed.append(Open(new_metadata("<summarize>", 0), min(dates[account]), account, [], None))
    kept = []
    for (entry,) in rows:
        entry_fitted = fitted(entry)
        if entry_fitted.date == entry.date:
            kept.append((entry_fitted,))
        else:
            placed.append(entry_fitted)
    for entry in placed:
        later = (index for index, (row,) in enumerate(kept) if order(row) > order(entry))
        kept.insert(next(later, len(kept)), (entry,))
    return kept


def _render_beancount(
    rows: Any,
    out: TextIO,
    file: Path,
    options: Mapping[str, Any],
    reported: Callable[[], Mapping[str, int]],
    ledger_pads: frozenset[tuple[Any, Any]],
) -> None:
    """Use the writer's syntax fixes with upstream's grouping and exact precision.

    `reported` returns the digits per currency the ledger's reports print, which
    bound the zeros a settled leg keeps (`report.settled_number`). `ledger_pads`
    are the whole ledger's `padding_locations`, whose padding legs settle too.
    """
    from beancount.core.data import Balance, Commodity, Document, Pad, Transaction
    from beancount.core.display_context import DisplayContext

    from bea_engine.ledger.writer import DirectivePrinter

    # Like upstream's Beancount renderer, a fresh display context retains each
    # number's natural precision instead of rounding to a result-column width.
    printer = DirectivePrinter(DisplayContext())  # type: ignore[no-untyped-call]
    # Beancount synthesizes a `P` transaction at each used pad's own location,
    # one per currency, its postings carrying the location of the balance
    # assertion that called for it. Printed beside the pad that produced it,
    # the reloaded export books the padding twice over and reports that pad
    # unused, so the export of a valid ledger failed `check` (w5/085). One the
    # pad derives again on reload, from its pad and assertion both in the
    # result, is left out. Any other is printed: a cutoff that keeps the pad
    # but drops one currency's assertion must keep that currency's amount, and
    # a pad none of whose padding is derived again is left out instead, so it
    # is not reported unused.
    pads = padding_locations(entry for (entry,) in rows)
    balances = {_source_location(entry) for (entry,) in rows if isinstance(entry, Balance)}
    derived: set[tuple[Any, Any]] = set()
    printed: set[tuple[Any, Any]] = set()
    kept = []
    for (entry,) in rows:
        if is_padding(entry, pads):
            if entry.postings and _source_location(entry.postings[0]) in balances:
                derived.add(_source_location(entry))
                continue
            printed.add(_source_location(entry))
        kept.append((entry,))
    rows = [
        (entry,) for (entry,) in kept if not (isinstance(entry, Pad) and _source_location(entry) in printed - derived)
    ]
    # An undated lot whose quantity the source left to booking is printed the
    # same way, number-less: stated, the reload dated each acquisition and a
    # later partial sale became ambiguous (w5/1066).
    rows = [(_with_inferred_units(entry) if isinstance(entry, Transaction) else entry,) for (entry,) in rows]
    # A leg booking left a division quotient, or padded with a tolerance's or
    # a product's zeros, prints at the transaction's own precision: as a
    # literal, every report of the reload printed its currency to 26 (w1/453),
    # three (w1/564) or four (w1/569) decimals. A quotient whose rounding the
    # reload would not tolerate prints open (w1/615).
    sources: dict[str, tuple[tuple[str, ...], list[int]]] = {}
    rows = [
        (
            _with_settled_units(entry, sources, reported, options, ledger_pads)
            if isinstance(entry, Transaction)
            else entry,
        )
        for (entry,) in rows
    ]
    _refuse_undated_lots(rows)
    switches, restore = _export_root_changes(rows, options)
    # Only ahead of rows: an empty result is an empty file, as an empty
    # `SELECT -o` writes, not a lone `option` line (w5/854).
    preamble = "".join(_option_lines(options)) if rows else ""
    # `write` only: the interactive pager has no `writelines`.
    out.write(preamble)
    previous_type = type(rows[0][0]) if rows else None
    if preamble and previous_type not in (None, Transaction, Commodity):
        # Those two open with a blank line of their own.
        out.write("\n")
    for (entry,), switch in zip(rows, switches, strict=True):
        entry_type = type(entry)
        if switch:
            out.write("\n" + switch)
            previous_type = None
        if entry_type in (Transaction, Commodity) or entry_type is not previous_type:
            out.write("\n")
            previous_type = entry_type
        if isinstance(entry, Document):
            entry = entry._replace(filename=_portable_document_path(str(entry.filename), file))
        out.write(printer(entry))
    if restore:
        out.write("\n" + restore)


def _refuse_undated_lots(rows: Sequence[tuple[Any, ...]]) -> None:
    """Refuse a lot whose acquisition date the export cannot keep.

    A summarized opening balance (`PRINT FROM OPEN ON ...`) carries the booked
    quantity of an undated lot, and no source line to read the open quantity
    from. Printed, that quantity is explicit, so the reload dates the lot with
    the opening transaction and a later sale or cover is ambiguous (or, under
    FIFO, fails to sort). Nothing is invented or dropped: the export is refused
    before it replaces a previous file (w5/1084).
    """
    from beancount.core.data import Transaction
    from beancount.core.position import Cost

    for (entry,) in rows:
        # Only what the summarizer generates: a posting written in the source
        # prints as it was written, and a sale of an undated lot matches it.
        if not isinstance(entry, Transaction) or not str((entry.meta or {}).get("filename", "")).startswith("<"):
            continue
        for posting in entry.postings:
            if isinstance(posting.cost, Cost) and posting.cost.date is None and posting.units is not None:
                raise protocol.LedgerError(
                    f"Cannot export {posting.account} {posting.units} as a Beancount file: its lot has no "
                    "acquisition date, and a printed quantity would date it to its transaction "
                    f"({entry.date}), changing which lot a later sale or cover closes. Export the full ledger "
                    "(without FROM OPEN ON ... CLOSE ON ...), or use JSON/text output. Nothing was written."
                )


def _with_settled_units(
    entry: Any,
    sources: dict[str, tuple[tuple[str, ...], list[int]]],
    reported: Callable[[], Mapping[str, int]],
    options: Mapping[str, Any],
    pads: frozenset[tuple[Any, Any]],
) -> Any:
    """The transaction with each leg booking interpolated at its settled number (w1/453, w1/564, w1/569).

    Or with no number, where that number leaves a residue the reloaded
    transaction does not tolerate: booking infers the same quotient (w1/615).
    `pads` are the ledger's `padding_locations`.
    """
    from typing import cast

    from beancount.core.amount import Amount
    from beancount.core.number import MISSING

    from bea_engine.report import settled_number, settled_unbalances

    settled = [settled_number(entry, posting, pads, sources, reported) for posting in entry.postings]
    if all(number is None for number in settled):
        return entry
    # Not compared with `!=`: `-100.0150000000000000000000000` equals `-100.015`.
    postings = []
    for posting, number in zip(entry.postings, settled, strict=True):
        if number is not None:
            currency = posting.units.currency
            unbalances = settled_unbalances(entry, posting, number, options)
            posting = posting._replace(units=Amount(cast(Decimal, MISSING if unbalances else number), currency))
        postings.append(posting)
    return entry._replace(postings=postings)


def _with_inferred_units(entry: Any) -> Any:
    """The transaction with each source-inferred, undated lot quantity left open again."""
    from beancount.core.amount import Amount
    from beancount.core.number import MISSING
    from beancount.core.position import Cost, CostSpec

    from bea_engine.ledger.reader import _number_left_open

    # Printed as the source wrote it: a cost spec, since a booked cost with no
    # units number has no weight to compute.
    postings = [
        posting._replace(
            units=Amount(MISSING, posting.units.currency),
            cost=CostSpec(posting.cost.number, None, posting.cost.currency, None, posting.cost.label, False),
        )
        if isinstance(posting.cost, Cost) and posting.cost.date is None and _number_left_open(posting)
        else posting
        for posting in entry.postings
    ]
    return entry._replace(postings=postings) if postings != list(entry.postings) else entry


def _portable_document_path(filename: str, file: Path) -> str:
    """A document path as an export beside the root ledger has to spell it.

    The loader makes every document path absolute. Printed that way, the export
    names the machine it ran on, and `check` reports it once the file is saved
    anywhere but beside the ledger (w5/229). A path inside the root ledger's
    directory prints relative to that directory: the export is one flat file,
    so a path an included file wrote relative to itself is respelled from the
    root. The name is the one written, so a symlinked attachment keeps it; a
    path outside the directory stays absolute.
    """
    root = os.path.dirname(os.path.abspath(file))
    try:
        resolved, base = Path(filename).resolve(), Path(root).resolve()
        if not os.path.isabs(filename) or not resolved.is_relative_to(base):
            return filename
        named = os.path.relpath(filename, root)
        # The loader may name the file through a different link than `--file`.
        return str(resolved.relative_to(base)) if named.startswith(os.pardir) else named
    except (OSError, ValueError):
        return filename


def _render_csv(description: Any, rows: Any, out: TextIO, *, spreadsheet_safe: bool = False) -> None:
    """Write CSV without text-table decimal alignment padding."""
    import csv

    writer = csv.writer(out)
    header = [column.name for column in description or ()]
    # A column name is text too: `-number`, or an alias `AS "=HYPERLINK(1)"` (w5/854).
    writer.writerow([_inert_formula(name) for name in header] if spreadsheet_safe else header)
    for row in rows:
        cells = [_csv_cell(value) for value in row]
        if spreadsheet_safe:
            # Every cell but a number or an amount: a tag set's joined cell
            # (`-neg`) was written as it was, a `str` alone being checked (w5/854).
            pairs = zip(row, cells, strict=True)
            cells = [cell if _keeps_its_sign(value) else _inert_formula(cell) for value, cell in pairs]
        writer.writerow(cells)


def _keeps_its_sign(value: Any) -> bool:
    """A number or an amount, whose leading `-` is its sign, not a formula."""
    from decimal import Decimal

    from beancount.core.amount import Amount
    from beancount.core.inventory import Inventory
    from beancount.core.position import Position

    if isinstance(value, bool):
        return False
    return isinstance(value, Decimal | int | float | Amount | Position | Inventory)


#: What a spreadsheet reads as the start of a formula (OWASP's CSV-injection list).
_FORMULA_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")


def _inert_formula(cell: str) -> str:
    """A text cell a spreadsheet shows as text: a leading `'` when it would start a formula.

    Only for string values, under `--spreadsheet-safe`: payees and narrations
    often come from imported bank exports, but numbers and amounts keep their
    sign, and the default CSV keeps every value exactly as the ledger has it.
    """
    return "'" + cell if cell.startswith(_FORMULA_TRIGGERS) else cell


def _csv_cell(value: Any) -> str:
    """One unpadded CSV field from a BQL cell.

    Metadata is the text table's cell, user keys only. A directive is the
    Beancount text `--format beancount` prints for it. Both used to go through
    the JSON walk and `str()`, which leaked the loader's `filename`, `lineno`
    and `__tolerances__` keys — an absolute path in every exported row.
    """
    from beancount.core.data import ALL_DIRECTIVES

    if value is None:
        return ""
    if type(value) is dict:
        return _metadata_cell(value)
    if isinstance(value, ALL_DIRECTIVES):
        from beancount.core.display_context import DisplayContext

        from bea_engine.ledger.writer import DirectivePrinter

        return DirectivePrinter(DisplayContext())(value).strip("\n")  # type: ignore[no-untyped-call]
    rendered = protocol._jsonable(value)
    return _csv_from_jsonable(rendered)


def _is_metadata(value: Any) -> bool:
    """True for a directive's or posting's metadata, which the loader stamps with its location."""
    return isinstance(value, dict) and "filename" in value and "lineno" in value


def _user_metadata(meta: Mapping[str, Any]) -> dict[str, Any]:
    """The keys a ledger author wrote: upstream's `MetadataRenderer` filter."""
    return {key: item for key, item in meta.items() if key not in {"filename", "lineno"} and not key.startswith("__")}


def _metadata_cell(meta: Mapping[str, Any]) -> str:
    """A metadata dictionary as one text or CSV cell: the JSON output's object.

    `str()` of the dict was a Python repr — `Decimal('1E-8')`,
    `datetime.date(2026, 1, 7)`, `True` — which no consumer can parse and which
    spelled a tiny number with the exponent the rest of the output never uses
    (w5/230). The JSON walk gives fixed-point numbers, ISO dates and amounts as
    `number`/`currency` objects, exactly as `--json` returns the same cell.
    """
    return json.dumps(protocol._jsonable(_user_metadata(meta)), ensure_ascii=False)


def _text_cell(value: Any) -> Any:
    """A text-table cell: metadata as its JSON text, a directive as its Beancount text.

    Anything else loses only the loader's internal keys. A directive cell was
    its Python repr, `Decimal('1E-8')` and `datetime.date(...)` included,
    while the CSV cell beside it was already Beancount text (w5/294).
    """
    from beancount.core.data import ALL_DIRECTIVES

    if isinstance(value, ALL_DIRECTIVES):
        return _csv_cell(value)
    return _metadata_cell(value) if type(value) is dict else _public_value(value)


@contextmanager
def _fixed_point_text() -> Iterator[None]:
    """Render the `--file` text table with fixed-point numbers and multi-line cells.

    Upstream's `DecimalRenderer` pads with an f-string and `ObjectRenderer` is
    `str()`, so `0.00000001` printed as `1E-8` in a number column, a `-m`
    column and an `entry_meta()` cell, while the position beside it, the CSV
    and the JSON all said `0.00000001` (w5/294). An amount that rounds to zero
    prints without a sign (w1/326), and each amount renderer sizes its own
    values (w1/330), as each number renderer does (w1/334). Upstream's
    position and cost renderers build their amount renderer by its module
    name, so that name is swapped too. The swap lasts one render, so native
    `--source` keeps upstream's table.
    """
    from beancount.core.amount import Amount
    from beanquery import query_render

    swapped = _text_renderers()
    # Whole, since `_SummedNumber` has no upstream renderer to put back.
    saved = dict(query_render.RENDERERS)
    amounts = query_render.AmountRenderer
    query_render.RENDERERS.update(swapped)
    query_render.AmountRenderer = swapped[Amount]
    try:
        yield
    finally:
        query_render.RENDERERS.clear()
        query_render.RENDERERS.update(saved)
        query_render.AmountRenderer = amounts


def _renderer_for(datatype: Any, ctx: Any) -> Any:
    """Upstream's renderer lookup: the nearest registered class up the MRO."""
    import typing

    from beanquery import query_render

    datatype = typing.get_origin(datatype) or datatype
    for klass in datatype.__mro__:
        renderer = query_render.RENDERERS.get(klass)
        if renderer is not None:
            return renderer(ctx)
    raise AssertionError(f"no renderer for {datatype!r}")  # `object` always registers


def _rjust_columns(text: str, width: int) -> str:
    """`str.rjust` measured in columns rather than code points."""
    from bea_engine.display_width import display_width

    return " " * max(0, width - display_width(text)) + text


def _fit_header(header: str, width: int) -> str:
    """`header` cut to at most `width` columns and centered in it, as rows are padded.

    The header line kept upstream's character counting while the body moved to
    display width (w5/751): a CJK alias or pivot key drew a header row wider
    than its table, and a zero-width mark in one left the body sticking out.
    Single-column text centers exactly as `str.center` does, so ASCII tables
    read byte-for-byte as upstream's.
    """
    kept = ""
    for char in header:
        if _display_width(kept) + _columns(char) > width:
            break
        kept += char
    gap = width - _display_width(kept)
    # `str.center`'s odd-column bias, counted in columns.
    left = gap // 2 + (gap & width & 1)
    return " " * left + kept + " " * (gap - left)


def _render_text_display_width(
    columns: Any,
    rows: Any,
    file: Any,
    *,
    dcontext: Any,
    expand: bool = False,
    boxed: bool = False,
    spaced: bool = False,
    listsep: str = "  ",
    nullvalue: str = "",
    narrow: bool = True,
    unicode: bool = False,
    **kwargs: Any,
) -> None:
    """Upstream's text table, measured and padded by display width (w5/751).

    Upstream counts characters: a CJK payee drew twice the columns it
    measured, so its row's numbers sat under the next column and the row ran
    past the table. Widths come from the columns cells draw, and padding
    fills to those widths; headers keep upstream's exact spelling, the
    decimal renderer keeps aligning on the point, and every option
    (`boxed`, `unicode`, `spaced`, `expand`) behaves as upstream. Only the
    `--file` text table renders here; the `--source` shell keeps upstream's.
    """
    from beanquery.query_render import Align, RenderContext, render_rows

    from bea_engine.display_width import display_width
    from bea_engine.display_width import pad as _pad_columns

    if not rows:
        return
    ctx = RenderContext(dcontext, expand=expand, spaced=spaced, listsep=listsep, null=nullvalue)
    renderers = [_renderer_for(column.datatype, ctx) for column in columns]
    headers = [column.name for column in columns]
    alignment = [renderer.align for renderer in renderers]

    # Prime the renderers.
    for row in rows:
        for value, renderer in zip(row, renderers, strict=True):
            if value is not None:
                renderer.update(value)

    # Compute columns widths.
    widths = [
        max(1, narrow or display_width(header), display_width(nullvalue), render.prepare())
        for header, render in zip(headers, renderers, strict=True)
    ]
    # Widen for what the renderers counted as one column per character: a
    # second format pass costs no rows held.
    for row in rows:
        for index, (value, renderer) in enumerate(zip(row, renderers, strict=True)):
            if value is None:
                continue
            formatted = renderer.format(value)
            lines = formatted if isinstance(formatted, list) else [formatted]
            for line in lines:
                widths[index] = max(widths[index], display_width(line))

    # Initialize table style. For unicode box drawing characters,
    # see https://www.unicode.org/charts/PDF/U2500.pdf
    if boxed:
        if unicode:
            frmt = "\u2502 {} \u2502\n"
            colsep = " \u2502 "
            lines = ["".rjust(width, "\u2500") for width in widths]
            top = "\u250c\u2500{}\u2500\u2510\n".format("\u2500\u252c\u2500".join(lines))
            hline = "\u251c\u2500{}\u2500\u2524\n".format("\u2500\u253c\u2500".join(lines))
            bottom = "\u2514\u2500{}\u2500\u2518\n".format("\u2500\u2534\u2500".join(lines))
        else:
            frmt = "| {} |\n"
            colsep = " | "
            top = hline = bottom = "+-{}-+\n".format("-+-".join("".rjust(width, "-") for width in widths))
    else:
        frmt = "{}\n"
        colsep = "  "
        top = bottom = ""
        hline = "{}\n".format(colsep.join("".rjust(width, "\u2500" if unicode else "-") for width in widths))

    # Header. Headers are neutralized and measured like the rows are padded: a
    # quoted alias or a pivot key can hold the same wide or control characters
    # a cell can, and upstream's character-counted centering is only exact for
    # single-column text (w5/751, w5/108).
    file.write(top)
    file.write(
        frmt.format(
            colsep.join(_fit_header(_inert_cell(header), width) for header, width in zip(headers, widths, strict=True))
        )
    )
    file.write(hline)

    # Rows.
    for row in render_rows(rows, renderers, ctx):
        file.write(
            frmt.format(
                colsep.join(
                    _pad_columns(x, w) if a == Align.LEFT else _rjust_columns(x, w)
                    for x, w, a in zip(row, widths, alignment, strict=True)
                )
            )
        )

    # Footer.
    file.write(bottom)


class _SummedNumber(Decimal):
    """The type a text table gives a number column holding a `sum()` (w1/334).

    Only for the renderer lookup: such a column's digits after a quotient's
    residue are noise, as a summed inventory's are (w1/326). No value is ever
    one.
    """


def _marked_sums(query: Any, description: Sequence[Any]) -> list[Any]:
    """A text table's columns, each number column holding a `sum()` typed `_SummedNumber` (w1/334).

    The compiled targets tell: `sum(number)`, a difference of two sums,
    `number()` of an amount taken from a summed inventory. A pivoted table
    repeats the targets other than its two keys once per value of the second.
    """
    from beanquery import query_compile, query_env
    from beanquery.compiler import get_columns_and_aggregates
    from beanquery.cursor import Column

    sums = (query_env.SumDecimal, query_env.SumAmount, query_env.SumPosition, query_env.SumInventory)
    pivots = query.pivots if isinstance(query, query_compile.EvalPivot) else None
    targets = getattr(query.query if pivots else query, "columns", ())
    flags = [any(isinstance(node, sums) for node in get_columns_and_aggregates(target.c_expr)[1]) for target in targets]
    if pivots and flags:
        others = [flag for index, flag in enumerate(flags) if index not in pivots]
        flags = [flags[pivots[0]], *itertools.islice(itertools.cycle(others), len(description) - 1)]
    summed = {index for index, flag in enumerate(flags) if flag}
    return [
        Column(column.name, _SummedNumber) if index in summed and column.datatype is Decimal else column
        for index, column in enumerate(description)
    ]


def _displayed_rows(conn: Any, statement: str) -> tuple[Any, list[list[Any]]]:
    """A query's columns and typed rows, each number at the digits its text table prints (w1/675).

    `bea ask`'s query tool needs the types, which tell an empty inventory from
    an empty set, but the model copies its figures to a person: three shares
    bought for `{{1000.00 USD}}` cost `999.9999999999999999999999999 USD` in
    the exact rows and `1000.00 USD` in the table. The table's own renderers
    size each column here, so the two cannot disagree.
    """
    from beancount.core.amount import Amount
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost, Position
    from beanquery.query_render import RenderContext

    from bea_engine.report import written_precision

    # Compiled here rather than through a cursor, as the shell does: which
    # columns sum is read off the targets.
    query = conn.compile(conn.parse(statement))
    description, rows = query()
    if not description or not rows:
        return description, rows or []
    entries = conn.tables["entries"]
    ctx = RenderContext(_text_context(written_precision(entries.entries, entries.options)))
    shown = [list(row) for row in rows]
    with _fixed_point_text():
        for index, column in enumerate(_marked_sums(query, description)):
            if column.datatype not in (Decimal, _SummedNumber, Amount, Cost, Position, Inventory):
                continue
            renderer = _renderer_for(column.datatype, ctx)
            for row in rows:
                if row[index] is not None:
                    renderer.update(row[index])
            renderer.prepare()
            for row in shown:
                if row[index] is not None:
                    row[index] = _displayed(renderer, row[index])
    return description, shown


def _displayed(renderer: Any, value: Any) -> Any:
    """The value with each number as a primed text renderer prints it; an inventory as the list of its positions."""
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost, Position

    if isinstance(value, Inventory):
        return [_displayed(renderer.renderers[position.units.currency], position) for position in value]
    if isinstance(value, Position):
        cost = value.cost and renderer.cost_renderer.shown(value.cost)
        return value._replace(units=renderer.units_renderer.shown(value.units), cost=cost)
    if isinstance(value, Cost):
        return renderer.amount_renderer.shown(value)
    return renderer.shown(value)


def _whole(value: Decimal) -> Decimal:
    """A positive-exponent decimal as the same number with its zeros written out.

    `Decimal("1.5E+3")` becomes `Decimal("1500")`: parsed from its fixed-point
    text, never rounded to the context's precision.
    """
    exponent = value.as_tuple().exponent
    return Decimal(format(value, "f")) if isinstance(exponent, int) and exponent > 0 else value


@cache
def _text_renderers() -> dict[type, type]:
    from collections import defaultdict

    from beancount.core.amount import Amount
    from beancount.core.inventory import Inventory
    from beanquery import query_render

    registered = dict(query_render.RENDERERS)

    class FixedPointDecimalRenderer(query_render.DecimalRenderer):  # type: ignore[misc]
        """Upstream's decimal-point alignment, never in scientific notation, without division noise.

        Upstream measures and prints a positive exponent (`round(x, -2)`) as
        `1.5E+3`, and compares a NaN's or an infinity's exponent, a letter,
        with `>`, a TypeError that ended the query (w5/471). Such a value is
        measured and printed as its fixed-point digits, and a non-finite one
        as its name, as CSV and JSON print them.

        Upstream also prints every digit, so the cash leg of a `3 HOOL
        {{100.00 USD}}` purchase read `-99.99999999999999999999999999` beside
        the `-100.00 USD` its position cell showed (w1/334). A value keeps its
        digits as written, `1000.00` two and `3` none, unless they are noise
        (`_meaningful_digits`), a sum's judged beside the column's largest
        value (w1/630). A noisy value prints at the most digits the
        column's other values have, or the ledger's finest written precision
        when they have none, and a zero without a sign. Those widen until
        each noisy value keeps two significant digits (`_significant_places`,
        w1/385): `getprice('USD', 'BTC')` read `0.00`, a balance in BTC as
        nothing, and now reads `0.000011`.
        """

        nintegral: int
        summed = False
        largest: int | None = None

        def __init__(self, ctx: Any) -> None:
            super().__init__(ctx)
            self.places = max((ctx.dcontext.column().written or {}).values(), default=0)
            self.values: list[Decimal] = []

        def update(self, value: Decimal) -> None:
            # Upstream sizes each value as it arrives; the digits a noisy
            # value prints at are known only once the column's last is in.
            self.values.append(value)

        def prepare(self) -> int:
            clean = kept = 0
            noisy: list[Decimal] = []
            self.largest = max((value.adjusted() for value in self.values if value.is_finite()), default=None)
            for value in self.values:
                if value.is_finite():
                    value = _whole(value)
                    digits = -int(value.as_tuple().exponent)
                    meaningful = _meaningful_digits(value, self.summed, self.largest)
                    if meaningful < digits:
                        kept = max(kept, meaningful)
                        noisy.append(value)
                    else:
                        clean = max(clean, digits)
            places = max(clean or self.places, kept)
            self.places = max([places, *(_significant_places(value, places, self.summed) for value in noisy)])
            for value in self.values:
                shown = self.shown(value)
                if shown.is_finite():
                    super().update(shown)
                else:
                    self.nintegral = max(self.nintegral, len(str(shown)))
            self.values.clear()
            return int(super().prepare())

        def shown(self, value: Decimal) -> Decimal:
            """The number as this column prints it, once `prepare` has sized the column."""
            if not value.is_finite():
                return value
            value = _whole(value)
            if _meaningful_digits(value, self.summed, self.largest) < -int(value.as_tuple().exponent):
                value = _quantized(value, self.places)
            return value if value else value.copy_abs()

        def format(self, value: Decimal) -> str:
            value = self.shown(value)
            if not value.is_finite():
                return str(value).rjust(self.nintegral).ljust(self.maxwidth)
            # Upstream's padding with a fixed-point spelling: the widths it
            # measured from `as_tuple()` already count the zeros.
            n = value.as_tuple()
            left = self.nintegral - (max(1, len(n.digits) + n.exponent) + n.sign)  # type: ignore[operator]
            return f"{'':>{left}}{value:<{self.maxwidth - left}f}"

    class SummedNumberRenderer(FixedPointDecimalRenderer):
        """A number column holding a `sum()`, whose quotient residue is noise too (w1/334)."""

        dtype = _SummedNumber
        summed = True

    class PlainObjectRenderer(query_render.ObjectRenderer):  # type: ignore[misc]
        def update(self, value: Any) -> None:
            text = self.format(value)
            lines = text if isinstance(text, list) else [text]
            self.maxwidth: int = max(self.maxwidth, *map(len, lines))

        def format(self, value: Any) -> str | list[str]:
            if isinstance(value, Decimal):
                return format(value, "f")
            text = str(value)
            # A directive's Beancount text spans lines; upstream lays a list
            # out one line per table row.
            return text.split("\n") if "\n" in text else text

    class ColumnAmountRenderer(query_render.AmountRenderer):  # type: ignore[misc]
        """Upstream's amount column, sized by its own values, with no sign on an amount that rounds to zero.

        Upstream quantizes every amount through the result's one display
        context, so the finest number anywhere in the rows set a currency's
        decimals everywhere: one `{191.559998 USD}` lot, or the `1.083721 USD`
        rate in a `price` column, printed every USD amount in the table with
        six (w1/330). Each instance sizes what it renders by those values
        alone, at least the ledger's written precision. Upstream builds one
        for every column, and a position's units and its per-unit cost get one
        each, so a cost keeps its digits without lending them to the units.
        `summed` marks an inventory's units, whose quotient residue counts for
        nothing (w1/326).

        Zero has no sign as money. A sum that cancels a quotient but for its
        rounding residue printed `-0.00 USD`, which reads as a loss nobody had.
        """

        summed = False
        curwidth: int

        def __init__(self, ctx: Any) -> None:
            super().__init__(ctx)
            self.digits = ctx.dcontext.column()
            self.quantize = self.digits.quantize
            self.values: list[Any] = []

        def update(self, value: Any) -> None:
            # Upstream sizes each value as it arrives; the digits to quantize
            # to are known only once the column's last value is in.
            if value is not None:
                self.digits.learn(value, self.summed)
                self.values.append(value)
                self.curwidth = max(self.curwidth, len(value.currency))

        def prepare(self) -> int:
            for value in self.values:
                self.dcontext.update(self.quantize(value.number, value.currency), value.currency)
            self.values.clear()
            return int(super().prepare())

        def shown(self, value: Any) -> Any:
            """The amount, or the per-unit cost, at the digits this column prints, once every value is in."""
            number = self.quantize(value.number, value.currency)
            return value._replace(number=number if number else number.copy_abs())

        def format(self, value: Any) -> str:
            return str(super().format(self.shown(value)))

    class SummedInventoryRenderer(query_render.InventoryRenderer):  # type: ignore[misc]
        """Upstream's inventory column, whose units are sums (w1/326)."""

        def __init__(self, ctx: Any) -> None:
            super().__init__(ctx)

            def summed() -> Any:
                renderer = query_render.PositionRenderer(ctx)
                renderer.units_renderer.summed = True
                return renderer

            self.renderers: defaultdict[Any, Any] = defaultdict(summed)

    # Subclassing registers each class in upstream's table for good; keep that
    # table as it was and swap these in only for one text render.
    query_render.RENDERERS.clear()
    query_render.RENDERERS.update(registered)
    return {
        Decimal: FixedPointDecimalRenderer,
        _SummedNumber: SummedNumberRenderer,
        object: PlainObjectRenderer,
        Amount: ColumnAmountRenderer,
        Inventory: SummedInventoryRenderer,
    }


def _public_value(value: Any) -> Any:
    """A result cell without the loader's internal metadata, at any depth.

    Upstream hides `filename`, `lineno` and `__*` keys only for a column typed
    as entry metadata, so a posting's `meta`, or the metadata inside a whole
    directive, carried the ledger's absolute path into every rendering. Only
    text and JSON use this; `--format beancount` prints directives through the
    writer, which reads the internal keys and never writes them.
    """
    if _is_metadata(value):
        return _user_metadata(value)
    fields = getattr(value, "_fields", None)
    if fields is None or "meta" not in fields:
        return value
    changes: dict[str, Any] = {}
    if isinstance(value.meta, dict):
        changes["meta"] = _user_metadata(value.meta)
    if "postings" in fields and value.postings:
        changes["postings"] = [_public_value(posting) for posting in value.postings]
    return value._replace(**changes)


def _csv_from_jsonable(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, str | int):
        return str(value)
    if isinstance(value, dict):
        if "units" in value:
            units = _csv_from_jsonable(value["units"])
            cost = value.get("cost")
            if cost:
                return f"{units} {{{_csv_cost(cost)}}}"
            return units
        if "number" in value and "currency" in value:
            # A bare lot (`position.cost`) carries its date and label too (w5/561).
            if "date" in value or "label" in value:
                return _csv_cost(value)
            return f"{value['number']} {value['currency']}"
        return str(value)
    if isinstance(value, list):
        return ", ".join(_csv_from_jsonable(item) for item in value)
    return str(value)


def _csv_cost(cost: dict[str, Any]) -> str:
    """A lot's cost spec as Beancount writes it: number and currency, then date and label.

    Rendered as a bare amount, two lots at the same price became the same
    cell — `10 HOOL {100 USD}` twice — though the ledger, `--json` and every
    other machine-readable surface kept their dates and labels apart
    (w5/465).
    """
    parts = [f"{cost['number']} {cost['currency']}"]
    if cost.get("date"):
        parts.append(str(cost["date"]))
    if cost.get("label") is not None:
        label = str(cost["label"]).replace("\\", "\\\\").replace('"', '\\"')
        parts.append(f'"{label}"')
    return ", ".join(parts)


def _executed(conn: Any, query_string: str, run: Any, ledger_errors: list[str], *, file: Path) -> Any:
    """Run a query, turning beanquery's terse complaint into one that names the problem."""
    from beanquery import Error as BeanqueryError

    # Ledger text loads NFC-normalized, so the query must be too: a regex or
    # comparison literal in another normalization would otherwise miss the
    # identical string. Keywords and column names are ASCII and pass through.
    statement = _quote_reserved_tables(unicodedata.normalize("NFC", query_string))
    if not statement.lstrip().startswith("."):
        # Dot commands are not BQL; a stored body `.run` reaches is checked
        # when the shell executes it.
        _refuse_statement_tail(statement, ledger_errors)
    _refuse_empty_window(statement, ledger_errors, file=file)
    try:
        return _compiled(lambda: run(statement), statement, lambda: ledger_errors)
    except BeanqueryError as exc:
        # Against the statement the parser saw: its offset counts the quotes
        # added around `accounts`/`balances`, not the text as typed (w5/178).
        raise _usage_error(exc, statement, conn, ledger_errors) from None


def _compiled(
    run: Callable[[], Any],
    statement: str,
    ledger_errors: Callable[[], list[str]],
    context: Any = None,
    *,
    native: bool = False,
) -> Any:
    """Run one BQL statement, naming the compile failures Beanquery lets escape raw.

    Every path that executes BQL — one-shot, `.run`, and a line typed at the
    prompt — comes through here, so they all explain the same failure the same
    way. The prompt used to print these as Python tracebacks while the one-shot
    named the column and what would work instead.

    With a `context`, Beanquery's own errors are explained here too, against
    the statement that actually ran: a stored query reached through `.run`
    used to be explained against the `.run NAME` text, so it lost the caret,
    the column suggestions and the set-column advice its direct form gets.
    The interactive prompt passes none: `_recovering` explains them there,
    under upstream's caret.
    """
    from beanquery import Error as BeanqueryError

    # Beanquery compiles a `~` pattern only while it evaluates a row, so a
    # malformed one failed as a ledger validation error (exit 1) — or not at
    # all, when the window held no rows. A constant pattern is checked here,
    # before anything runs, so both shapes are the same usage error (w5/103).
    from bea_engine.ledger.text import regex_reads_otherwise

    for pattern in _pattern_literals(statement):
        # First, so no compile warns: Python reads `[[:alpha:]]` as a set and
        # only warns, and the query then matches something else (w5/429).
        otherwise = regex_reads_otherwise(pattern[1:-1])
        if otherwise is not None:
            raise protocol.UsageError(
                f"Cannot run this BQL query: in the pattern {pattern[1:-1]!r}, {otherwise}.",
                details=[f"  {statement}"],
                ledger_errors=ledger_errors(),
            )
        try:
            re.compile(pattern[1:-1])
        except re.error as exc:
            raise _pattern_error(pattern[1:-1], exc, statement, ledger_errors()) from None
    try:
        # Patterns built by expressions reach the parser only at runtime.
        # Every ambiguous set construct needs the same refusal as a literal.
        with warnings.catch_warnings():
            warnings.filterwarnings(
                "error",
                message=r"Possible (?:nested set|set (?:intersection|union|difference|symmetric difference))",
                category=FutureWarning,
            )
            # A prior literal check can cache the compiled pattern even though
            # it refused it. A cache hit never warns, so ensure the runtime
            # guard sees compilation too, as regex_reads_otherwise does.
            re.purge()
            native_token = _NATIVE_QUERY.set(native)
            try:
                return run()
            finally:
                _NATIVE_QUERY.reset(native_token)
    except FutureWarning as exc:
        raise protocol.UsageError(
            f"Cannot run this BQL query: Python's regex reads a pattern differently from what it says ({exc}). "
            "Escape a literal [ inside a set as \\[, and a doubled -, &, ~ or | there with backslashes. "
            "Write [^\\W\\d_] for letters instead of [[:alpha:]].",
            details=[f"  {statement}"],
            ledger_errors=ledger_errors(),
        ) from None
    except re.error as exc:
        # A pattern that is not a constant — built by an expression — can only
        # fail here.
        raise _pattern_error(str(exc.pattern), exc, statement, ledger_errors()) from None
    except BeanqueryError as exc:
        if context is None:
            raise
        raise _usage_error(exc, statement, context, ledger_errors()) from None
    except DecimalException as exc:
        if native:
            # `query --source` keeps upstream's raw failure for its `--debug` stack (w5/472).
            raise
        raise protocol.EngineError(decimal_failure(exc, native=False), ledger_errors=ledger_errors()) from None
    except OverflowError as exc:
        evaluation = _evaluation_error(exc, statement, ledger_errors())
        if evaluation is None:
            raise
        raise evaluation from None
    except ValueError as exc:
        # The parser converts literals as it reads them, so `2020-99-01`
        # surfaces as a bare ValueError from `date.fromisoformat` — a typo in
        # the query, not an engine failure (w1/085). Only an error raised
        # inside the parser, or one `_evaluation_error` recognizes as the
        # query's, is the query's; anything else propagates.
        literal = _parse_literal_error(exc)
        if literal is None:
            evaluation = _evaluation_error(exc, statement, ledger_errors())
            if evaluation is None:
                raise
            raise evaluation from None
        details = [f"  {statement}"]
        if literal == "date":
            details.append("Write dates as YYYY-MM-DD with a real month and day, for example 2020-02-29.")
        raise protocol.UsageError(
            f"Cannot run this BQL query: invalid {literal} literal: {exc}.",
            details=details,
            ledger_errors=ledger_errors(),
        ) from None
    except TypeError as exc:
        # The hashability check calls `issubclass(dtype, Hashable)`, which
        # raises TypeError on the parameterized `set[str]` behind `accounts` —
        # the GROUP BY equivalent of the non-hashable error tags and links get.
        # Anything else is a genuine bug and propagates untouched.
        grouped = [column for column in _grouped_columns(statement) if column in _SET_COLUMNS_PLUS_ACCOUNTS]
        if "issubclass" in str(exc) and grouped:
            named = ", ".join(grouped)
            raise protocol.UsageError(
                f"BQL cannot use GROUP BY on {named}: a set is not a value it can compare.",
                details=_set_column_advice(grouped, _recipe_table(_traceback_frames(exc), statement)),
                ledger_errors=ledger_errors(),
            ) from None
        # A subquery joined by AND or OR is called as a row predicate, which
        # an EvalQuery node does not accept.
        if "EvalQuery" in str(exc):
            raise _scalar_subquery_error(ledger_errors()) from None
        # Beside an aggregate with no GROUP BY, every other column is grouped
        # by implicitly, and nothing checks it can be hashed until the first
        # row is aggregated (w5/260). A directive passes the compile-time
        # check in either form and fails here too (w1/520).
        ungroupable = _ungroupable_columns(exc, statement)
        if ungroupable is not None:
            table = _recipe_table(_traceback_frames(exc), statement)
            raise _group_error(ungroupable[0], table, ledger_errors(), implicit=ungroupable[1]) from None
        _raise_evaluation_error(exc, statement, ledger_errors)
        raise
    except AttributeError as exc:
        # The function lookup reads `__mro__` off the operand's dtype, which
        # the parameterized set behind `accounts` does not have: no function
        # applies to it (w5/760).
        if "__mro__" in str(exc):
            applied = _function_over_set(exc)
            if applied is not None:
                raise _function_over_set_error(applied, ledger_errors()) from None
        # A scalar subquery in the SELECT list reaches scalar evaluation as an
        # EvalQuery node, which has no childnodes to evaluate.
        if "childnodes" in str(exc):
            raise protocol.UsageError(
                "BQL cannot use a subquery in the SELECT list.",
                details=["Filter with it instead: SELECT ... WHERE column IN (SELECT ...)"],
                ledger_errors=ledger_errors(),
            ) from None
        # Compared, negated or computed with, the same node is asked for the
        # dtype only a scalar expression has.
        if "EvalQuery" in str(exc):
            raise _scalar_subquery_error(ledger_errors()) from None
        _raise_evaluation_error(exc, statement, ledger_errors)
        raise
    except (LookupError, ArithmeticError) as exc:
        # A function or operator that failed on a row's value: `splitcomp`
        # past an account's last component, a zero `date_bin` stride (w1/522).
        _raise_evaluation_error(exc, statement, ledger_errors)
        raise
    except RecursionError as exc:
        nested = _nesting_error(exc, statement, ledger_errors())
        if nested is None:
            raise
        raise nested from None


# Below this a parenthesis depth or a run of signs is not worth naming as
# the nesting that overran the stack: the parser first overruns at about
# twenty parentheses and a hundred signs.
_NOTABLE_NESTING = 10
_SIGN_RUN = re.compile(r"(?i)(?:(?:[-+]|\bNOT\b)\s*){2,}")
# The packages whose frames a query's own nesting fills: Beanquery and its parser generator.
_BQL_MODULES = frozenset({"beanquery", "tatsu"})


def _nesting_error(exc: RecursionError, statement: str, ledger_errors: list[str]) -> protocol.UsageError | None:
    """The usage error for a statement nested past Python's recursion limit; None if the recursion came from elsewhere.

    Beanquery's parser spends dozens of Python frames on every parenthesis,
    call and sign it descends into, and its compiler one on every operator in
    a chain, so `SELECT ((((…1…))))` twenty deep or `SELECT ----…1` a hundred
    signs long died as a bare `RecursionError`, exit 1: a query written wrong,
    not an engine failure (w3-routine/690). The recursion is the query's only
    when Beanquery and the parser it runs on hold most of the frames; one from
    anywhere else is reported as the failure it is, as `report` does beside
    shallow accounts (w5/806). What nests is measured on the code mask, so a
    parenthesis or a dash inside a string literal or a comment does not count.
    """
    frames = _traceback_frames(exc)
    engine = sum(1 for frame in frames if str(frame.f_globals.get("__name__", "")).split(".")[0] in _BQL_MODULES)
    if engine * 2 < len(frames):
        return None
    masked = _code_mask(statement)
    depth = deepest = 0
    for char in masked:
        if char in "()":
            depth = max(depth + (1 if char == "(" else -1), 0)
            deepest = max(deepest, depth)
    signs = max((len(re.findall(r"(?i)[-+]|NOT", run.group())) for run in _SIGN_RUN.finditer(masked)), default=0)
    measures = []
    if deepest >= _NOTABLE_NESTING:
        measures.append(f"parentheses {deepest} deep")
    if signs >= _NOTABLE_NESTING:
        measures.append(f"{signs} signs or NOTs in a row")
    measured = f" ({', '.join(measures)})" if measures else ""
    return protocol.UsageError(
        f"Cannot run this BQL query: it nests too deeply{measured}.",
        details=[
            "Drop redundant parentheses, cancel repeated signs and NOTs (- -x is x), "
            "and shorten long chains of operators."
        ],
        ledger_errors=ledger_errors,
    )


def _raise_evaluation_error(exc: Exception, statement: str, ledger_errors: Callable[[], list[str]]) -> None:
    """Raise the usage error for a failure `_evaluation_error` recognizes as the query's; return if it does not."""
    evaluation = _evaluation_error(exc, statement, ledger_errors())
    if evaluation is not None:
        raise evaluation from None


def _scalar_subquery_error(ledger_errors: list[str]) -> protocol.UsageError:
    return protocol.UsageError(
        "BQL cannot use a subquery as a single value.",
        details=["Filter with it instead: SELECT ... WHERE column IN (SELECT ...)"],
        ledger_errors=ledger_errors,
    )


class _Ungroupable(NamedTuple):
    """A column BQL cannot group by: as the query spells it, its type, and the text to group by instead, or None."""

    name: str
    kind: str
    text: str | None


def _groupable(name: str, dtype: Any) -> str | None:
    """What `GROUP BY` takes for an expression of this type: itself, its text, or None when neither works.

    `joinstr` reads a set and `str` the other values BQL cannot hash. A note's
    or a document's `tags` is a `frozenset`, which hashes. No function reads
    the `typing.Set[str]` behind `accounts`, which `issubclass` rejects. A
    directive compiles as hashable and fails on its metadata, and its text
    carries the ledger's path and line numbers (w1/520, w1/647).
    """
    from beancount.core.data import ALL_DIRECTIVES

    try:
        hashable = issubclass(dtype, Hashable)
    except TypeError:
        return None
    if dtype.__name__ in {directive.__name__ for directive in ALL_DIRECTIVES}:
        return None
    if hashable:
        return name
    return f"joinstr({name})" if issubclass(dtype, set) else f"str({name})"


def _ungroupable_columns(exc: TypeError, statement: str) -> tuple[list[_Ungroupable], bool] | None:
    """The grouped `(column, type)` pairs Beanquery's aggregation could not hash, and whether implicitly.

    None unless the TypeError is that failure: an unhashable group key inside
    Beanquery's `execute_select`. A column whose type cannot hash is refused
    when it compiles; one that fails here is grouped implicitly, beside an
    aggregate with no `GROUP BY`, or is a directive, which compiles as a
    hashable tuple and fails on the metadata dictionary inside it, listed in
    `GROUP BY` or not (w1/520). The name is read back from the frame that
    failed, since only the row's values say which column it was, and spelled
    as the statement writes it.
    """
    if "unhashable type" not in str(exc):
        return None
    tb = exc.__traceback__
    while tb is not None and tb.tb_next is not None:
        tb = tb.tb_next
    if tb is None:
        return None
    code = tb.tb_frame.f_code
    if code.co_name != "execute_select" or Path(code.co_filename).parent.name != "beanquery":
        return None
    scope = tb.tb_frame.f_locals
    query, key = scope.get("query"), scope.get("key") or ()
    targets = getattr(query, "c_targets", None) or []
    grouped = list(getattr(query, "group_indexes", None) or [])
    select = _select_of(statement, targets)
    found: list[_Ungroupable] = []
    # The key holds each grouped target once, in SELECT order, whatever order
    # GROUP BY lists them in.
    for index, value in zip(sorted(set(grouped)), key, strict=False):
        if not _unhashable(value):
            continue
        name = _grouped_spelling(select, grouped, index)
        if name is None and index < len(targets):
            name = getattr(targets[index], "name", None)
        if not isinstance(name, str) or index >= len(targets):
            continue
        text = _groupable(name, targets[index].c_expr.dtype)
        column = _Ungroupable(name, type(value).__name__, None if text == name else text)
        if column not in found:
            found.append(column)
    return found, getattr(select, "group_by", None) is None


def _unhashable(value: Any) -> bool:
    """Whether hashing this value fails: a directive is a `Hashable` tuple whose metadata is not."""
    try:
        hash(value)
    except TypeError:
        return True
    return False


def _select_of(statement: str, targets: Sequence[Any]) -> Any:
    """The parsed SELECT, outer query or subquery, whose columns are these compiled targets, or None."""
    try:
        from beanquery.compiler import get_target_name
        from beanquery.parser import ast, parse

        parsed = parse(statement)
    except Exception:  # noqa: BLE001 - a dot command or an AST; the compiled names stand in
        return None
    names = [target.name for target in targets if target.name is not None]
    for node in ast.walk(parsed):
        if isinstance(node, ast.Select) and isinstance(node.targets, list):
            if [get_target_name(target) for target in node.targets] == names:
                return node
    return None


def _grouped_spelling(select: Any, grouped: list[int], index: int) -> str | None:
    """How the query writes the expression its `index`-th compiled target groups by.

    A SELECT target is spelled by its expression, not its alias, so the recipe
    built from it runs: `str(meta)` for `meta AS m`, which `str(m)` would not.
    A `GROUP BY` expression no target names was compiled as a hidden target
    after them; `grouped` lists the targets in `GROUP BY` order, which finds
    its clause.
    """
    targets = getattr(select, "targets", None)
    if isinstance(targets, list) and 0 <= index < len(targets):
        text = getattr(getattr(targets[index], "expression", None), "text", None)
        return text.strip() if isinstance(text, str) and text.strip() else None
    columns = getattr(getattr(select, "group_by", None), "columns", None) or []
    if index in grouped and grouped.index(index) < len(columns):
        text = getattr(columns[grouped.index(index)], "text", None)
        return text.strip() if isinstance(text, str) and text.strip() else None
    return None


def _explicit_ungroupable(exc: Exception) -> list[_Ungroupable] | None:
    """The columns a `GROUP BY` lists that Beanquery refuses to hash as it compiles, or None.

    Beanquery names the clause by its syntax tree (`"Attribute(operand=
    Column(name='entry'), name='meta')"`, or `"1"` for a position), which the
    implicit form's refusal never showed (w1/520). Its `_compile_group_by`
    frame holds the target the clause resolved to and that target's type,
    and the `_select` frame that called it the parsed query, which spells it.
    Beanquery stops at the first such column; the ones after it are named
    too, so the advice for `GROUP BY tags, links` covers both (w1/647).
    """
    frames = _traceback_frames(exc)
    position = next(
        (
            at
            for at, frame in enumerate(frames)
            if frame.f_code.co_name == "_compile_group_by" and Path(frame.f_code.co_filename).parent.name == "beanquery"
        ),
        None,
    )
    if position is None:
        return None
    scope = frames[position].f_locals
    index, targets = scope.get("index"), scope.get("new_targets") or []
    dtype = getattr(scope.get("c_expr"), "dtype", None)
    if not isinstance(index, int) or not 0 <= index < len(targets) or not isinstance(dtype, type):
        return None
    select = frames[position - 1].f_locals.get("node") if position > 0 else None
    grouped = list(scope.get("group_indexes") or [])
    listed = [(_grouped_spelling(select, grouped, index) or getattr(targets[index], "name", None), dtype)]
    columns = getattr(getattr(select, "group_by", None), "columns", None) or []
    listed += [_listed_column(column, select, scope) for column in columns[len(grouped) :]]
    found: list[_Ungroupable] = []
    for name, declared in listed:
        text = _groupable(name, declared) if isinstance(name, str) else name
        if name is None or text == name:
            continue
        # Declared a set, `other_accounts` holds a sorted list per posting,
        # which is how the implicit form names it.
        kind = "list" if name == "other_accounts" else _type_kind(declared) if isinstance(declared, type) else "set"
        if (column := _Ungroupable(name, kind, text)) not in found:
            found.append(column)
    return found or None


def _listed_column(column: Any, select: Any, scope: Mapping[str, Any]) -> tuple[str | None, Any]:
    """A `GROUP BY` entry Beanquery had not reached, as the query spells what it names, and its type."""
    from beanquery.compiler import CompilationError

    targets = scope.get("c_targets") or []
    index = column - 1 if isinstance(column, int) else scope["targets_name_map"].get(getattr(column, "name", None))
    if index is None:
        try:
            return _spelled(column), scope["self"]._compile(column).dtype
        except CompilationError:
            return None, None  # its own refusal, once the columns named here are fixed
    if not 0 <= index < len(targets):
        return None, None
    return _grouped_spelling(select, [], index) or targets[index].name, targets[index].c_expr.dtype


def _type_kind(dtype: type) -> str:
    """The word a refusal uses for a column's declared type: what its values' type is called.

    The implicit form names a value's type (`dict`, `Inventory`), so a
    metadata column, declared as Beanquery's `Metadata`, reads `dict` here.
    """
    from beanquery.sources.beancount import Metadata

    if dtype is type(None):
        return "NULL"
    return "dict" if dtype is Metadata else dtype.__name__


def _function_over_set(exc: AttributeError) -> tuple[str, str] | None:
    """The `(function, column)` whose operand dtype Beanquery's lookup choked on.

    The lookup reads `__mro__` off each operand's dtype, which the
    parameterized set behind `accounts` does not have. The `function_lookup`
    frame names the function and holds the compiled operands; the `_function`
    frame that called it still has the parsed node, whose operands name the
    columns in the same positions.
    """
    frames = _traceback_frames(exc)
    lookup = next(
        (
            frame
            for frame in frames
            if frame.f_code.co_name == "function_lookup" and Path(frame.f_code.co_filename).parent.name == "beanquery"
        ),
        None,
    )
    if lookup is None:
        return None
    name = lookup.f_locals.get("name")
    operands = lookup.f_locals.get("operands") or []
    broken = next(
        (index for index, operand in enumerate(operands) if not hasattr(getattr(operand, "dtype", None), "__mro__")),
        None,
    )
    if not isinstance(name, str) or broken is None:
        return None
    # The lookup's own caller: the nearest `_function` frame before it, since
    # the query may call the same function twice.
    caller = None
    for frame in frames:
        if frame is lookup:
            break
        node = frame.f_locals.get("node")
        if (
            frame.f_code.co_name == "_function"
            and Path(frame.f_code.co_filename).parent.name == "beanquery"
            and getattr(node, "fname", None) == name
        ):
            caller = node
    if caller is None:
        return None
    parsed = getattr(caller, "operands", None) or []
    column = getattr(parsed[broken], "name", None) if broken < len(parsed) else None
    return (name, column) if isinstance(column, str) else None


def _function_over_set_error(applied: tuple[str, str], ledger_errors: list[str]) -> protocol.UsageError:
    """The explained refusal for a function applied to a set-dtype column."""
    func, column = applied
    return protocol.UsageError(
        f"Cannot run this BQL query: BQL cannot apply {func} to {column}: it holds a set, "
        "which no BQL function can read.",
        details=[f"Select {column} without the function to see the sets."],
        ledger_errors=ledger_errors,
    )


def _group_error(
    columns: list[_Ungroupable], table: _RecipeTable, ledger_errors: list[str], *, implicit: bool
) -> protocol.UsageError:
    """The explained refusal for grouping by a column BQL cannot hash, listed in `GROUP BY` or not.

    Both forms name the column as the query spells it, with its type, and
    the text to group by instead: the explicit one printed Beanquery's syntax
    tree and a `.tables` hint, though every column existed (w1/520).
    """
    named = ", ".join(f"{column.name} ({column.kind})" for column in columns) or "a selected column"
    details = []
    if implicit:
        details.append("A column selected beside an aggregate is grouped by, as if it were listed in GROUP BY.")
    sets = [column.name for column in columns if column.kind == "set" and column.name in ("tags", "links")]
    if sets:
        details.extend(_set_column_advice(sets, table))
    for column in columns:
        if column.text is not None and column.name not in sets:
            recipe = f"SELECT {column.text}, ...{table.from_clause} GROUP BY {column.text}"
            details.append(f"Group by its text instead: {recipe}")
    details.append(
        "Or select it without the aggregate." if implicit else "Or select it without GROUP BY or an aggregate."
    )
    return protocol.UsageError(
        f"{_CANNOT_RUN}BQL cannot group by {named}, which it cannot hash.",
        details=details,
        ledger_errors=ledger_errors,
    )


#: The constant regex operand in code, quotes included: the literal right of
#: `~`/`!~`, or left of `?~`, whose pattern is its left operand.
_PATTERN_LITERAL = re.compile(
    # The right of `~` is the pattern, but the right of `?~` is the subject
    # (`re.search` takes the pattern first), so `?~` is not this branch's.
    # And a literal is the whole pattern only when `+` does not follow it: a
    # concatenated pattern is first known when it runs (w5/747).
    r"""(?<!\?)!?~\s*('[^']*'|"[^"]*")(?!\s*\+)"""
    r"""|('[^']*'|"[^"]*")\s*\?~"""
    # The constant pattern of beanquery's regex functions, and a `JOURNAL`
    # account pattern, compile the same way and were unchecked (w5/509).
    # A literal is the whole argument only when `,` or `)` follows it: a
    # concatenated pattern is first known when it runs.
    r"""|\b(?:grep|grepn|subst|findfirst)\s*\(\s*('[^']*'|"[^"]*")(?=\s*[,)])"""
    r"""|\bJOURNAL\s+('[^']*'|"[^"]*")""",
    re.IGNORECASE,
)


def _pattern_literals(statement: str) -> Iterator[str]:
    """Each constant regex operand in the statement's code, quotes included.

    Found where the code is, then read from the text: `~ '…'` inside a
    comment or a string literal is no operand, and matching the raw text
    refused valid queries over a commented-out condition or a pattern
    spliced across two literals (w5/558).
    """
    shape = _code_mask(statement, keep_quotes=True)
    for found in _PATTERN_LITERAL.finditer(shape):
        group = next(index for index in range(1, found.re.groups + 1) if found.group(index))
        yield statement[found.start(group) : found.end(group)]


_OPEN_ON_FIRST_DAY = re.compile(r"\bOPEN\s+ON\s+0*1-0?1-0?1\b", re.IGNORECASE)


def _evaluation_error(exc: Exception, statement: str, ledger_errors: list[str]) -> protocol.UsageError | None:
    """A value the query's own text asked for that Python refused, as a usage error, or None.

    `parse_date('x')`, date arithmetic past the calendar and a `LIMIT` beyond
    `sys.maxsize` are typos in the query, but they fail only while rows are
    evaluated — as dateutil's `ParserError`, an `OverflowError`, or islice's
    `ValueError` — so they reached the user as a ledger validation failure
    behind a Python class name (w5/314). A function or operator that fails
    on a row's value is the query's too, and is named as the query wrote it
    (w1/522). Anything else is not recognizably the query's and keeps
    propagating.
    """
    details = [f"  {statement}"]
    if isinstance(exc, OverflowError):
        if "date" in str(exc) and _OPEN_ON_FIRST_DAY.search(_code_mask(statement)):
            # The date is in range; the summary OPEN ON writes the day before it is not (w5/842).
            details.append(
                "OPEN ON summarizes everything before its date into the day before it, and 0001-01-01 has none. "
                "Nothing can be dated earlier, so drop OPEN ON."
            )
        elif "date" in str(exc):
            details.append("Date arithmetic must stay between 0001-01-01 and 9999-12-31.")
        reason = str(exc)
    elif type(exc).__name__ == "ParserError" and type(exc).__module__.startswith("dateutil"):
        reason = f"cannot read a date: {exc}"
        details.append("parse_date reads text such as '2026-01-05'.")
    elif "islice()" in str(exc):
        reason = f"LIMIT must be at most {sys.maxsize}"
    else:
        failed = _failed_expression(exc)
        if failed is None:
            return None
        explained = _row_failure(exc, statement, *failed)
        if explained is None:
            return None
        reason, advice = explained
        details.extend(advice)
    return protocol.UsageError(f"Cannot run this BQL query: {reason}.", details=details, ledger_errors=ledger_errors)


class _Failed(NamedTuple):
    """The compiled BQL expression whose own function or operator raised, and the values it was given."""

    node: Any
    values: list[Any]


def _failed_expression(exc: BaseException) -> _Failed | None:
    """The expression whose function or operator raised `exc` on the values a row gave it, or None.

    Beanquery evaluates a compiled expression by calling it on each row, so
    the innermost frame that is an expression's `__call__` is the one that
    failed. Its locals hold the operand values once every operand has been
    evaluated, which tells its own function apart from an operand that
    failed beneath it. A frame bea patched in is bea's own failure, not the
    query's, and keeps the generic path.
    """
    from beanquery.query_compile import EvalBinaryOp, EvalFunction, EvalNode, EvalUnaryOp

    for frame in reversed(_traceback_frames(exc)):
        node = frame.f_locals.get("self")
        if not isinstance(node, EvalNode):
            continue
        if frame.f_code.co_name != "__call__" or not _in_beanquery(frame):
            return None
        scope = frame.f_locals
        if isinstance(node, EvalFunction) and isinstance(scope.get("args"), list):
            return _Failed(node, list(scope["args"]))
        if isinstance(node, EvalBinaryOp) and "left" in scope and "right" in scope:
            return _Failed(node, [scope["left"], scope["right"]])
        if isinstance(node, EvalUnaryOp) and "operand" in scope:
            return _Failed(node, [scope["operand"]])
        return None
    return None


def _operator_name(node: Any) -> str | None:
    """The syntax class a compiled operator stands for (`In`, `Add`), or None for a function."""
    from beanquery.query_compile import EvalBinaryOp, EvalUnaryOp

    if isinstance(node, EvalBinaryOp | EvalUnaryOp):
        return type(node).__name__.split("[", 1)[0]
    return None


def _operands(node: Any) -> list[Any]:
    """A compiled expression's operand nodes, in the order its values were computed."""
    from beanquery.query_compile import EvalBinaryOp, EvalFunction

    if isinstance(node, EvalFunction):
        return list(node.operands)
    if isinstance(node, EvalBinaryOp):
        return [node.left, node.right]
    return [node.operand]


def _parsed_operands(node: Any) -> list[Any]:
    from beanquery.parser import ast as bql

    if isinstance(node, bql.Function):
        return list(node.operands)
    if isinstance(node, bql.BinaryOp):
        return [node.left, node.right]
    return [node.operand]


#: Functions the compiler rewrites into others: `meta('x')` runs as `getitem(meta, 'x')`.
_REWRITTEN_FUNCTIONS = frozenset({"meta", "entry_meta", "any_meta", "has_account"})


def _likeness(compiled: Any, parsed: Any) -> int | None:
    """How many of a parsed expression's parts the compiled one shows, or None when they cannot be the same.

    The compiled expression keeps no link to the text it came from, so the
    statement is parsed again and each candidate compared with it: same
    function or operator, same columns, same literal values.
    """
    from beanquery.parser import ast as bql
    from beanquery.query_compile import EvalColumn, EvalConstant, EvalFunction

    operator_name = _operator_name(compiled)
    if operator_name is not None:
        if type(parsed).__name__ != operator_name:
            return None
    elif not (
        isinstance(compiled, EvalFunction)
        and isinstance(parsed, bql.Function)
        and parsed.fname == type(compiled).__name__
        and len(parsed.operands) == len(compiled.operands)
    ):
        return None
    score = 1
    for inner, written in zip(_operands(compiled), _parsed_operands(parsed), strict=True):
        if isinstance(written, bql.Constant):
            if isinstance(inner, EvalConstant) and inner.value != written.value:
                return None
            score += isinstance(inner, EvalConstant)
        elif isinstance(written, bql.Column):
            if isinstance(inner, EvalColumn) and type(inner).__name__ != written.name:
                return None
            score += isinstance(inner, EvalColumn)
        elif isinstance(written, bql.Function | bql.BinaryOp | bql.UnaryOp):
            # A folded constant or a rewritten call cannot be compared; anything else must match.
            nested = _likeness(inner, written)
            if nested is None and not (
                isinstance(inner, EvalConstant) or getattr(written, "fname", None) in _REWRITTEN_FUNCTIONS
            ):
                return None
            score += nested or 0
    return score


def _written_expression(statement: str, compiled: Any) -> Any | None:
    """The parsed expression, as the statement writes it, that a compiled one came from, or None."""
    from beanquery import parser
    from beanquery.parser import ast as bql

    try:
        parsed = parser.parse(statement)
    except Exception:  # noqa: BLE001 - a statement that does not parse again just goes unnamed
        return None
    best, best_score = None, 0
    for candidate in bql.walk(parsed):
        score = _likeness(compiled, candidate)
        if score is not None and score > best_score and _spelled(candidate) is not None:
            best, best_score = candidate, score
    return best


def _literal(value: Any) -> str | None:
    """A row's value as BQL writes it, or None for a value BQL has no literal for."""
    import datetime

    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, str):
        shown = value if len(value) <= 60 else value[:57] + "..."
        return f'"{shown}"' if "'" in shown and '"' not in shown else f"'{shown}'"
    if isinstance(value, int | Decimal):
        return str(value)
    if isinstance(value, datetime.date):
        return value.isoformat()
    return None


def _row_failure(exc: Exception, statement: str, node: Any, values: list[Any]) -> tuple[str, list[str]] | None:
    """The refusal and advice for a function or operator that failed on a row's values, or None.

    `splitcomp(account, ':', 2)` over `Assets:Bank`, `'USD' IN number`, or
    `maxwidth(account, 0)` failed the whole query with a Python class name,
    exit 1 and `validation`, though the query asked for each (w1/522). A
    value error, a missing index or key, or an arithmetic failure in a
    function is the query's; so is any failure of `IN`. A function's other
    failures, such as a `TypeError`, are not recognizably the query's.
    """
    import datetime

    from beanquery.query_compile import EvalConstant

    operator_name = _operator_name(node)
    if operator_name not in ("In", "NotIn") and not isinstance(exc, ValueError | LookupError | ArithmeticError):
        return None
    parsed = _written_expression(statement, node)
    written_operands = [_spelled(operand) for operand in _parsed_operands(parsed)] if parsed is not None else []
    name = type(node).__name__ if operator_name is None else operator_name
    written = _spelled(parsed) if parsed is not None else None
    if operator_name in ("In", "NotIn"):
        table = _recipe_table(_traceback_frames(exc), statement)
        membership = _membership_failure(node, values, written_operands, table, negated=operator_name == "NotIn")
        if membership is not None:
            return membership
    # A literal operand is in the text already; only what a row supplied needs showing.
    supplied = [not isinstance(operand, EvalConstant) for operand in _operands(node)]
    explained = _explained_function_failure(name, exc, values, written or name, written_operands, supplied)
    if explained is not None:
        return explained
    shown = [
        literal
        for value, from_row in zip(values, supplied, strict=False)
        if from_row and (literal := _literal(value)) is not None
    ]
    reason = "it divides by zero" if isinstance(exc, ZeroDivisionError) else str(exc) or "it cannot read that value"
    on = f" on {' and '.join(shown)}" if shown else ""
    advice = []
    if "out of range" in reason and any(isinstance(value, datetime.date) for value in values):
        advice.append("Date arithmetic must stay between 0001-01-01 and 9999-12-31.")
    elif operator_name is None and any(supplied):
        advice.append(f"Narrow the rows with WHERE so {name} sees only values it can read.")
    return f"{written or name} failed{on}: {reason}", advice


def _membership_failure(
    node: Any, values: list[Any], written: list[str | None], table: _RecipeTable, *, negated: bool
) -> tuple[str, list[str]] | None:
    """`IN` over a value that is not a set, a list, a subquery or text, named with its type."""
    from beanquery import types
    from beanquery.parser import ast as bql
    from beanquery.query_compile import OPERATORS

    right = values[1]
    if isinstance(right, str | set | frozenset | list | dict):
        return None
    dtype = node.right.dtype
    kind = _type_kind(type(right) if dtype is object or not isinstance(dtype, type) else dtype)
    operand = written[1] if len(written) == 2 and written[1] else None
    keyword = "NOT IN" if negated else "IN"
    if operand is None:
        named = kind
    else:
        named = operand if kind.lower() == operand.lower() else f"{operand} ({kind})"
    advice = []
    if "tags" in table.columns:
        advice.append(f"Test whether a set such as tags holds a value: 'grocery' {keyword} tags")
    if "account" in table.columns:
        advice.append(f"{'Or' if advice else 'Test'} each row of a subquery: account {keyword} {table.subquery}")
    if operand is not None and written[0] and types.function_lookup(OPERATORS, bql.Equal, [node.left, node.right]):
        equality = "!=" if negated else "="
        advice.append(
            f"{'Or compare' if advice else 'Compare'} one value with {equality}: {operand} {equality} {written[0]}"
        )
    return f"{keyword} needs a set, a list, a subquery or text on its right, not {named}", advice


def _explained_function_failure(
    name: str, exc: Exception, values: list[Any], written: str, operands: list[str | None], supplied: list[bool]
) -> tuple[str, list[str]] | None:
    """The reason and advice for a function failure common enough to word on its own, or None."""
    if name == "splitcomp" and isinstance(exc, IndexError) and len(values) == 3:
        text, delimiter, index = values
        count = len(text.split(delimiter))
        numbered = (
            f"only component {0 if index >= 0 else -1}"
            if count == 1
            else f"components {'0' if index >= 0 else -count} to {count - 1 if index >= 0 else -1}"
        )
        reason = f"{written} asks for component {index}, but {_literal(text)} has {numbered}"
        if not supplied[0]:
            return reason, []
        subject = operands[0] if operands else None
        pattern = _at_least_delimiters(delimiter, index if index >= 0 else -index - 1)
        if subject and pattern:
            return reason, [f"Narrow the rows to values with a component {index} first: WHERE {subject} ~ {pattern}"]
        return reason, [f"Narrow the rows with WHERE to values with a component {index} first."]
    if name == "maxwidth" and isinstance(exc, ValueError) and len(values) == 2:
        subject = operands[0] if operands and operands[0] else "account"
        return (
            f"{written} needs a width of 5 or more, not {values[1]}",
            [f"maxwidth cuts text at a word boundary to fit that width, ending it with [...]: maxwidth({subject}, 20)"],
        )
    if name == "parse_date" and isinstance(exc, ValueError) and len(values) == 2:
        text, form = values
        example = "parse_date's format takes strptime codes such as %Y, %m and %d: parse_date('05/01/2026', '%d/%m/%Y')"
        if "directive" in str(exc) or "stray %" in str(exc):
            return f"in {written}, {exc}", [example]
        advice = (
            ["Narrow the rows to text in that format first, or change the format to match it."] if supplied[0] else []
        )
        return f"{written} cannot read {_literal(text)} with the format {_literal(form)}", [*advice, example]
    if name == "date_bin" and isinstance(exc, ZeroDivisionError):
        return f"{written} needs a stride longer than zero", ["Bin by a stride such as '7 days' or '1 month'."]
    return None


#: What a regular expression reads as syntax, so a delimiter made of one is escaped.
_REGEX_SYNTAX = frozenset(".^$*+?{}[]\\|()")


def _at_least_delimiters(delimiter: str, count: int) -> str | None:
    """A quoted BQL pattern matching text with at least `count` delimiters, or None if it cannot be quoted."""
    if not delimiter:
        return None
    escaped = "".join(f"\\{char}" if char in _REGEX_SYNTAX else char for char in delimiter)
    if len(delimiter) == 1:
        inside = f"\\{delimiter}" if delimiter in "]\\^-" else delimiter
        pattern = f"^([^{inside}]*{escaped}){{{count}}}"
    else:
        pattern = f"^(.*?{escaped}){{{count}}}"
    if "'" not in pattern:
        return f"'{pattern}'"
    if '"' not in pattern:
        return f'"{pattern}"'
    return None


def _pattern_error(pattern: str, exc: re.error, statement: str, ledger_errors: list[str]) -> protocol.UsageError:
    where = f" at position {exc.pos}" if exc.pos is not None else ""
    return protocol.UsageError(
        f"Cannot run this BQL query: {pattern!r} is not a valid regular expression: {exc.msg}{where}.",
        details=[f"  {statement}", "Escape a literal (, [, * or + with a backslash, for example '\\(partial'."],
        ledger_errors=ledger_errors,
    )


_SET_COLUMNS_PLUS_ACCOUNTS = ("tags", "links", "accounts")

#: What `tags` and `links` each hold, and a member for the recipe that tests one.
_ENTRY_SETS = {"tags": ("tag", "grocery"), "links": ("link", "inv-1")}


#: `accounts` is a set per entry no function reads: joining its text is not
#: offered because `joinstr(accounts)` itself fails the function lookup (w5/760).
_ACCOUNTS_ADVICE = [
    "`accounts` holds a set per entry (every account it posts to), so BQL cannot hash it, "
    "and no BQL function reads a set.",
    "Select accounts without GROUP BY or an aggregate to see the sets; SELECT DISTINCT accounts lists each once.",
]


class _RecipeTable(NamedTuple):
    """The table a refused query reads, as the recipes a refusal prints name it.

    A recipe with no `FROM` reads postings: pasted for a query on
    `#transactions`, `SELECT joinstr(tags), count(*) GROUP BY joinstr(tags)`
    exited 0 with each transaction counted once per posting (w1/651).
    """

    #: What follows a recipe's targets: ` FROM #entries`, or nothing for postings.
    from_clause: str
    #: The columns an example may name.
    columns: Collection[str]

    @property
    def subquery(self) -> str:
        """The example subquery for `IN`, `ANY` and `ALL`: one with no `FROM` reads the outer query's table."""
        return f"(SELECT account{' FROM #postings' if self.from_clause else ''} WHERE number > 0)"


def _recipe_table(frames: list[Any], statement: str = "") -> _RecipeTable:
    """The table read by the SELECT that failed, the innermost one the traceback's frames were in.

    Beanquery's compiler holds the table it is reading, a nested SELECT's own
    or the one it inherits, and `execute_select` the compiled query with its
    table. A query over a subquery names that subquery.
    """
    from beanquery.compiler import Compiler
    from beanquery.parser import ast as bql
    from beanquery.query_compile import SubqueryTable
    from beanquery.sources.beancount import PostingsTable

    table = select = None
    for frame in reversed(frames):
        scope = frame.f_locals
        if frame.f_code.co_name == "execute_select" and _in_beanquery(frame):
            table = scope["query"].table
            select = _select_of(statement, scope["query"].c_targets)
            break
        if isinstance(scope.get("self"), Compiler):
            table = scope["self"].table
            nodes = (outer.f_locals.get("node") for outer in reversed(frames))
            select = next((node for node in nodes if isinstance(node, bql.Select)), None)
            break
    if isinstance(table, SubqueryTable):
        text = _spelled(getattr(select, "from_clause", None))
        return _RecipeTable(f" FROM ({text})" if text else " FROM (...)", table.columns)
    if table is None or table.name == PostingsTable.name:
        return _RecipeTable("", PostingsTable.columns)
    return _RecipeTable(f" FROM #{table.name}", table.columns)


def _set_column_advice(columns: list[str], table: _RecipeTable) -> list[str]:
    """The recipes for the unhashable columns a query names, one section per column kind."""
    advice: list[str] = []
    sets = [column for column in columns if column in _ENTRY_SETS and column in table.columns]
    if sets:
        advice.append("`tags` and `links` hold a whole set per entry, so BQL cannot hash them.")
    for column in sets:
        member, example = _ENTRY_SETS[column]
        shown = ", ".join(name for name in ("date", "narration") if name in table.columns) or column
        advice += [
            f"Distinct combinations: SELECT DISTINCT joinstr({column}){table.from_clause} — one row per combination, "
            f"its {column} in sorted order.",
            f"Counts per combination: SELECT joinstr({column}), count(*){table.from_clause} GROUP BY joinstr({column})",
            f"One {member} at a time: SELECT {shown}{table.from_clause} WHERE '{example}' IN {column}",
        ]
    if "accounts" in columns:
        advice += _ACCOUNTS_ADVICE
    return advice


def _grouped_columns(query_string: str) -> list[str]:
    """The columns this query groups by, for naming the set GROUP BY cannot hash."""
    try:
        from beanquery.parser import parse

        parsed = parse(query_string)
    except Exception:  # noqa: BLE001 - the query already failed; advice is best effort
        return []
    group_by = getattr(parsed, "group_by", None)
    # `GROUP BY 1` is an int and `GROUP BY root(account, 1)` a function node;
    # neither has a name, and reading one here replaced the real error with
    # this handler's own AttributeError (w5/177).
    targets = getattr(parsed, "targets", None) or []
    names = []
    for column in getattr(group_by, "columns", None) or []:
        # A position names its 1-based SELECT target: `GROUP BY 1` on
        # `accounts` still raised the raw `issubclass` TypeError (w5/313).
        if isinstance(column, int) and 0 < column <= len(targets):
            column = getattr(targets[column - 1], "expression", None)
        names.append(getattr(column, "name", None))
    return [name for name in names if isinstance(name, str)]


def _refuse_empty_window(
    query_string: str,
    ledger_errors: list[str],
    *,
    file: Path,
    stored_on: Any = None,
    stored_name: str | None = None,
) -> None:
    """Refuse a `FROM OPEN ON … CLOSE ON …` window that can hold no entries.

    `CLOSE ON D` is exclusive, so `OPEN ON D CLOSE ON D` spans zero days while
    the `--from-date D --to-date D` filters everywhere else in `bea` span one.
    Answering `(no rows)` reads as "that day is empty" rather than "you asked
    for no days", so say which it is and how to ask for the day.

    `stored_on` is a stored query's directive date, which Beanquery applies as
    the outer window's `CLOSE ON` when the query names none: a stored query
    opening on that date answered `(no rows)`, and one opening later failed
    over a CLOSE nobody wrote (w5/559). `stored_name` names it in the refusal,
    so `.run NAME` says which query failed and `.run *` can skip it by name
    (w5/746).
    """
    try:
        from beanquery.parser import ast, parse

        parsed = parse(query_string)
    except Exception:  # noqa: BLE001 - a dot command or a broken query; beanquery reports it
        return
    outer: Any = parsed.from_clause if isinstance(parsed, ast.Select) else None
    # Every dated window, not just the outer one: a subquery's `FROM OPEN ON D
    # CLOSE ON D` answered `(no rows)` just the same (w1/158).
    try:
        windows = [clause for clause in ast.walk(parsed) if isinstance(clause, ast.From)]
    except RecursionError:
        # A long chain of operators parses flat but walks one frame per
        # operator. The walk escaped here as a bare RecursionError, exit 1;
        # compiling the chain overruns the stack the same way, and the run
        # names the nesting as a usage error (w3-routine/690).
        return
    for clause in windows:
        if stored_on is not None and clause is outer and not clause.close:
            _refuse_window(clause.open, stored_on, ledger_errors, file=file, stored=True, stored_name=stored_name)
        elif stored_on is not None and clause is outer and clause.close is True:
            # A bare CLOSE beside the directive date: the "drop CLOSE"
            # advice below would point at the end of the ledger, which a
            # stored query's window never reaches (w5/746).
            _refuse_window(
                clause.open,
                True,
                ledger_errors,
                file=file,
                stored=True,
                stored_on=stored_on,
                stored_name=stored_name,
            )
        else:
            _refuse_window(clause.open, clause.close, ledger_errors, file=file)


def _refuse_window(
    begin: Any,
    end: Any,
    ledger_errors: list[str],
    *,
    file: Path,
    stored: bool = False,
    stored_on: Any = None,
    stored_name: str | None = None,
) -> None:
    """Refuse one `OPEN ON begin CLOSE ON end` window that spans no days, or has no end date.

    `stored` says `end` is a stored query's directive date rather than a
    `CLOSE ON` in its text, so the remedy is that date or an explicit close.
    """
    from datetime import date, timedelta

    from bea_engine.ledger.text import bea_command

    who = f'Stored query "{stored_name}"' if stored_name else "This stored query"
    # A bare `CLOSE` is `True`, not a date, and closes at the end of the ledger.
    # Beside a dated `OPEN` Beanquery orders the two as dates and escapes with
    # a raw TypeError, which read as a ledger failure (exit 1) (w5/177).
    if isinstance(begin, date) and end is True:
        if stored:
            raise protocol.UsageError(
                f"{who} cannot run OPEN ON {begin} with a bare CLOSE: Beanquery needs the closing date here.",
                details=[
                    "Add the date: CLOSE ON YYYY-MM-DD is exclusive, so name the day after the last one you want.",
                    f"Or drop CLOSE — but the window then closes at the query directive's date, {stored_on}. "
                    "To keep later entries, use CLOSE ON <date> or re-date the "
                    "directive after the last day it should cover.",
                ],
                ledger_errors=ledger_errors,
            )
        raise protocol.UsageError(
            f"BQL cannot run OPEN ON {begin} with a bare CLOSE: Beanquery needs the closing date here.",
            details=[
                "Add the date: CLOSE ON YYYY-MM-DD is exclusive, so name the day after the last one you want.",
                f"Or drop CLOSE: FROM OPEN ON {begin} alone already runs to the end of the ledger.",
            ],
            ledger_errors=ledger_errors,
        )
    if not isinstance(begin, date) or not isinstance(end, date) or begin < end:
        return
    if stored:
        where = "on that same day" if begin == end else f"after it, on {begin}"
        raise protocol.EmptyStoredWindow(
            f"{who}'s window covers no days: its query directive's date, {end}, closes the window "
            f"(exclusive), and OPEN ON starts {where}.",
            details=[
                f"Add CLOSE ON {begin + timedelta(days=1)} or later to the query, or re-date its query directive "
                "after the last day it should cover."
            ],
            ledger_errors=ledger_errors,
        )
    if begin == end:
        message = (
            f"This BQL window covers no days: CLOSE ON {end} is exclusive, so it ends where OPEN ON {begin} starts."
        )
        details = [
            f"Use CLOSE ON {end + timedelta(days=1)} to cover {begin}.",
            f"Or run: {bea_command(file)} list transaction --from-date {begin} --to-date {begin}"
            " — those dates are inclusive.",
        ]
    else:
        message = f"This BQL window covers no days: OPEN ON {begin} starts after the exclusive CLOSE ON {end}."
        details = [f"Did you mean OPEN ON {end} CLOSE ON {begin + timedelta(days=1)}?"]
    raise protocol.UsageError(message, details=details, ledger_errors=ledger_errors)


def _parse_literal_error(exc: BaseException) -> str | None:
    """The literal kind (`date`, ...) a ValueError came from, if beanquery's parser raised it."""
    import traceback

    for frame in reversed(traceback.extract_tb(exc.__traceback__)):
        where = Path(frame.filename).parent
        if where.name == "parser" and where.parent.name == "beanquery":
            return frame.name if frame.name in {"date", "decimal", "integer"} else "literal"
    return None


#: How a refusal opens in full; under upstream's `error:` at the prompt it is dropped.
_CANNOT_RUN = "Cannot run this BQL query: "


def _usage_error(
    exc: Exception, query_string: str, conn: Any, ledger_errors: list[str], *, at_prompt: bool = False
) -> protocol.UsageError:
    """Point at the offending token, and name the columns that do exist.

    Beanquery reports 'syntax error' with a byte offset and nothing else, which
    for a long query says only that one of its characters is wrong. `at_prompt`
    leaves the caret to upstream's rendering and names commands as typed there.
    """
    if "non-hashable" in str(exc) and (grouped := _explicit_ungroupable(exc)) is not None:
        return _group_error(grouped, _recipe_table(_traceback_frames(exc)), ledger_errors, implicit=False)
    frames = _traceback_frames(exc)
    message, advice = _explained_refusal(str(exc), frames) or (_as_written(str(exc), frames), [])
    details = []
    position = getattr(getattr(exc, "parseinfo", None), "pos", None)
    if not at_prompt and isinstance(position, int) and 0 <= position <= len(query_string):
        details.extend(_caret_lines(query_string, position))
    details.extend(_column_suggestions(str(exc), conn))
    details.extend(advice)
    if _names_something_missing(exc):
        # Outside the prompt, not the interactive shell: under `--json` or without a terminal `bea query`
        # with no argument is itself a usage error, and `.tables` runs one-shot (w5/198).
        tables = ".tables" if at_prompt else f"{_REMEDY.get()()} .tables"
        details.append(f"Run {tables} to list what you can query.")
    return protocol.UsageError(f"{_CANNOT_RUN}{message}.", details=details, ledger_errors=ledger_errors)


def _traceback_frames(exc: BaseException) -> list[Any]:
    """The frames an exception passed through, outermost first: the last is the one that raised it."""
    frames: list[Any] = []
    tb = exc.__traceback__
    while tb is not None:
        frames.append(tb.tb_frame)
        tb = tb.tb_next
    return frames


def _in_beanquery(frame: Any) -> bool:
    return "beanquery" in Path(frame.f_code.co_filename).parts


def _names_something_missing(exc: Exception) -> bool:
    """Whether listing the tables can help: a name the query uses does not exist, or the parser could not read it.

    Every other refusal is about a query whose names all exist, such as an
    ungrouped ORDER BY column, and the hint sent its reader off to list
    tables that were never the problem (w1/521).
    """
    from beanquery.compiler import CompilationError

    if not isinstance(exc, CompilationError):
        return True
    return re.search(r"not found in table|does not exist|has no attribute", str(exc)) is not None


def _as_written(message: str, frames: list[Any]) -> str:
    """Beanquery's message with each syntax tree or Python class it formats spelled in BQL's terms.

    A refusal formats the node or the type it holds, so `PIVOT BY column
    Column(name='x')` or `<class 'decimal.Decimal'>` reached the user (w1/521).
    The frame that formatted it still holds the node, whose text is the
    query's own, and the type, which reads as a refusal names a column's type.
    """
    from beanquery.parser import ast as bql

    for frame in reversed(frames):
        if not _in_beanquery(frame):
            continue
        for value in frame.f_locals.values():
            if isinstance(value, bql.Node) and (text := _spelled(value)) is not None:
                message = message.replace(repr(value), text)
            elif isinstance(value, type) and str(value) in message:
                message = message.replace(str(value), _type_kind(value))
    return message


def _spelled(node: Any) -> str | None:
    """A parsed BQL expression as the query writes it; a position is its number."""
    if isinstance(node, int) and not isinstance(node, bool):
        return str(node)
    text = getattr(node, "text", None)
    return text.strip() if isinstance(text, str) and text.strip() else None


def _explained_refusal(message: str, frames: list[Any]) -> tuple[str, list[str]] | None:
    """The refusal, and what to write instead, for a compile error Beanquery words in its internals.

    Its wording names a hidden ORDER BY target `"None"`, a GROUP BY entry by
    its syntax tree, and an ANY operand by its Python class (w1/521). The
    frame that raised holds what the query wrote, so each is named that way.
    ANY and ALL compile through bea's `_any_or_all` (w1/524).
    """
    if not frames:
        return None
    raised, scope = frames[-1].f_code, frames[-1].f_locals
    if raised is _any_or_all.__code__ and message.startswith("not a list or set"):
        return _any_operand_refusal(scope, _recipe_table(frames))
    if not _in_beanquery(frames[-1]):
        return None
    if raised.co_name == "_select" and "targets are missing" in message:
        return _ungrouped_refusal(scope, _recipe_table(frames))
    if raised.co_name == "_compile_group_by" and "GROUP-BY expressions may not" in message:
        select = frames[-2].f_locals.get("node") if len(frames) > 1 else None
        return _aggregate_grouped_refusal(scope, select)
    return None


def _ungrouped_refusal(scope: Mapping[str, Any], table: _RecipeTable) -> tuple[str, list[str]] | None:
    """A query that groups or aggregates, selecting or ordering by what it does not group by.

    An ORDER BY expression no SELECT target names is compiled as a hidden
    target, whose name is None, and Beanquery's refusal printed that name.
    `order_spec` pairs each ORDER BY entry with its target, which finds it.

    `GROUP BY` reads a leading integer as a target's position, so a target
    written `2`, `1.5`, `2026-01-01` or `2 * number` is grouped by its own
    position instead, which BQL accepts for every SELECT target (w1/620).
    A column BQL cannot hash is grouped by its text, in SELECT and ORDER BY
    too, and one with no text, such as a directive, gets only the aggregate
    (w1/647).
    """
    select, targets = scope.get("node"), scope.get("c_targets") or []
    grouped = list(scope.get("group_indexes") or [])
    order = list(scope.get("order_spec") or [])
    missing = sorted(set(scope.get("non_aggregate_indexes") or ()) - set(grouped))
    order_by = [_spelled(spec.column) for spec in getattr(select, "order_by", None) or []]
    if not missing or len(order) != len(order_by) or any(index >= len(targets) for index in missing):
        return None
    names: dict[int, str] = {}
    for index in [*grouped, *missing]:
        name = _grouped_spelling(select, grouped, index) or targets[index].name
        name = name or next((entry for entry, (at, _) in zip(order_by, order, strict=True) if at == index), None)
        if name is None:
            return None
        names[index] = name
    visible = [index for index in missing if targets[index].name is not None]
    selected = list(dict.fromkeys(names[index] for index in visible))
    ordered = list(dict.fromkeys(names[index] for index in missing if index not in visible))

    def ordering(spellings: Mapping[int, str]) -> str:
        """The ORDER BY clause with these targets respelled, or nothing when it names none of them."""
        entries = [
            (spellings.get(index, entry) if not str(entry).isdecimal() else entry, descending)
            for entry, (index, descending) in zip(order_by, order, strict=True)
        ]
        if [entry for entry, _ in entries] == order_by:
            return ""
        return " ORDER BY " + ", ".join(f"{entry} DESC" if descending else f"{entry}" for entry, descending in entries)

    clauses = [f"selects {_listed(selected)}"] if selected else []
    if ordered:
        clauses.append(f"orders by {_listed(ordered)}")
    refusal = f"it {' and '.join(clauses)}, which it does not group by"
    advice = ["A query that groups or aggregates can select and order by only what it groups by, or an aggregate."]
    # The parameterized set behind `accounts`: no aggregate reads it either.
    unread = list(
        dict.fromkeys(names[index] for index in missing if not hasattr(targets[index].c_expr.dtype, "__mro__"))
    )
    if unread:
        advice.append(f"No BQL function reads the set in {_listed(unread)}: leave it out, or drop the grouping.")
        return refusal, advice

    group_by = getattr(select, "group_by", None)
    keys = {index: _groupable(name, targets[index].c_expr.dtype) for index, name in names.items()}
    if None not in keys.values():
        texts = {index: str(key) for index, key in keys.items() if key != names[index]}
        # `GROUP BY` lists what the query wrote there, or what it groups by implicitly.
        written = [] if group_by is None else [str(_spelled(column)) for column in group_by.columns]
        listed = [
            str(index + 1) if index in visible + grouped and re.match(r"[0-9]", names[index]) else str(keys[index])
            for index in (grouped if group_by is None else []) + visible + [at for at in missing if at not in visible]
        ]
        having = _spelled(getattr(group_by, "having", None))
        clause = "GROUP BY " + ", ".join(dict.fromkeys(written + listed)) + (f" HAVING {having}" if having else "")
        reselected = dict.fromkeys(text for index, text in texts.items() if targets[index].name is not None)
        if reselected:
            clause = f"SELECT {', '.join(reselected)}, ...{table.from_clause} {clause}"
        several = len(dict.fromkeys(listed[-len(missing) :])) > 1
        by_text = list(dict.fromkeys(names[index] for index in texts))
        if set(texts) == set(missing):
            lead = f"Group by {'their' if several else 'its'} text as well"
        else:
            lead = f"Group by {'them' if several else 'it'} as well"
            if by_text:
                lead += f", {_listed(by_text)} by {'their' if len(by_text) > 1 else 'its'} text"
        advice.append(f"{lead}: {clause}{ordering(texts)}")

    def instead(verb: str, columns: list[str], recipe: str) -> None:
        them = "them" if len(columns) > 1 else "it"
        line = f"{verb} an aggregate of {them} instead: {recipe}"
        advice.append(f"Or {line}" if len(advice) > 1 else line[0].upper() + line[1:])

    if selected:
        # An ORDER BY that names a selected column takes the same aggregate.
        reordered = ordering({index: f"max({names[index]})" for index in visible})
        recipe = ", ".join(f"max({name})" for name in selected)
        instead("select", selected, f"SELECT {recipe}, ...{table.from_clause}{reordered}" if reordered else recipe)
    if ordered:
        instead("order by", ordered, ordering({index: f"max({names[index]})" for index in missing}).strip())
    return refusal, advice


def _aggregate_grouped_refusal(scope: Mapping[str, Any], select: Any) -> tuple[str, list[str]] | None:
    """A GROUP BY entry that is an aggregate, written out or reached through an alias or a position.

    Beanquery named the entry by its syntax tree, or an alias and a position
    by themselves; both are named here by the aggregate they stand for.
    """
    column, index = scope.get("column"), scope.get("index")
    grouped = list(scope.get("group_indexes") or [])
    spelled = _grouped_spelling(select, grouped, index) if isinstance(index, int) else None
    spelled = spelled or _spelled(column)
    columns = list(getattr(getattr(select, "group_by", None), "columns", None) or [])
    if spelled is None or not columns:
        return None
    # Each entry before the failing one resolved to a target, recorded in
    # `group_indexes`; the failing one only once it was found to be one.
    failing = len(grouped) - (1 if isinstance(index, int) else 0)
    targets = scope.get("c_targets") or []
    kept = [
        _spelled(entry)
        for at, entry in enumerate(columns)
        if at != failing and (at < failing or not _aggregates(entry, targets))
    ]
    known = [entry for entry in kept if isinstance(entry, str)]
    advice = ["GROUP BY lists the columns rows are grouped on; an aggregate is computed once for each group."]
    if not kept:
        advice.append("Leave GROUP BY out, or list the columns to group rows on instead.")
    elif len(known) == len(kept):
        having = _spelled(getattr(select.group_by, "having", None))
        clause = ", ".join(known) + (f" HAVING {having}" if having else "")
        advice.append(f"Group by the other columns only: GROUP BY {clause}")
    return f"GROUP BY cannot list {spelled}, an aggregate", advice


def _aggregates(entry: Any, targets: Sequence[Any]) -> bool:
    """Whether a GROUP BY entry names an aggregate: by position, by a target's name, or by calling one."""
    from beanquery.parser import ast as bql
    from beanquery.query_compile import FUNCTIONS, EvalAggregator

    if isinstance(entry, int):
        return 0 < entry <= len(targets) and bool(targets[entry - 1].is_aggregate)
    named = {target.name: target for target in targets if target.name is not None}
    if isinstance(entry, bql.Column) and entry.name in named:
        return bool(named[entry.name].is_aggregate)
    return any(
        isinstance(node, bql.Function)
        and any(isinstance(cls, type) and issubclass(cls, EvalAggregator) for cls in FUNCTIONS.get(node.fname, ()))
        for node in bql.walk(entry)
    )


def _any_operand_refusal(scope: Mapping[str, Any], table: _RecipeTable) -> tuple[str, list[str]] | None:
    """ANY or ALL over a value that is not a set, a list or a subquery, named with its type."""
    node, dtype = scope.get("node"), scope.get("right_dtype")
    operand = _spelled(getattr(node, "right", None))
    if operand is None or not isinstance(dtype, type):
        return None
    keyword = "ALL" if type(node).__name__ == "All" else "ANY"
    advice = []
    if "account" in table.columns:
        advice.append(f"Compare with each row of a subquery instead: account = {keyword}{table.subquery}")
    if keyword == "ANY" and "tags" in table.columns:
        test = "Or test" if advice else "Test"
        advice.append(f"{test} whether a set such as tags holds a value with IN: 'grocery' IN tags")
    kind = _type_kind(dtype)
    named = operand if kind.lower() == operand.lower() else f"{operand} ({kind})"
    return f"{keyword} needs a set, a list or a subquery, not {named}", advice


def _listed(names: list[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def _display_width(text: str) -> int:
    """How many terminal columns this text occupies, as the frontend's tables count them.

    The frontend's `display_width` cannot be imported across the engine
    boundary, so the rule is repeated here: East Asian Wide or Fullwidth
    takes two columns, a combining mark, format character or emoji modifier
    takes none, and the soft hyphen keeps its cell (w5/726).
    """
    return sum(_columns(character) for character in text)


def _columns(character: str) -> int:
    if character == "\u00ad":
        return 1
    if unicodedata.combining(character) or unicodedata.category(character) in {"Mn", "Me", "Cf"}:
        return 0
    if "\U0001f3fb" <= character <= "\U0001f3ff":
        return 0
    return 2 if unicodedata.east_asian_width(character) in "WF" else 1


def _caret_lines(statement: str, position: int) -> list[str]:
    """The statement a line per detail, with a caret under the character at `position`.

    The parser's offset is absolute, so for a query spanning lines it has to
    become a column of the line it falls on; indented by the whole offset the
    caret sat alone, far to the right of every line shown. A tab is shown as
    one space so the caret's column is the token's. The indent counts display
    columns, not characters, so a wide character before the token does not
    pull the caret left (w5/726).
    """
    lines = statement.splitlines(keepends=True) or [""]
    details = []
    start = 0
    for index, raw in enumerate(lines):
        text = raw.rstrip("\r\n").replace("\t", " ")
        details.append(f"  {text}")
        end = start + len(raw)
        if start <= position and (position < end or index == len(lines) - 1):
            prefix = text[: max(0, min(position - start, len(text)))]
            details.append(f"  {' ' * _display_width(prefix)}^")
        start = end
    return details


def _column_suggestions(message: str, conn: Any) -> list[str]:
    """Close matches for an unknown column, read from the table it was sought in."""
    match = re.search(r'column "([^"]+)" not found in table "([^"]+)"', message)
    if not match:
        return []
    unknown, table_name = match.groups()
    table = conn.tables.get(table_name)
    names = sorted(getattr(table, "columns", None) or ())
    if not names:
        return []
    close = difflib.get_close_matches(unknown, names, n=3, cutoff=0.6)
    if close:
        return [f"Did you mean {', '.join(close)}?"]
    return [f"Columns in {table_name}: {', '.join(names)}."]


def columns(description: Any) -> list[dict[str, str]]:
    """Name and declared type of each result column, so a caller can parse the rows."""
    if not description:
        return []
    return [{"name": column.name, "type": _type_name(column)} for column in description]


def _type_name(column: Any) -> str:
    datatype = getattr(column, "datatype", None)
    return getattr(datatype, "__name__", None) or str(datatype)


_PLUGIN_FAILURE = re.compile(r'^Error (importing|applying plugin) "([^"]+)":\s*(.*)$', re.DOTALL)
_TXN_LOCATION = re.compile(r"Transaction\(meta=\{'filename': '([^']*)', 'lineno': (\d+)")


def plugin_failure(error: Any) -> tuple[bool, str] | None:
    """`(while_running, plugin name)` for a plugin that could not be imported or raised; else None."""
    message = getattr(error, "message", error)
    match = _PLUGIN_FAILURE.match(message) if isinstance(message, str) else None
    return (match[1] == "applying plugin", match[2]) if match is not None else None


def is_plugin_failure(error: Any) -> bool:
    """Whether a loader error is a plugin that could not be imported or raised while running."""
    return plugin_failure(error) is not None


def format_errors(errors: Iterable[Any], ledger_file: Path | str | None = None) -> list[str]:
    """Each of a load's errors as `format_error` words it, every include error at its own include.

    Beancount reports one `<load>:0` error per include that loads a file
    again or matches nothing, every one with the same text, so worded one at
    a time they all named the first such include (w1/395). A misdated
    document file of one name in two account folders is two such errors too.
    An included file that refuses a root the root file renames is told so
    after its first such error (`default_root_errors`, w1/600).
    """
    from bea_engine.ledger.text import default_roots_hint

    listed = list(errors)
    worded = [
        format_error(error, ledger_file, occurrence)
        for error, occurrence in zip(listed, unlocated_occurrences(listed), strict=True)
    ]
    for index, (source, renamed) in default_root_errors(listed, ledger_file).items():
        worded[index] += f". {default_roots_hint(source, renamed)}"
    return worded


_INVALID_ACCOUNT = "Invalid account name: "


def default_root_errors(errors: Sequence[Any], ledger_file: Path | str | None) -> dict[int, tuple[str, list[str]]]:
    """`{index: (file, option lines)}` for each included file's first error under a root the root file renames.

    Beancount applies `option "name_*"` per file, so an include that does not
    repeat the root's `option "name_assets" "Activa"` refuses `Activa:Bank`
    with a bare `Invalid account name`, which reads as contradicting the
    ledger. Only `--into` writes said why (w5/462); every read, `check` and
    `init --existing` now do too (w1/600). One per file: the remedy is the
    same lines at its top, however many of its accounts are refused.
    """
    from bea_engine.ledger.text import default_roots_cause, root_names_of

    if ledger_file is None:
        return {}
    root = Path(ledger_file)
    roots: tuple[str, ...] | None = None
    found: dict[int, tuple[str, list[str]]] = {}
    hinted: set[str] = set()
    for index, error in enumerate(errors):
        message = getattr(error, "message", None)
        source = (getattr(error, "source", None) or {}).get("filename")
        if not isinstance(message, str) or not message.startswith(_INVALID_ACCOUNT) or not isinstance(source, str):
            continue
        if source in hinted:
            continue
        if roots is None:
            # The root's own options, read once: the loader keeps no include's.
            roots = root_names_of(root)
        account = unicodedata.normalize("NFC", message.removeprefix(_INVALID_ACCOUNT))
        renamed = default_roots_cause(account, roots)
        if renamed and not same_file(Path(source), root):
            hinted.add(source)
            found[index] = (source, renamed)
    return found


def unlocated_occurrences(errors: Sequence[Any]) -> list[tuple[int, int] | None]:
    """For each error, `(k, n)` when it is the k-th of `n` line-0 errors with its text, else None.

    That is what tells `include_error` which include an error stands for, and
    `documents_error` which file or `option "documents"` line.
    """
    from collections import Counter

    keys = [
        str(error.message) if is_unlocated_include(error) or _is_unlocated_document(error) else None for error in errors
    ]
    totals = Counter(key for key in keys if key is not None)
    seen: Counter[str] = Counter()
    occurrences: list[tuple[int, int] | None] = []
    for key in keys:
        if key is None:
            occurrences.append(None)
            continue
        occurrences.append((seen[key], totals[key]))
        seen[key] += 1
    return occurrences


def format_error(error: Any, ledger_file: Path | str | None = None, occurrence: tuple[int, int] | None = None) -> str:
    """One loader error as `file:line: message` — the frontend's detail line.

    Four loader messages arrive as internal Python artifacts and are rewritten
    here, the one boundary where error objects become display strings: plugin
    failures embed a full traceback with a `<load>:0` location, an include
    that matches nothing (w1/269) or loads a file twice (w1/273) is reported
    at `<load>:0` too, a `pushtag` or `pushmeta` never closed at line 0 of
    its file (w1/345), and duplicate
    reports embed two whole `Transaction(...)` reprs. Anything unrecognized
    keeps its legacy rendering rather than losing information. `occurrence`
    places one of several identical include errors (see `include_error`);
    `format_errors` supplies it for a whole load. A missing
    `option "documents"` folder, a misdated file in one (both at line 0 of
    the root), and a `check_closing` assertion (at `<check_closing>:0`) are
    named at the line behind them too (w1/459). A zero divisor whose result
    feeds more arithmetic is named as one (w1/489, `dropped_zero_divisor`),
    and a `document` missing only for the `\\` in its path is told the path's
    `/` spelling (w1/589, `backslash_document`).
    """
    source = getattr(error, "source", None) or {}
    message = getattr(error, "message", error)
    if isinstance(message, str):
        plugin = _plugin_message(message, ledger_file, source)
        if plugin is not None:
            return plugin
        duplicate = duplicate_message(error, message)
        if duplicate is not None:
            return duplicate
        divisor = dropped_zero_divisor(error)
        if divisor is not None:
            return divisor
        located = (
            include_error(error, ledger_file, occurrence=occurrence)
            or unclosed_push(error)
            or documents_error(error, occurrence)
            or closing_assertion(error, ledger_file)
            or backslash_document(error)
        )
        if located is not None:
            return f"{located[0]}:{located[1]}: {located[2]}"
        message = _booking_message(error, message)
    return f"{source.get('filename', '<ledger>')}:{source.get('lineno', 0)}: {message}"


def backslash_document(error: Any) -> tuple[str, int, str] | None:
    """A `document` file missing only because of the `\\` in its path, as `(file, line, message)` (w1/589).

    Beancount joins the path to its file's folder with `os.path` and says
    `File does not exist` with the path it built, which hides the `\\` the
    line was written with: `"statements\\\\jan.pdf"` names a file only on
    Windows, and a single `\\` is an escape everywhere. When the `/`
    spelling names a file, the message gives that spelling, as an include's
    does (`backslash_reading`).
    """
    from beancount.core.data import Document

    from bea_engine.include_glob import backslash_reading, portable_path
    from bea_engine.ledger.text import written_document_path

    entry, message = getattr(error, "entry", None), getattr(error, "message", None)
    if not isinstance(entry, Document) or not isinstance(message, str) or not message.startswith("File does not"):
        return None
    filename, line = entry.meta.get("filename"), entry.meta.get("lineno")
    if not isinstance(filename, str) or not isinstance(line, int):
        return None
    lines = _source_lines(filename)
    written = written_document_path(lines[line - 1]) if 0 < line <= len(lines) else None
    if written is None or (reading := backslash_reading(written)) is None:
        return None
    portable = portable_path(written)
    named = os.path.normpath(os.path.join(os.path.dirname(filename), portable))
    if not os.path.isfile(named):
        return None
    quoted = portable.replace('"', '\\"')
    return (
        filename,
        line,
        f'{message}. This line writes "{written}": {reading}. Write it as "{quoted}" to name {named} on every system.',
    )


def _source_lines(path: str) -> list[bytes]:
    """`path`'s lines as the lexer numbers them, without a byte-order mark; none for a file that cannot be read."""
    try:
        stat_result = os.stat(path)
    except OSError:
        return []
    return _source_lines_cached(path, stat_result.st_mtime_ns, stat_result.st_size)


@lru_cache(maxsize=8)
def _source_lines_cached(path: str, _mtime_ns: int, _size: int) -> list[bytes]:
    """`_source_lines`, once per version of the file: a load can miss many documents."""
    from bea_engine.compat import UTF8_BOM
    from bea_engine.ledger.text import lexer_lines

    try:
        return lexer_lines(Path(path).read_bytes().removeprefix(UTF8_BOM))
    except OSError:
        return []


#: What Beancount's parser records when a zero divisor's result feeds more
#: arithmetic, as in `(30/0)*2`: CPython's complaint, not a division error.
_DECIMAL_SYSTEM_ERROR = "SystemError: <class 'decimal.Decimal'> returned a result with an exception set"


def dropped_zero_divisor(error: Any) -> str | None:
    """`FILE:LINE: …` naming the zero divisor a parser error stands for, else None (w1/489).

    A bare zero divisor crashes Beancount's parser (w1/354). One whose result
    feeds more arithmetic, like `(30/0)*2` or `(1/0)+1`, does not: the
    parser records CPython's `SystemError` at that line and drops the entry
    holding it, and upstream's bean-check prints exactly that. It is reworded
    only when that line of that file divides by zero by the scan `bea format`
    refuses it with, so any other `SystemError` keeps its own text.
    """
    if getattr(error, "message", None) != _DECIMAL_SYSTEM_ERROR:
        return None
    source = getattr(error, "source", None) or {}
    filename, lineno = source.get("filename"), source.get("lineno")
    if not isinstance(filename, str) or not isinstance(lineno, int):
        return None
    from bea_engine.amounts import divides_by_zero_at

    try:
        # From bytes, as the lexer counts lines: `read_text` would turn a lone `\r` into one.
        text = Path(filename).read_bytes().decode("utf-8-sig", errors="replace")
    except OSError:
        return None
    if not divides_by_zero_at(text, lineno):
        return None
    return (
        f"{filename}:{lineno}: Division by zero in an amount expression; Beancount drops the entry "
        "that holds it, so fix that amount and re-run."
    )


_NO_LOT = re.compile(
    r"No position matches \"Posting\(account='(?P<account>[^']*)', units=(?P<units>[^,]+), .*\" "
    r"against balance (?P<held>.*)\Z",
    re.DOTALL,
)
_POSTING_LINE = re.compile(r"meta=\{[^}]*'lineno': (?P<lineno>\d+)")
_BALANCE_CURRENCY = re.compile(r"Invalid currency '(?P<currency>[^']*)' for Balance directive: ?\Z")
_NEGATIVE_COST = re.compile(
    r"Cost is negative: \"Cost\(number=Decimal\('(?P<number>[^']*)'\), currency='(?P<currency>[^']*)'"
)


_PARSER_REPRS = (
    (re.compile(r"(Duplicate cost: ')(?P<value>CompoundAmount\(.*\))('\.)\Z", re.DOTALL), "cost"),
    (
        re.compile(r"(Duplicate (?:metadata field on entry|posting metadata field): )(?P<value>KeyValue\(.*\))\Z"),
        "meta",
    ),
    (re.compile(r"(Tags or links not allowed after first Posting: )(?P<value>TagsLinks\(.*\))\Z"), "tags"),
    (re.compile(r"(Too many strings on transaction description: )(?P<value>\[.*\])\Z"), "strings"),
)


#: How a stray comma refusal begins, so a caller can add where the rest belongs.
STRAY_COMMA = "Unexpected ','"

#: A number in typed amount text with the sign typed before it, which
#: Beancount's lexer reads as a token of its own and leaves out of the number
#: it quotes. A sign after a name character, a point or a `)` is no sign: it
#: belongs to a name or subtracts.
_SIGNED_NUMBER = re.compile(r"(?:(?<![\w.)])[+\-\u2212])?[0-9][0-9.,]*")


def _typed_number(number: str, text: str) -> str:
    """`number`, as the lexer quotes it, with the sign typed before it in `text` (w1/413).

    The refusal of `-1250,50` quoted `'1250,50'`, as if the minus had not
    been typed.
    """
    for found in _SIGNED_NUMBER.finditer(text):
        typed = found[0].rstrip(",")
        if typed.lstrip("+-\u2212") == number:
            return typed
    return number


#: The lexer's refusal of a number token holding a comma that is not grouping.
_COMMA_NUMBER_FORMAT = re.compile(r"(?:ValueError: )?Invalid number format: '([^']*,[^']*)'")
#: The digits of a number as typed beside a currency sign, without the sign,
#: spaces or group separators included (`€1 250,50`, w1/607).
_DIGITS_TYPED = re.compile(r"[0-9.,][0-9.,\u0020\u00a0\u202f\u2009'\u2019]*[0-9]|[0-9]")


def _decimal_comma_numbers(text: str) -> Iterator[str]:
    """Each number in `text`, with its sign, whose comma does not group in threes."""
    for found in _SIGNED_NUMBER.finditer(text):
        number = found[0].rstrip(",")
        if "," in number and not re.fullmatch(r"[+\-\u2212]?[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]*)?", number):
            yield number


def _decimal_comma_number(text: str) -> str | None:
    """The first number in `text`, with its sign, whose comma does not group in threes, or None."""
    return next(_decimal_comma_numbers(text), None)


def _comma_refused(message: str, text: str) -> str | None:
    """The number in `text` a parser `message` refuses for its comma, or None."""
    lexed = _COMMA_NUMBER_FORMAT.fullmatch(message)
    if lexed is not None:
        return lexed[1]
    return _decimal_comma_number(text) if "unexpected COMMA" in message else None


def _unexpected_comma_message(text: str) -> str | None:
    """Name the comma the parser stopped at in one amount or posting `text`.

    `1.234,56` never lexes as one number, so the parser cannot quote it; a
    number beside a comma that is not grouping in threes is the amount
    (w5/722). A correctly grouped `1,000.00` is not: the comma it stopped at
    is a later one, after the amount, and the decimal-comma advice sent the
    user to a second refusal (w1/370). Commas inside a cost's braces are its
    own separators.
    """
    from bea_engine.amounts import decimal_comma_refusal

    number = _decimal_comma_number(text)
    if number is not None:
        return decimal_comma_refusal(number, number)
    numbers = [(found.start(), found[0].rstrip(",")) for found in _SIGNED_NUMBER.finditer(text)]
    grouping = {start + offset for start, number in numbers for offset in range(len(number))}
    depth = 0
    for index, character in enumerate(text):
        if character in "{}":
            depth = max(depth + (1 if character == "{" else -1), 0)
        elif character == "," and depth == 0 and index not in grouping:
            before = text[:index].strip()
            return f"{STRAY_COMMA} after {before!r}; the text from the comma on is not part of it." if before else None
    return None


def _split_decimal_comma_message(message: str, text: str) -> str | None:
    """The decimal-comma refusal of a number the lexer split at a point: `{1.234,50 EUR}`, `1.234.567,50`.

    Beancount lexes `1.234,50` as `1.234`, `,` and `50`. Inside a cost the
    comma is the cost's own separator, so the grammar refused `Duplicate cost:
    '50 EUR'`, a cost nobody typed, and `1.234.567,50` stopped the lexer at
    `.567,50`, relayed as a bare `Invalid token` (w1/606). Only a number whose
    comma can be nothing but a decimal comma is named: one in a cost's braces
    for the first, the one holding the refused token for the second.
    """
    from bea_engine.amounts import decimal_comma_reading, decimal_comma_refusal

    refused = _INVALID_TOKEN.fullmatch(message)
    if refused is not None:
        split = re.match(r"\.[0-9.]*,[0-9]+", refused["token"])
        lexed = "" if split is None else split[0]
        numbers = [number for number in _decimal_comma_numbers(text) if lexed and lexed in number]
    elif message.startswith("Duplicate cost: "):
        numbers = [number for cost in _COST_BRACES.finditer(text) for number in _decimal_comma_numbers(cost[0])]
    else:
        return None
    for number in numbers:
        if decimal_comma_reading(number) is not None:
            return decimal_comma_refusal(number, number)
    return None


#: A quoted string, skipped, or a date as Beancount's lexer reads one, where a
#: name does not already hold it: `2025-02-30` and `2025/2/30` alike.
_LEXED_DATE = re.compile(r'"(?:[^"\\]|\\.)*"|(?<![\w:-])([0-9]{4,})[-/]([0-9]+)[-/]([0-9]+)')
_COST_BRACES = re.compile(r"\{+[^{}]*\}+")


def impossible_date_message(message: str, text: str) -> str | None:
    """Name the impossible date in one posting or amount `text` that `message` refuses.

    Beancount's lexer builds every date it reads and relays Python's
    `ValueError: day is out of range for month`, which quotes no date: a lot
    date in `--posting` or a bulk `amount` reached the user as that bare
    exception (w1/546), while every other date bea reads names itself (w5/330).
    The date is the first in `text` whose own error is the one relayed.
    """
    import calendar
    from datetime import date

    for found in _LEXED_DATE.finditer(text):
        if found[1] is None:
            continue
        year, month, day = (int(part) for part in found.groups())
        try:
            date(year, month, day)
            continue
        except (ValueError, OverflowError) as err:
            reason = str(err)
        if message.removeprefix("ValueError: ") != reason:
            continue
        braces = (spec[0] for spec in _COST_BRACES.finditer(text) if spec.start() < found.start() < spec.end())
        cost = next(braces, None)
        if cost is None:
            return f"the date {found[0]!r} is not a calendar date ({reason})."
        year, month = min(max(year, 1), 9999), min(max(month, 1), 12)
        nearest = date(year, month, min(max(day, 1), calendar.monthrange(year, month)[1]))
        return (
            f"the lot date {found[0]!r} in {cost} is not a calendar date ({reason}); "
            f"write it as YYYY-MM-DD, such as {nearest.isoformat()}."
        )
    return None


#: The lexer's refusal of a token it cannot start. It reads on to the next
#: space, so the `usd` of `{100.00 usd}` is quoted as `usd}`, and from the
#: first character it cannot place, so `USd` is quoted as `d`.
_INVALID_TOKEN = re.compile(r"Invalid token: '(?P<token>.*)'", re.DOTALL)
#: One word of posting or amount text, between spaces and the grammar's
#: punctuation; an account is one word.
_WORD = r'[^\s"{}@,~#()*]+'
#: A quoted string, skipped, or a word.
_AMOUNT_WORD = re.compile(rf'"(?:[^"\\]|\\.)*"|(?P<word>{_WORD})')


def _miscased_commodity_message(message: str, text: str, reads: Callable[[str], bool]) -> str | None:
    """`'usd' is not one commodity …` for a lexer refusal of a currency typed in the wrong case, or None.

    `--posting` and `add balance --amount` relayed `Invalid token: 'usd'` (and
    `'usd}'` inside a cost, a token nobody typed) while every other `add`
    surface names a lowercase currency as not a commodity (w1/601). The word
    quoted is the one in `text` that ends with the lexer's token up to its
    punctuation. It is a commodity in the wrong case only when `reads`, the
    caller's own parse of one `text`, accepts it with every such word in
    capitals: a lowercase word that is no currency (`12.50 USD lunch`) keeps
    the lexer's message, and so does anything else the lexer refused.
    """
    from bea_engine.ledger.text import is_commodity, require_commodity

    refused = _INVALID_TOKEN.fullmatch(message)
    quoted = re.match(_WORD, refused["token"]) if refused else None
    if quoted is None:
        return None

    def miscased(found: re.Match[str]) -> bool:
        word = found["word"]
        return word is not None and word != word.upper() and is_commodity(word.upper())

    words = [found["word"] for found in _AMOUNT_WORD.finditer(text) if miscased(found)]
    typed = next((word for word in words if word.endswith(quoted[0])), None)
    if typed is None or not reads(
        _AMOUNT_WORD.sub(lambda found: found[0].upper() if miscased(found) else found[0], text)
    ):
        return None
    try:
        require_commodity(typed)
    except ValueError as refusal:
        return f"{refusal} Did you mean {typed.upper()!r}?"
    return None


def _currency_sign_message(
    message: str, text: str, operating: Callable[[], Sequence[str]], bare: Callable[[], str | None] | None
) -> str | None:
    """`'$12.50': … not a currency sign; write '12.50 USD'.` for a lexer refusal of a sign on a number, or None.

    The lexer refused `$12.50` and `€12.50` as a bare `Invalid token`, and
    quoted `-$12.50` without its minus (w1/602). Only a refused token that
    holds the sign, in `text` at a number's end, is named; `bare` speaks only
    for the units, not for a number inside a cost or after a price's `@`.

    The decimal comma of that number (`12,50 €`, `1.234,50€`) is refused
    first, as a comma: answered by the comma rule, it was told to write a
    point, then told about its sign. Its refusal is the sign's advice, whose
    number already has the point (w1/603). So is the grammar's refusal of the
    group after an ordinary space in it (`1 250.50 €` is `unexpected
    NUMBER`), which the lexer ends the number at (w1/607).
    """
    from bea_engine.amounts import currency_sign_advice, signed_amount

    refused = _INVALID_TOKEN.fullmatch(message)
    comma = _comma_refused(message, text)
    parted = comma is None and message.startswith("syntax error")
    if (
        comma is None
        and not parted
        and (refused is None or not any(unicodedata.category(character) == "Sc" for character in refused["token"]))
    ):
        return None
    signed = signed_amount(text)
    if signed is None or (parted and not re.search(r"[0-9] [0-9]", signed.typed)):
        return None
    digits = _DIGITS_TYPED.search(signed.typed)
    # The lexer ends a number at a space (`€1 250,50` is refused for its
    # `250,50`) and reads one grouped by a no-break space without it
    # (`€1<U+00A0>250,50` for its `1250,50`) (w1/607).
    typed = re.split(r"[ \u00a0\u202f\u2009'\u2019]", digits[0]) if digits else []
    lexed = comma.lstrip("+-\u2212") if comma is not None else None
    if lexed is not None and lexed not in (typed[-1:] + ["".join(typed)]):
        return None
    units = not re.search(r"[{@]", text[: signed.start])
    return currency_sign_advice(signed, operating, bare=bare if units else None)


def _space_joined_message(message: str, text: str) -> str | None:
    """The refusal of a number in `text` that an ordinary space splits, for a parser `message` it caused, or None.

    Beancount ends a number at a space, so `1 250,50` reached the user as the
    lexer's `Invalid number format: '250,50'`, answered with that group alone
    as the number to write (`250.50`, a thousand short, written with exit 0
    when pasted, and the minus of `-1 250,50` dropped), and `12 345 678,90`
    as `unexpected NUMBER` beside it (w1/607). Each error the number causes,
    the comma refusal of one of its groups, a syntax error or a refused
    currency sign beside it, is answered with one refusal of the whole number.
    """
    from bea_engine.amounts import space_joined_numbers, space_joined_refusal

    split = space_joined_numbers(text)
    if not split:
        return None
    comma = _COMMA_NUMBER_FORMAT.fullmatch(message)
    refused = _INVALID_TOKEN.fullmatch(message)
    if comma is not None:
        joined = next((number for number in split if number.holds(comma[1])), None)
    elif message.startswith("syntax error") or (
        refused is not None and any(unicodedata.category(character) == "Sc" for character in refused["token"])
    ):
        joined = split[0]
    else:
        joined = None
    return None if joined is None else space_joined_refusal(joined)


def _code_first_message(text: str, reads: Callable[[str], bool]) -> str | None:
    """`'EUR 12.50': Beancount writes the commodity after the number; write '12.50 EUR'.`, or None.

    Statements and invoices print the code first, and the parser refused it as
    `unexpected NUMBER`, or `unexpected CURRENCY` with a sign before the code,
    naming tokens and no remedy (w1/604). It is named only when `reads`, the
    caller's parse of one `text`, refuses the text as typed and accepts it with
    every such amount written number first, so text that is not a code and a
    number (`EUR 12.50 lunch`) keeps the parser's message. The parser stops at
    the first, which is quoted with the `@` or the braces it sits in.
    """
    from bea_engine.amounts import code_first_advice, code_first_amounts

    amounts = code_first_amounts(text)
    if not amounts:
        return None
    swapped = text
    for amount in reversed(amounts):
        swapped = swapped[: amount.start] + amount.written + swapped[amount.end :]
    if reads(text) or not reads(swapped):
        return None
    first = amounts[0]
    lead = re.search(r"(?:@@?[ \t]*|\{\{?)\Z", text[: first.start])
    before = lead[0] if lead else ""
    after = "}" * len(before) if before.startswith("{") else ""
    if after and not text.startswith(after, first.end):
        # `{EUR 100, 2026-01-01}`: the amount is not the whole cost.
        before = after = ""
    return code_first_advice(before + first.typed + after, before + first.written + after)


def readable_parser_message(
    message: str,
    *,
    text: str = "",
    reads: Callable[[str], bool] | None = None,
    operating: Callable[[], Sequence[str]] = tuple,
    bare: Callable[[], str | None] | None = None,
) -> str:
    """A parser diagnostic with the grammar value it quotes written as Beancount text.

    Upstream's grammar formats a `CompoundAmount`, `KeyValue`, `TagsLinks` or a
    list with `str()`, which is their repr: `Decimal('101.00')`,
    `datetime.date(2026, 1, 2)`, `links=set()` reached `check` details,
    strict-read refusals and the `add` posting refusal (w5/334). A message
    that does not parse as expected is returned unchanged. With `reads`, the
    caller's parse of one `text`, a currency typed in the wrong case is named
    as one (`_miscased_commodity_message`). A currency sign on a number in
    `text` is named with the code to write, which `operating`, the ledger's
    operating currencies, may decide, and `bare`, the one a number alone
    would take, may make unnecessary (`_currency_sign_message`). A commodity
    code typed before its number is named with the order to write
    (`_code_first_message`).
    """
    dated = impossible_date_message(message, text)
    if dated is not None:
        return dated
    signed = _currency_sign_message(message, text, operating, bare)
    if signed is not None:
        return signed
    miscased = None if reads is None else _miscased_commodity_message(message, text, reads)
    if miscased is not None:
        return miscased
    # `EUR 12,50` is refused for its comma too; the advice writes its point.
    code_first = None if reads is None else _code_first_message(text, reads)
    if code_first is not None:
        return code_first
    # `1 250,50` was refused as its last group, `250,50`, told to write 250.50 (w1/607).
    spaced = _space_joined_message(message, text)
    if spaced is not None:
        return spaced
    # Beancount's lexer relays a decimal comma as a bare ValueError; `add price`
    # already explains it, postings and balances now do too (w5/534).
    comma = _COMMA_NUMBER_FORMAT.fullmatch(message)
    if comma is not None:
        from bea_engine.amounts import decimal_comma_refusal

        typed = _typed_number(comma[1], text)
        return decimal_comma_refusal(typed, typed)
    if "unexpected COMMA" in message:
        unexpected = _unexpected_comma_message(text)
        if unexpected is not None:
            return unexpected
    split = _split_decimal_comma_message(message, text)
    if split is not None:
        return split
    for pattern, kind in _PARSER_REPRS:
        match = pattern.match(message)
        if match is None:
            continue
        value = match["value"]
        try:
            if kind == "cost":
                fields = dict(re.findall(r"(\w+)=(Decimal\('[^']*'\)|'[^']*'|None)", value))
                per, total = _repr_scalar(fields.get("number_per")), _repr_scalar(fields.get("number_total"))
                currency = _repr_scalar(fields.get("currency"))
                amounts = [part for part in (per, f"# {total}" if total else "", currency) if part]
                return f"{match[1]}{' '.join(amounts)}{match[3]}"
            if kind == "meta":
                key = re.match(r"KeyValue\(key='([^']*)', value=(.*)\)\Z", value, re.DOTALL)
                if key is None:
                    break
                return f"{match[1]}{key[1]}: {_repr_scalar(key[2])}"
            if kind == "tags":
                sets = re.match(r"TagsLinks\(tags=(.*), links=(.*)\)\Z", value, re.DOTALL)
                if sets is None:
                    break
                tags, links = (_repr_set(sets[1]), _repr_set(sets[2]))
                return match[1] + " ".join([*(f"#{tag}" for tag in tags), *(f"^{link}" for link in links)])
            strings = ast.literal_eval(value)
            return match[1] + " ".join(f'"{text}"' for text in strings)
        except (ValueError, SyntaxError, TypeError):
            break
    return message


def _repr_scalar(text: str | None) -> str:
    """One repr'd grammar value as ledger text: a number, an ISO date, a quoted string, TRUE/FALSE."""
    if text is None or text == "None":
        return ""
    decimal = re.fullmatch(r"Decimal\('([^']*)'\)", text)
    if decimal:
        return decimal[1]
    day = re.fullmatch(r"datetime\.date\((\d+), (\d+), (\d+)\)", text)
    if day:
        return f"{int(day[1]):04d}-{int(day[2]):02d}-{int(day[3]):02d}"
    if text in ("True", "False"):
        return text.upper()
    if text[:1] in "'\"":
        value = ast.literal_eval(text)
        return value if re.fullmatch(r"[A-Z][A-Z0-9'._-]*", value) else f'"{value}"'
    return text


def _repr_set(text: str) -> list[str]:
    return [] if text.strip() == "set()" else sorted(ast.literal_eval(text))


def unmatched_posting(error: Any) -> Any:
    """The posting a `No position matches` error names, as written, or None."""
    message = getattr(error, "message", "")
    no_lot = _NO_LOT.match(message)
    if no_lot is None:
        return None
    account, units = no_lot["account"], no_lot["units"].strip()
    postings = getattr(getattr(error, "entry", None), "postings", None) or []
    candidates = [p for p in postings if p.account == account and str(p.units) == units]
    # Two lots of one size sold together share account and units; upstream's
    # posting carries its own line, which names the one it rejected (w5/510).
    line = _POSTING_LINE.search(message)
    return next(
        (p for p in candidates if line is not None and (p.meta or {}).get("lineno") == int(line["lineno"])),
        candidates[0] if candidates else None,
    )


def _booking_message(error: Any, message: str) -> str:
    """Two lot-booking messages without the namedtuple reprs upstream formats them with.

    `No position matches` and `Cost is negative` print a whole `Posting` or
    `Cost` with `Decimal(...)`, `datetime.date(...)` and the posting's meta,
    whose line number points into an append that was never written (w5/333).
    Their siblings (`Not enough lots`, `Ambiguous matches`) already read as
    amounts; these now do too. Anything else passes through unchanged.
    """
    parsed = readable_parser_message(message)
    if parsed != message:
        return parsed
    currency = _BALANCE_CURRENCY.match(message)
    account = getattr(getattr(error, "entry", None), "account", None)
    if currency is not None and isinstance(account, str):
        # Upstream ends this with `: `, expecting the entry printed after it (w5/350).
        return f"Invalid currency {currency['currency']} for account '{account}': its open does not allow it."
    negative = _NEGATIVE_COST.match(message)
    if negative is not None:
        return f"Cost is negative: {negative['number']} {negative['currency']}"
    no_lot = _NO_LOT.match(message)
    if no_lot is None:
        return message
    from beancount.core.display_context import DisplayContext

    from bea_engine.ledger.writer import _cost_spec_text

    account, units = no_lot["account"], no_lot["units"].strip()
    cost = getattr(unmatched_posting(error), "cost", None)
    requested = f"{units} {{{_cost_spec_text(cost, DisplayContext().build())}}}" if cost is not None else units
    message = f"No position matches {requested} in {account}; it holds {no_lot['held'].strip()}"
    label = getattr(cost, "label", None)
    if isinstance(label, str):
        from bea_engine.ledger.text import CONTROL_CHARACTERS, single_line

        if CONTROL_CHARACTERS.search(label):
            # The sought label prints the same escaped or raw — a tab reads as
            # a tab either way — so the mismatch above cannot be seen. Name
            # the characters and offer the way around them (w5/733).
            message += (
                f'; the label holds control characters (escaped: "{single_line(label)}"), '
                "which look the same raw or escaped: select the lot by its cost or date instead."
            )
    return message


def _plugin_message(message: str, ledger_file: Path | str | None, source: Any) -> str | None:
    """A plugin load failure as `file:line: Cannot ... plugin "name": cause`.

    The loader reports these against `<load>:0` with the traceback attached,
    so the directive's own line is found by scanning the ledger source — by
    name and, when the load recorded it, config — and the traceback's final
    exception block is kept as the cause.
    """
    from bea_engine.managed_load import PLUGIN_CONFIG_KEY

    config = source.get(PLUGIN_CONFIG_KEY, _UNKNOWN_CONFIG) if isinstance(source, dict) else _UNKNOWN_CONFIG
    match = _PLUGIN_FAILURE.match(message)
    if match is None:
        return None
    kind, name, traceback_text = match.groups()
    cause = _exception_summary(traceback_text)
    location = plugin_directive(ledger_file, name, config)
    if kind == "importing":
        text = f'Cannot import plugin "{name}": {cause}. {_import_hint(name, cause, location, ledger_file)}'
    else:
        text = f'Plugin "{name}" failed while running: {cause}.'
        if "required positional argument: 'config'" in cause:
            # Bundled plugins such as currency_accounts take a configuration
            # string, and the raw TypeError never said so (w5/400).
            text += f' This plugin needs a configuration string: plugin "{name}" "CONFIG".'
    if location is None:
        return f"<ledger>:0: {text}"
    return f"{location[0]}:{location[1]}: {text}"


def _import_hint(name: str, cause: str, location: tuple[str, int] | None, ledger_file: Path | str | None) -> str:
    """The next step for a plugin that would not import.

    A module kept beside the ledger is spelled right and present, yet the
    engine never imports from the ledger's folder (w1/098), so checking the
    spelling and the installation leads nowhere (w1/344). It loads once that
    folder is on the module path, through the option or the environment.
    """
    replacement = bundled_replacement(name, cause)
    if replacement is not None:
        return f'Beancount 3 dropped this plugin; bea bundles a drop-in replacement: plugin "{replacement}".'
    declared = location[0] if location is not None else ledger_file
    top = name.split(".", 1)[0]
    if declared is None or f"No module named '{top}'" not in cause:
        return "Check the name is spelled right and the plugin is installed."
    folder = Path(os.path.abspath(declared)).parent
    if not module_beside(top, folder):
        return "Check the name is spelled right and the plugin is installed."
    return (
        f"The module {top} is in the ledger's folder, and bea does not import from there: "
        f'add option "insert_pythonpath" "TRUE" to {Path(declared).name}, '
        f"or run bea with PYTHONPATH={shlex.quote(str(folder))}."
    )


#: Beancount 2 plugins that Beancount 3 no longer ships and that bea bundles a
#: drop-in replacement for. Their name is spelled right and there is nothing to
#: install, and removing the line changes balances without an error (w1/362).
_BUNDLED_REPLACEMENTS = {"beancount.plugins.forecast": "fava.plugins.forecast"}


def bundled_replacement(name: str, cause: str) -> str | None:
    """The bundled plugin to use instead of `name`, when `name` failed to import because Beancount dropped it."""
    replacement = _BUNDLED_REPLACEMENTS.get(name)
    return replacement if replacement is not None and f"No module named '{name}'" in cause else None


def module_beside(top: str, folder: Path) -> bool:
    """Whether `folder` holds a module or package named `top`."""
    return (folder / f"{top}.py").is_file() or (folder / top / "__init__.py").is_file()


_MISSING_INCLUDE = re.compile(r'File glob "(?P<pattern>.*)" does not match any files\Z', re.DOTALL)
_REPEATED_INCLUDE = re.compile(r'Duplicate filename parsed: "(?P<path>.*)"\Z', re.DOTALL)


def is_unlocated_include(error: Any) -> bool:
    """Whether a loader error is an `include` reported at `<load>:0`: no match, or a file loaded twice."""
    message = getattr(error, "message", error)
    source = getattr(error, "source", None) or {}
    return (
        isinstance(message, str)
        and (_MISSING_INCLUDE.match(message) is not None or _REPEATED_INCLUDE.match(message) is not None)
        and source.get("filename") == "<load>"
    )


def include_error(
    error: Any,
    ledger_file: Path | str | None,
    show: Callable[[str], str] = str,
    occurrence: tuple[int, int] | None = None,
) -> tuple[str, int, str] | None:
    """An include the loader reports at `<load>:0`, as `(file, line, message)` at the line that wrote it.

    The loader keeps include strings without their lines. An include that
    matches nothing quotes its pattern relative to a directory it does not
    name (w1/269); a file loaded a second time, or an include leading back to
    a file already being loaded, names only that file (w1/273). The include
    closure is walked again from the root as the loader walks it. `file` is
    the including file's absolute path; `show` renders every path the message
    names, so a caller that locates errors itself, such as `describe`
    (w1/284), can name them the way it names `file`.

    The loader reports each such include once, in the order the walk meets
    them, with one text for all of them. `occurrence` is `(k, n)` for the
    k-th of the `n` errors with this text, and names the k-th include alone
    (w1/395); the last error also names any the walk finds beyond the `n`,
    and an error the walk has no include for keeps the loader's wording.
    Without it, every include behind the text is named, the first one first.
    """
    message = getattr(error, "message", error)
    source = getattr(error, "source", None)
    if (
        ledger_file is None
        or not isinstance(message, str)
        or not isinstance(source, dict)
        or source.get("filename") != "<load>"
    ):
        return None
    if (match := _MISSING_INCLUDE.match(message)) is not None:
        pattern = match["pattern"]
        walk = _include_walk(Path(ledger_file))
        lines = [
            _miss_line(path, line, pattern, written, searched, show)
            for path, line, target, written, searched in walk.misses
            if target == pattern
        ]
    elif (match := _REPEATED_INCLUDE.match(message)) is not None:
        walk = _include_walk(Path(ledger_file))
        lines = [
            (path, line, f'include "{target}"', _repeat_reason(repeated, path, walk.loaded, show))
            for path, line, target, repeated in walk.repeats
            if repeated == match["path"]
        ]
    else:
        return None
    lines = _occurrence(lines, occurrence)
    if not lines:
        return None
    (path, line, what, why), *others = lines
    text = f"{what} {why}"
    for other, other_line, _, other_why in others:
        text += f"; also {show(other)}:{other_line} {other_why}"
    return path, line, text


def _miss_line(
    path: str, line: int, pattern: str, written: str, searched: str, show: Callable[[str], str]
) -> tuple[str, int, str, str]:
    """One include that matched no file, as `(file, line, what, why)`.

    "(looked for PATH)" named a file that was plainly there when the
    including file's folder, or the pattern itself, holds a `[...]` the
    loader reads as a character class (w1/421); such a miss says so instead.
    The include is quoted as its line `written` spells it: the loader's
    `pattern` has lost each single `\\`, so `"txns\\2027.bean"` was quoted as
    `"txns2027.bean"`, a line nobody wrote (w1/589). A `\\` whose `/`
    spelling matches nothing either is still explained.
    """
    from bea_engine.include_glob import backslash_reading, portable_path, unmatchable_include_cause

    what = f'include "{written}"'
    cause = unmatchable_include_cause(path, pattern, show, written)
    if cause is not None:
        return path, line, f"{what} cannot match:", cause
    why = f"(looked for {show(searched)})"
    reading = backslash_reading(written)
    if reading is not None:
        portable = portable_path(written).replace('"', '\\"')
        why += f': {reading}; include "{portable}" matches no file either'
    return path, line, f"{what} matches no file", why


_UNCLOSED_TAG = re.compile(r"Unbalanced pushed tag: '(?P<name>.*)'\Z", re.DOTALL)
_UNCLOSED_META = re.compile(r"Unbalanced metadata key '(?P<name>.*?)'; leftover metadata '.*'\Z", re.DOTALL)


def unclosed_push(error: Any) -> tuple[str, int, str] | None:
    """A `pushtag` or `pushmeta` its file never closes, as `(file, line, message)` at the push (w1/345).

    Beancount reports both at line 0 of the file (`grammar.finalize`), a line
    that does not exist. The file is lexed again, as the append refusal reads
    it, and the push still open for that name is named, with the directive
    that closes it. A file that cannot be read again keeps line 0.
    """
    message = getattr(error, "message", error)
    source = getattr(error, "source", None)
    if not isinstance(message, str) or not isinstance(source, dict) or source.get("lineno") != 0:
        return None
    if (match := _UNCLOSED_TAG.match(message)) is not None:
        pushed, close = f"pushtag #{match['name']}", f"poptag #{match['name']}"
    elif (match := _UNCLOSED_META.match(message)) is not None:
        pushed, close = f"pushmeta {match['name']}:", f"popmeta {match['name']}:"
    else:
        return None
    filename = str(source.get("filename"))
    try:
        text = Path(filename).read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    from bea_engine.ledger.write import open_pushes

    # `open_pushes` lexes NFC text, so compare names the same way.
    wanted = unicodedata.normalize("NFC", pushed)
    lines = [line for line, directive in open_pushes(text) if directive == wanted]
    if not lines:
        return None
    first, *others = lines
    also = "".join(f"; also left open at line {line}" for line in others)
    each = "each" if others else "it"
    return filename, first, f"{message}{also}. Close {each} with `{close}` after the last entry it should cover."


def _occurrence[T](found: list[T], occurrence: tuple[int, int] | None) -> list[T]:
    """What the k-th of `n` identical line-0 errors stands for, `occurrence` being `(k, n)`.

    The k-th candidate alone, and on the last error every candidate beyond
    `n` as well; with no `occurrence`, every candidate.
    """
    if occurrence is None:
        return found
    index, count = occurrence
    return found[index:] if index == count - 1 else found[index : index + 1]


_DOCUMENTS_OPTION = re.compile(r'\s*option\s+"documents"\s+"((?:[^"\\]|\\.)*)"')
_DOCUMENT_ROOT = re.compile(r"Document root '(?P<folder>.*)' does not exist\Z", re.DOTALL)
_DOCUMENT_FILE = re.compile(
    r"(?:Invalid date on document file '(?P<misdated>.*)': [^']*"
    r"|Document '(?P<placed>.*)' found in (?:child|parent) account (?P<account>\S+))\Z",
    re.DOTALL,
)


def documents_options(file: Path | str) -> list[tuple[int, str, str]]:
    """Each `option "documents"` line of the root ledger `file`, as `(line, value, written)` in file order.

    `value` is read as the lexer reads it, `written` as the line spells it,
    escapes intact: `"docs\\2026"` is the folder `docs2026` (w1/591).
    Beancount reads options from the root alone. A file that cannot be read
    has none.
    """
    try:
        lines = Path(file).read_bytes().decode("utf-8-sig").split("\n")
    except (OSError, UnicodeDecodeError):
        return []
    found = []
    for lineno, line in enumerate(lines, start=1):
        match = _DOCUMENTS_OPTION.match(line)
        if match:
            found.append((lineno, _unescape(match.group(1)), match.group(1)))
    return found


def _is_unlocated_document(error: Any) -> bool:
    """Whether a loader error is a documents folder or file Beancount reports at line 0 of the root."""
    message = getattr(error, "message", error)
    source = getattr(error, "source", None)
    return (
        isinstance(message, str)
        and isinstance(source, dict)
        and source.get("lineno") == 0
        and (_DOCUMENT_ROOT.match(message) is not None or _DOCUMENT_FILE.match(message) is not None)
    )


def documents_error(error: Any, occurrence: tuple[int, int] | None = None) -> tuple[str, int, str] | None:
    """A documents folder or file error, as `(file, line, message)` at the `option "documents"` behind it (w1/459).

    `beancount.ops.documents` reports a missing folder, and each file in one
    whose dated name is no date, at line 0 of the root ledger, and names such
    a file without the account folder it sits in. Each `option "documents"`
    folder is searched again as Beancount searches it; a misdated file is
    quoted by its path from the root's folder. `occurrence` is `(k, n)` for
    the k-th of `n` errors with this text (see `unlocated_occurrences`): one
    file name misdated in two account folders, or one folder named twice. A
    root that cannot be read again, or a file no longer there, keeps line 0.
    """
    if not _is_unlocated_document(error):
        return None
    from bea_engine.include_glob import backslash_documents_cause

    message, root = error.message, str(error.source.get("filename"))
    folder = os.path.dirname(root)
    options = [(line, _documents_folder(folder, value), written) for line, value, written in documents_options(root)]
    if (missing := _DOCUMENT_ROOT.match(message)) is not None:
        named = [(line, written) for line, searched, written in options if searched == missing["folder"]]
        named = _occurrence(named, occurrence)
        if not named:
            return None
        line, written = named[0]
        # Written on Windows: the folder as read is the one never to create (w1/591).
        cause = backslash_documents_cause(folder, written)
        if cause is not None:
            return root, line, f'{message}. This option writes "{written}": {cause}'
        remedy = f"Create the folder (mkdir -p {shlex.quote(missing['folder'])}), or correct or remove this option."
        return root, line, f"{message}. {remedy}"
    if (match := _DOCUMENT_FILE.match(message)) is None:
        return None
    name = match["misdated"] if match["misdated"] is not None else match["placed"]
    paths = [
        (line, path) for line, searched, _ in options for path in _document_files(searched, name, match["account"])
    ]
    paths = _occurrence(paths, occurrence)
    if not paths:
        return None
    line, path = paths[0]
    return root, line, message.replace(f"'{name}'", f"'{_from_folder(path, folder)}'", 1)


def _documents_folder(folder: str, value: str) -> str:
    """Where Beancount searches `option "documents" value` of a root ledger in `folder`, as it spells it."""
    value = os.path.normpath(value)
    return value if os.path.isabs(value) else os.path.abspath(os.path.normpath(os.path.join(folder, value)))


def _document_files(searched: str, name: str, account_name: str | None) -> list[str]:
    """Each file called `name` in an account folder under `searched`, in the order Beancount walks them."""
    from beancount.core import account

    if not os.path.exists(searched):
        return []
    return [
        os.path.join(directory, name)
        for directory, walked, _, files in account.walk(searched)
        if name in files and account_name in (None, walked)
    ]


def _from_folder(path: str, folder: str) -> str:
    """`path` relative to `folder` when it is inside it, else whole."""
    try:
        shown = os.path.relpath(path, folder)
    except ValueError:
        return path
    return path if shown.startswith("..") else shown


def closing_assertion(error: Any, ledger_file: Path | str | None) -> tuple[str, int, str] | None:
    """A failure of a `check_closing` assertion, as `(file, line, message)` at the posting it checks (w1/459).

    The plugin asserts a zero balance the day after each posting marked
    `closing: TRUE`, stamped `<check_closing>:0`, which names no file, and it
    deletes the key on load. So the ledger's files are parsed again for a
    transaction dated the day before, with a `closing:` posting on the
    account. Nothing found keeps the plugin's location.
    """
    from beancount.core.data import Balance

    entry = getattr(error, "entry", None)
    message = getattr(error, "message", error)
    source = getattr(error, "source", None)
    if (
        ledger_file is None
        or not isinstance(message, str)
        or not isinstance(source, dict)
        or source.get("filename") != "<check_closing>"
        or not isinstance(entry, Balance)
    ):
        return None
    import datetime

    day = entry.date - datetime.timedelta(days=1)
    for path in _include_walk(Path(ledger_file)).loaded:
        for date, account, currency, line in _closing_postings(path):
            if date == day and account == entry.account and currency in (None, entry.amount.currency):
                return (
                    path,
                    line,
                    f"{message}. This posting's closing: TRUE makes plugin check_closing assert "
                    f"a zero balance on {entry.date}, the next day.",
                )
    return None


def _closing_postings(path: str) -> list[tuple[Any, str, str | None, int]]:
    """Each posting of `path` marked `closing:`, as `(date, account, currency or None, line)`."""
    try:
        stat_result = os.stat(path)
    except OSError:
        return []
    return _closing_postings_cached(path, stat_result.st_mtime_ns, stat_result.st_size)


@lru_cache(maxsize=64)
def _closing_postings_cached(path: str, _mtime_ns: int, _size: int) -> list[tuple[Any, str, str | None, int]]:
    """`_closing_postings`, once per version of the file: a load can fail many assertions."""
    from beancount.core.data import Transaction
    from beancount.parser import parser

    try:
        if b"closing:" not in Path(path).read_bytes():
            return []
        entries, _, _ = parser.parse_file(path)
    except Exception:  # noqa: BLE001 - a file that does not parse again has no posting to name
        return []
    found = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        for posting in entry.postings:
            meta = posting.meta or {}
            if meta.get("closing") and isinstance(meta.get("lineno"), int):
                currency = getattr(posting.units, "currency", None)
                found.append(
                    (entry.date, posting.account, currency if isinstance(currency, str) else None, meta["lineno"])
                )
    return found


class _IncludeWalk(NamedTuple):
    misses: list[tuple[str, int, str, str, str]]  # (file, line, target, target as written, searched path)
    repeats: list[tuple[str, int, str, str]]  # (file, line, target, loaded path)
    # Each file read, with the include that first loaded it (None for the root).
    loaded: dict[str, tuple[str, int] | None]


def _include_walk(root: Path) -> _IncludeWalk:
    """The include closure read textually, in the order beancount's loader reads it.

    The loader takes files first in, first out: a relative glob is matched
    against the including file's directory, every match is normalized and
    queued, and a file already read is reported instead of read again. The
    first include to load a file is the one it keeps; a later one is a
    repeat, and a cycle when the file is the includer or one of the files
    that led to it. Unreadable or unlexable files contribute nothing. An
    encrypted member's includes are read from its plaintext, held in memory,
    as the loader follows them (w1/512).
    """
    import glob

    from bea_engine.ledger.text import is_encrypted_member, iter_includes

    misses: list[tuple[str, int, str, str, str]] = []
    repeats: list[tuple[str, int, str, str]] = []
    loaded: dict[str, tuple[str, int] | None] = {}
    queue: list[tuple[str, tuple[str, int, str] | None]] = [(os.path.normpath(os.path.abspath(root)), None)]
    while queue:
        current, origin = queue.pop(0)
        if current in loaded:
            if origin is not None:
                includer, line, target = origin
                repeats.append((includer, line, target, current))
            continue
        if not os.path.exists(current):
            continue
        loaded[current] = origin[:2] if origin is not None else None
        try:
            raw = Path(current).read_bytes()
            if is_encrypted_member(current):
                from bea_engine.ledger.reader import member_text

                raw = (member_text(current, raw) or "").encode("utf-8")
            spans = list(iter_includes(raw))
        except Exception:  # noqa: BLE001 - a file the walk cannot read just adds no includes
            continue
        for span in spans:
            searched = span.target
            if not os.path.isabs(searched):
                searched = os.path.join(os.path.dirname(current), searched)
            found = glob.glob(searched, recursive=True)
            if not found:
                misses.append((current, span.line, span.target, span.written, os.path.normpath(searched)))
            for path in found:
                path = os.path.normpath(os.path.join(os.path.dirname(current), path))
                queue.append((path, (current, span.line, span.target)))
    return _IncludeWalk(misses, repeats, loaded)


def _repeat_reason(
    path: str, includer: str, loaded: dict[str, tuple[str, int] | None], show: Callable[[str], str]
) -> str:
    """Why loading `path` again from `includer` is refused: a cycle, or where it was first included."""
    if path == includer:
        return "includes this file itself (an include cycle)"
    ancestor: str | None = includer
    while ancestor is not None:
        if ancestor == path:
            return f"leads back to {show(path)}, which includes this file (an include cycle)"
        first = loaded.get(ancestor)
        ancestor = first[0] if first is not None else None
    first = loaded.get(path)
    where = f"{show(first[0])}:{first[1]}" if first is not None else show(path)
    return f"loads {show(path)}, already included at {where}"


_UNKNOWN_CONFIG = object()
_FRAME_LINE = re.compile(r'^(\s*)File "')


def _exception_summary(traceback_text: str) -> str:
    """The final exception of a formatted traceback: its type and whole message.

    The message may span lines (and carry notes), so the cause is everything
    after the last frame's source lines — not just the last non-empty line,
    which kept `Assets:Old -> ?` and dropped `ValueError: Bad account mapping:`
    (w1/101). Lines are joined with single spaces into one detail line.
    """
    lines = traceback_text.splitlines()
    start = 0
    frame_indent: int | None = None
    for index, line in enumerate(lines):
        match = _FRAME_LINE.match(line)
        if match:
            start, frame_indent = index + 1, len(match.group(1))
    if frame_indent is not None:
        # Skip the frame's source and caret lines, indented deeper than `File`.
        while start < len(lines) and (
            not lines[start].strip() or len(lines[start]) - len(lines[start].lstrip()) > frame_indent
        ):
            start += 1
    block = [line.strip() for line in lines[start:] if line.strip()]
    return " ".join(block) if block else traceback_text.strip()


def plugin_directive(
    ledger_file: Path | str | None, name: str, config: Any = _UNKNOWN_CONFIG
) -> tuple[str, int] | None:
    """The `file, line` of the `plugin "name"` directive in the ledger source.

    With a known config, the directive carrying that config wins; the first
    directive naming the plugin is the fallback. An encrypted ledger is read
    from its plaintext, decrypted in memory as the loader decrypted it: its
    ciphertext holds no `plugin` line, and the failure was put at
    `<ledger>:0` (w1/527).
    """
    if ledger_file is None:
        return None
    from bea_engine.ledger.reader import decrypted_text
    from bea_engine.ledger.text import is_encrypted_member

    directive = re.compile(rf"""^\s*plugin\s+"{re.escape(name)}"(?:\s+"((?:[^"\\]|\\.)*)")?""")
    if is_encrypted_member(ledger_file):
        text = decrypted_text(os.fspath(ledger_file))
        if text is None:
            return None
    else:
        try:
            # From bytes: `read_text` would turn a lone `\r` into an extra line.
            # A BOM is not whitespace, so a directive on line 1 would be missed.
            text = Path(ledger_file).read_bytes().decode("utf-8", errors="replace").removeprefix("\ufeff")
        except OSError:
            return None
    lines = text.split("\n")
    first: tuple[str, int] | None = None
    for lineno, line in enumerate(lines, start=1):
        match = directive.match(line)
        if match is None:
            continue
        first = first or (str(ledger_file), lineno)
        written = match.group(1)
        if config is not _UNKNOWN_CONFIG and (None if written is None else _unescape(written)) == config:
            return (str(ledger_file), lineno)
    return first


#: The escapes Beancount's lexer reads as control characters.
_STRING_CONTROLS = {"n": "\n", "t": "\t", "r": "\r", "f": "\f", "b": "\b"}


def _unescape(text: str) -> str:
    """A Beancount string body as the lexer reads it.

    `\\n`, `\\t`, `\\r`, `\\f` and `\\b` are control characters, and a
    backslash before anything else yields that character.
    """
    return re.sub(r"\\(.)", lambda match: _STRING_CONTROLS.get(match[1], match[1]), text, flags=re.DOTALL)


#: How the loader's report of two equal directives starts: `Duplicate entry: {entry} == {entry}`.
DUPLICATE_ENTRY = "Duplicate entry: "


def duplicate_message(error: Any, message: str, first: str | None = None) -> str | None:
    """A duplicate report as one line: what repeats, and both locations.

    The loader message is `Duplicate entry: {txn} == {txn}` with two full
    reprs; the repeated transaction comes from the error's own entry and the
    original's location from the second repr, so no repr is ever displayed.
    `first` says where the first copy is in place of that location, for a
    write whose new lines no file holds (w1/716).
    """
    if not message.startswith(DUPLICATE_ENTRY):
        return None
    entry = getattr(error, "entry", None)
    if entry is None:
        return None
    if first is None:
        locations = _TXN_LOCATION.findall(message)
        first = "first entered at {}:{}".format(*locations[-1]) if len(locations) >= 2 else None
    source = getattr(error, "source", None) or {}
    filename = source.get("filename", "<ledger>")
    lineno = source.get("lineno", 0)
    also = "" if first is None else f"; {first}"
    return f"{filename}:{lineno}: Duplicate {_entry_summary(entry)}{also}. Delete or change one of them."


def _entry_summary(entry: Any) -> str:
    """A transaction as `transaction on DATE "payee" "narration" (postings)`."""
    from beancount.core.data import Transaction
    from beancount.core.number import MISSING

    date = getattr(entry, "date", "?")
    if not isinstance(entry, Transaction):
        return f"{type(entry).__name__.lower()} on {date}"
    head = " ".join(f'"{text}"' for text in (entry.payee, entry.narration) if text)
    postings = []
    for posting in entry.postings:
        units: Any = posting.units
        if units is MISSING or getattr(units, "number", MISSING) is MISSING:
            postings.append(posting.account)
        else:
            # Fixed-point, as import rows are since w5/228: `str` gave `5.0E-7 BTC` (w5/383).
            postings.append(f"{posting.account} {format(units.number, 'f')} {units.currency}")
    legs = f" ({'; '.join(postings)})" if postings else ""
    words = f"transaction on {date}"
    if head:
        words += f" {head}"
    return words + legs


#: A run this long of zeros or nines ends a sum's meaningful digits (w1/326).
_RESIDUE_RUN = 10

#: The most digits that the rounding of quotients of different sizes leaves in a sum (w1/723).
_RESIDUE_DIGITS = 12

#: The fractional digits of a currency the ledger never writes, as the reports print it (w1/385).
_UNWRITTEN_DIGITS = 2

#: The fewest significant digits a value keeps when a text table rounds it, so none reads zero (w1/385).
_SIGNIFICANT_DIGITS = 2


def _before_residue(number: Decimal, digits: int, stated: int = 0) -> int:
    """The fractional digits of a sum before a quotient's rounding residue (w1/326).

    `3 HOOL {{100 USD}}` weighs 99.99999999999999999999999999 USD, so the
    sum that should cancel its `-100.00 USD` cash leg is
    `-0.00000000000000000000000001` and a `-4.50` beside it reads
    `-4.50000000000000000000000001`. A 28-digit quotient on any amount below
    a trillion ends at least fourteen places past the cent, so ten zeros or
    nines in a row mark where the meaningful digits end: 0 and 1 places for
    those two. `digits` is the number's fractional digit count.

    `stated` is the most fractional digits the amounts summed have, where the
    caller knows them: no residue starts before them. After eighteen decimals
    a quotient leaves no room for such a run, so there zeros or nines up to
    its last two digits do: `1.523456789012345678000000001`.
    """
    fraction = "".join(map(str, number.as_tuple().digits)).rjust(digits, "0")[-digits:]
    for start in range(stated, digits - _RESIDUE_RUN + 1):
        if fraction[start : start + _RESIDUE_RUN] in ("0" * _RESIDUE_RUN, "9" * _RESIDUE_RUN):
            return start
    past = fraction[stated:]
    if stated and (not past.strip("0") or (len(past) > 5 and set(past[:-2]) in ({"0"}, {"9"}))):
        return stated
    return digits


def _meaningful_digits(number: Decimal, summed: bool, largest: int | None = None) -> int:
    """The fractional digits of a bare number a text table shows before any division noise (w1/334).

    Its digits as written, trailing zeros included, since no currency says
    what precision it has. None of a quotient's that ran to the decimal
    context's full precision (`report._cost_digits`): a `{{100.00 USD}}` lot
    of 3 costs `33.33333333333333333333333333` a unit, and its cash leg reads
    `-99.99999999999999999999999999`. In a sum, only those before a
    quotient's residue (`_before_residue`): the account that leg emptied
    holds `0.00000000000000000000000001`. Nor any of a sum's that run as far
    as a quotient of `largest`, its column's largest value's adjusted
    exponent, would: one whose leading digits cancelled (w1/630). A number
    with fewer meaningful digits than it has is noisy.
    """
    from bea_engine.report import _cost_digits

    digits = -int(number.as_tuple().exponent)
    if summed:
        before = _before_residue(number, digits)
        if before < digits:
            return before
    return _cost_digits(number, largest if summed else None)


def _significant_places(number: Decimal, places: int, summed: bool) -> int:
    """`places`, or the more a value needs so that rounding it keeps two significant digits (w1/385).

    A quotient's digits count for nothing (`report._cost_digits`), so it
    prints at its column's digits. A conversion into a currency the ledger
    only quotes is one: at the reports' two decimals `0.0189… BTC` read `0.02`
    and `0.000263… BTC` read `0.00`, a balance shown as nothing. Rounded, a
    value keeps its first two significant digits: `0.019`, `0.00026`. One
    that `places` already shows exactly gains none, and neither does what a
    sum holds past a quotient's residue (`_before_residue`): the account a
    `{{100 USD}}` purchase empties still reads `0.00`.
    """
    if summed:
        digits = -int(number.as_tuple().exponent)
        before = _before_residue(number, digits)
        if before < digits:
            number = _quantized(number, before)
    if not number or _quantized(number, places) == number:
        return places
    return max(places, _SIGNIFICANT_DIGITS - 1 - number.adjusted())


def _quantized(number: Decimal, places: int) -> Decimal:
    """The number at `places` fractional digits, past the decimal context's precision if it must be.

    `Decimal.quantize` raises when the result needs more digits than the
    context holds, and DisplayContext.quantize caps the integer portion at
    twelve; a large balance and fractional units both keep every digit.
    """
    exponent = int(number.as_tuple().exponent)
    with localcontext() as arithmetic:
        arithmetic.prec = max(arithmetic.prec, len(number.as_tuple().digits) + max(0, exponent + places))
        return number.quantize(Decimal(1).scaleb(-places))


class _Digits:
    """Fractional digits per currency, sized to the values learned so far.

    Without `written` it is lossless, for the `-m` cells of CSV and JSON: a
    currency gets the most fractional digits any of its values has, so
    quantizing to it never rounds.

    With `written`, the digits per currency the ledger's money is written in
    (`report.written_precision`, as the report tables use it), it sizes one
    column of a text table people read (w1/330). A currency shows the finer
    of that and the meaningful digits of the column's values (w1/325). A
    trailing zero means nothing: `12.50 EUR @ 1.10 USD` infers a `-13.7500
    USD` leg, which made every USD amount print four decimals. Nor does a
    quotient that ran to the decimal context's full precision
    (`report._cost_digits`): `3 HOOL {{100 USD}}` books a
    `33.33333333333333333333333333 USD` unit cost and `3 EUR @@ 10.00 USD` a
    `3.333333333333333333333333333 USD` price, and either one in the rows gave
    every USD amount 26 or 27 decimals. A computed value's real digits still
    show: a `convert()` at an eight-decimal quote keeps all of them.

    Nor does what such a quotient leaves in a sum (w1/326). `sum(weight)` over
    a `{{100 USD}}` purchase and its `-100.00 USD` cash leg is
    `-0.00000000000000000000000001 USD`, and with a `4.50 USD` coffee the same
    day `-4.50000000000000000000000001 USD`: the residue sits past a run of
    zeros (or nines) that written amounts and rates, and their products, do
    not have (`_before_residue`). In a summed inventory those digits count
    for nothing, so the first prints as zero at the ledger's precision, and
    without a sign. A lone amount keeps them: it is a posting's own value or
    a rate, which no sum has touched.

    Nor does a sum of such quotients whose leading digits cancel (w1/630).
    Converted at `price EUR 1.08 USD`, a `2300.00 USD` salary and a `2000.00
    USD` rent are 28-digit quotients, and the checking account's sum of the
    two, `277.777777777777777777777778 EUR`, is a digit shorter. Its digits
    run as far as a quotient of the column's largest value, `-2129.63 EUR`,
    would, so a text table sizes a currency once the column's last value is
    in.

    A currency the ledger never writes, such as a `convert()` target it only
    quotes, takes the reports' two decimals, and a quotient keeps at least
    two significant digits (`_significant_places`, w1/385): converted at
    `price BTC 95000.00 USD`, `25.00 USD` read `0 BTC`, and `1800.00 USD` at
    `price EUR 1.0857 USD` read `1658 EUR`. They read `0.00026 BTC` and
    `1657.92 EUR`.
    """

    def __init__(self, written: Mapping[str, int] | None = None) -> None:
        self.written = written
        self.by_currency: dict[str, int] = dict(written or {})
        self.unwritten = 0 if written is None else _UNWRITTEN_DIGITS
        # A text table's values per currency, and the currencies to size again.
        self.learned: dict[str, list[tuple[Decimal, bool]]] = {}
        self.unsized: set[str] = set()

    def places(self, currency: str) -> int:
        """The fractional digits the currency's values print at so far."""
        if currency in self.unsized:
            self.unsized.remove(currency)
            self.by_currency[currency] = self._sized(currency)
        return self.by_currency.get(currency, self.unwritten)

    def learn(self, value: Any, summed: bool = False) -> None:
        """Widen the value's currency to its digits: an `Amount`'s, or a `Cost`'s per-unit number's."""
        number = value.number
        if not isinstance(number, Decimal) or not number.is_finite():
            return
        if self.written is None:
            self.by_currency[value.currency] = max(self.places(value.currency), -int(number.as_tuple().exponent))
        else:
            # A sum's digits are told beside the column's largest value (w1/630).
            self.learned.setdefault(value.currency, []).append((number, summed))
            self.unsized.add(value.currency)

    def _sized(self, currency: str) -> int:
        """A text table's digits for the currency: its written ones, widened by each value's meaningful ones."""
        from bea_engine.report import _cost_digits, _without_trailing_zeros

        learned = self.learned[currency]
        largest = max(number.adjusted() for number, _ in learned)
        places = (self.written or {}).get(currency, self.unwritten)
        for number, summed in learned:
            # A quotient is told by its digits as computed: with its last 0
            # gone, `2129.629629629629629629629630` is 27 digits long and
            # read as a value written with 23 decimals (w1/629). A sum of
            # them that lost a digit, `277.777777777777777777777778`, by the
            # digits a quotient of the column's largest value has (w1/630).
            as_computed = _cost_digits(number, largest if summed else None)
            number = _without_trailing_zeros(number)
            digits = as_computed and _cost_digits(number)
            if summed and digits > places:
                digits = _before_residue(number, digits)
            places = _significant_places(number, max(digits, places), summed)
        return places

    def visit(self, value: Any, *, costs: bool) -> None:
        """Learn every amount in a cell, a row or a result; and every per-unit cost, with `costs`."""
        from beancount.core.amount import Amount
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost, Position

        if isinstance(value, Amount) or (costs and isinstance(value, Cost)):
            self.learn(value)
        elif isinstance(value, Position):
            self.visit(value.units, costs=costs)
            self.visit(value.cost, costs=costs)
        elif isinstance(value, Inventory):
            for position in value:
                self.learn(position.units, summed=True)
                self.visit(position.cost, costs=costs)
        elif isinstance(value, Mapping):
            for item in value.values():
                self.visit(item, costs=costs)
        elif isinstance(value, list | tuple | set | frozenset):
            for item in value:
                self.visit(item, costs=costs)

    def quantize(self, number: Decimal, currency: str) -> Decimal:
        """The number at its currency's digits, which upstream's `DisplayFormatter.quantize` also takes."""
        return _quantized(number, self.places(currency))

    def context(self) -> Any:
        """A display context quantizing by these digits, whose `column()` sizes one text column afresh."""
        from beancount.core.display_context import DisplayContext

        digits = self

        class ResultContext(DisplayContext):
            def quantize(self, number: Decimal, currency: str, precision: Any = None) -> Decimal:
                del precision  # Retain the upstream signature; result values determine display precision.
                return digits.quantize(number, currency)

            def column(self) -> _Digits:
                return _Digits(digits.written)

        context = ResultContext()
        for currency in dict.fromkeys([*self.by_currency, *self.learned]):
            # Every value in a currency receives the most digits learned.
            # Beanquery's per-column formatter can then neither infer whole
            # units from a majority nor discard calculated fractions.
            context.update(Decimal(1).scaleb(-self.places(currency)), currency)
        return context


def result_context(rows: Any) -> Any:
    """A lossless display context sized to these results, for the `-m` cells of CSV and JSON.

    Each currency gets the most fractional digits any value in the rows has,
    a per-unit cost's included, so quantizing to it never rounds.
    """
    digits = _Digits()
    digits.visit(rows, costs=True)
    return digits.context()


def _text_context(written: Mapping[str, int]) -> Any:
    """The display context of a text table: each amount renderer sizes its own values (w1/330).

    One context for the whole result set a currency's decimals everywhere by
    the finest number in the rows, so one `{191.559998 USD}` lot or a `price`
    column's `1.083721 USD` rate printed every USD amount with six. The text
    renderers (`_text_renderers`) ask it for a fresh `column()` each, at the
    ledger's written precision, so a column's amounts, and a position's units
    and its per-unit cost, are each sized by their own digits.
    """
    return _Digits(written).context()


def _numberified_text(description: Any, rows: Any, written: Mapping[str, int]) -> tuple[Any, list[list[Any]]]:
    """Upstream's `-m` split for a text table, each column quantized to its own amounts (w1/330).

    Numberify drops a position's cost, yet one context for the whole result
    still printed a USD column with the six decimals of a `{191.559998 USD}`
    lot, or of the `1.083721 USD` rate in a `price` column beside it.
    """
    from beanquery.numberify import numberify_results

    columns: list[Any] = []
    cells: list[list[Any]] = [[] for _ in rows]
    for index, column in enumerate(description):
        values = [(row[index],) for row in rows]
        digits = _Digits(written)
        digits.visit(values, costs=False)
        named, numbered = numberify_results([column], values, digits)
        columns.extend(named)
        for row, split in zip(cells, numbered, strict=True):
            row.extend(split)
    return columns, cells
