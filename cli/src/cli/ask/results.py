"""The shape a ledger query takes on its way to the model.

`ask` used to hand the model whatever the engine's text renderer printed
(`--format text`, straight through). Three of that decision's consequences were
wrong answers rather than cosmetics:

* An empty Inventory renders as a run of spaces, so `SELECT sum(position) WHERE
  date <= 2024-03-01` — correct BQL, and zero because every transaction balances
  — arrived as a header, a rule and a blank cell. Nothing in it said whether the
  total was zero or there were no rows, and the model told the user their ledger
  had no entries (w3-routine/447). The same blank answered "how much EUR do I hold?"
  with "there is no EUR balance" on a ledger holding 800.00 EUR.
* Nothing said how many rows came back, or what a row *is*. `SELECT count(*)`
  over the default table counts postings, so "how many transactions do I have?"
  was answered with the posting count, twice out of two (w3-routine/455).
* Nothing bounded the result. A 15,000-transaction ledger and "list every
  transaction" put a 15,000-row table into the request body, which the gateway
  refuses with `request entity too large` (w3-routine/448).

So the tool asks the engine for rows and columns (`--format json`, each number
at the digits `bea query`'s table prints: `--display-digits`) and renders
them here: a row count, the relation and what one of its rows is, cells whose
zero is visible, footnotes for the two mistakes the shape of BQL invites, and a
documented truncation budget that the model is told about so it can disclose it.

Rendering from typed rows rather than from the text table is what makes the zero
legible at all: an empty Inventory and an empty tag set are both `[]` on the
wire, and only the column's declared type tells them apart.

Ledger text never ends a cell or a line early: a string that could is written as
a JSON string (`cell_text`), so a narration cannot pass for another row, another
column or one of the tool's own lines (w1/676).
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from typing import Any

#: How much of a result may reach the model. A tool result is not a file the
#: model can page through: it is spent, whole, in every later request of the
#: same question. The gateway accepts a body around 100 KB and refuses one in
#: the megabytes (w3-routine/448), and `TOOL_CALLS_LIMIT` results accumulate inside one
#: question — so the per-result budget is deliberately a fraction of that.
#: Enumerating a ledger is the question that hits this, and the right answer to
#: it is an aggregate, which the truncation line says.
MAX_ROWS = 200
MAX_CHARS = 12_000
#: Room kept for the "…(N chars cut)" marker on a row cut to fit.
_CUT_MARKER_ROOM = 32

#: The relations a BQL query may name, each with what one of its rows is.
#: `FROM` in this dialect takes either one of these (optionally `#`-prefixed or
#: quoted), a parenthesized subquery, or an entry filter expression — the prompt
#: used to claim it is never a table name, which is how the model was steered off
#: the only correct entry count. A relation missing here is described as
#: postings, so this must name every table the engine's `.tables` lists (w1/674).
TABLES = {
    "entries": "entry",
    "postings": "posting",
    "transactions": "transaction",
    "accounts": "account",
    "balances": "balance assertion",
    "prices": "price",
    "documents": "document",
    "commodities": "commodity",
    "notes": "note",
    "events": "event",
}
#: What `table_named` answers for `FROM (SELECT …)`: its rows are the inner
#: query's, so no table's grain or count warning applies to them.
SUBQUERY = "subquery"

_FROM_TABLE = re.compile(r'(?i)\bFROM\s+["#]*(' + "|".join(TABLES) + r')\b["]*')
_FROM_SUBQUERY = re.compile(r"(?i)\bFROM\s*\(\s*SELECT\b")
_COUNTING = re.compile(r"(?i)\bcount\s*\(")
#: An aggregate makes a row a group even without `GROUP BY`: beanquery groups
#: the other selected columns implicitly, or makes the whole result one group.
_GROUPING = re.compile(r"(?i)\bGROUP\s+BY\b|\b(?:count|sum|first|last|min|max)\s*\(")
_DISTINCT = re.compile(r"(?i)\bSELECT\s+DISTINCT\b")
_KEYWORD = re.compile(r"\s*([A-Za-z]+)")

#: Said once per result, where the mistake is made rather than in the prompt —
#: and only where it holds: a `GROUP BY`, an aggregate or `DISTINCT` returns
#: groups or values, and calling those rows postings miscounted them (w1/530).
_POSTINGS_GRAIN = "one row per posting, so a transaction with two postings is two rows"
_BALANCES_GRAIN = "one row per account, not per posting: each row sums that account's postings"
_COUNT_FOOTNOTE = (
    "Note: over the postings table count(*) counts postings, not transactions. "
    "For a number of entries use: SELECT count(*) FROM #entries WHERE type = 'transaction'."
)
_ZERO_FOOTNOTE = (
    "Note: a cell shown as 0 is an empty inventory — the matched postings cancel out, "
    "they are not missing. Every transaction balances, so a sum(position) over the whole "
    "ledger is always 0; filter it, e.g. WHERE account ~ '^(Assets|Liabilities)' for "
    "holdings, or WHERE account = 'Assets:Bank:Euro' for one account."
)

#: What would end a line for Python's `splitlines` or a terminal, with the other
#: control characters but the tab, which only spaces text out.
_LINE_BREAKING = re.compile("[\x00-\x08\x0a-\x1f\x80-\x9f\u2028\u2029]")
#: Text that opens like a line the tool writes itself, or reads as one of its
#: words for an absent value. Alone in a row it would be that line.
_TOOL_WORDS = re.compile(r"\s*(?:Note:|… truncated|\d+ row\(s\)|\((?:none|empty set)\)\s*$)")


def one_line(text: str) -> str:
    """`text` on one line, each line break or control character in it as a visible escape.

    For ledger text quoted inside a sentence, such as a check error or a file's
    path. A cell needs `cell_text`, which also marks where the value ends.
    """
    return _LINE_BREAKING.sub(lambda match: json.dumps(match.group())[1:-1], text)


def cell_text(value: Any, separators: str = "|") -> str:
    """`value` as one cell's text: as it is, or as a JSON string where that would be ambiguous (w1/676).

    Quoted when it holds a quote, a line break or one of the `separators` around
    it, or reads as the tool's own words. No unquoted cell holds a quote, so a
    quote always opens or closes one, and the string decodes to the exact value.
    """
    text = str(value)
    if (
        '"' in text
        or any(separator in text for separator in separators)
        or _LINE_BREAKING.search(text)
        or _TOOL_WORDS.match(text)
    ):
        return one_line(json.dumps(text, ensure_ascii=False))
    return text


def _code_only(query: str) -> str:
    """The query with its comments and string literals blanked, so `FROM` is looked for in code.

    `WHERE narration ~ 'from entries'` is no relation, and a comment between
    `FROM` and `#entries` hides nothing (w5/892). A double-quoted name right
    after `FROM` is a quoted table and stays.
    """
    out: list[str] = []
    i, n = 0, len(query)
    while i < n:
        char = query[i]
        if query.startswith("/*", i):
            end = query.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.append(" " * (end - i))
            i = end
        elif query.startswith("--", i):
            end = query.find("\n", i)
            end = n if end == -1 else end
            out.append(" " * (end - i))
            i = end
        elif char in "'\"":
            j = i + 1
            while j < n:
                if query[j] == "\\":
                    j += 2
                elif query[j] == char:
                    if query.startswith(char, j + 1):
                        j += 2
                        continue
                    break
                else:
                    j += 1
            end = min(j + 1, n)
            if char == '"' and re.search(r"(?i)\bFROM\s+#?$", "".join(out)):
                out.append(query[i:end])
            else:
                out.append(" " * (end - i))
            i = end
        else:
            out.append(char)
            i += 1
    return "".join(out)


def statement_keyword(query: str) -> str:
    """The statement's leading keyword in upper case (`SELECT`, `BALANCES`, `PRINT`…), or ''."""
    match = _KEYWORD.match(_code_only(query))
    return match.group(1).upper() if match else ""


def table_named(query: str) -> str:
    """Which relation this query reads, for stating the grain of a row."""
    code = _code_only(query)
    match = _FROM_TABLE.search(code)
    nested = _FROM_SUBQUERY.search(code)
    if nested is not None and (match is None or nested.start() < match.start()):
        return SUBQUERY
    return match.group(1).lower() if match else "postings"


def _row_grain(query: str, table: str) -> str:
    """What one result row of `query` over `table` is, or '' when there is nothing true to add."""
    if table == SUBQUERY:
        return ""
    if statement_keyword(query) == "BALANCES":
        return _BALANCES_GRAIN
    code = _code_only(query)
    one = TABLES[table]
    if _GROUPING.search(code):
        return f"one row per group, not per {one}: each row aggregates the {table} it groups"
    if _DISTINCT.search(code):
        return f"one row per distinct value of the selected columns, not per {one}"
    return _POSTINGS_GRAIN if table == "postings" else f"one row per {one}"


def format_result(query: str, answer: Mapping[str, Any]) -> str:
    """One query's rows, as the text the model is given.

    `answer` is the engine's `query --format json --display-digits` envelope: `columns` carrying
    a name and a declared type, and JSON-ready `rows`.
    """
    columns = list(answer.get("columns") or [])
    rows = list(answer.get("rows") or [])
    names = [str(column.get("name", "?")) for column in columns]
    types = [str(column.get("type", "")) for column in columns]
    table = table_named(query)
    source = "a subquery" if table == SUBQUERY else f"the {table} table"
    grain = _row_grain(query, table)
    if grain:
        source += f" ({grain})"

    if not rows:
        return (
            f"0 row(s) from {source}. No row matched this query — that is an empty result, not an error and not a zero."
        )

    header = f"{len(rows)} row(s) from {source}."
    lines = [header, " | ".join(cell_text(name) for name in names) if names else "(no columns)"]
    # The budget is spent in whole rows: a cut row would read as a real value
    # the model could quote. The one exception is a first row that alone is
    # over budget — taking it whole let one long cell put the entire value into
    # every later request (w1/096) — so it is cut, and the cut is marked.
    shown = 0
    used = sum(len(line) + 1 for line in lines)
    cut = 0
    zeroed = False
    for row in rows:
        if shown >= MAX_ROWS:
            break
        typed = [(value, types[index] if index < len(types) else "") for index, value in enumerate(row)]
        cells = [render_cell(value, kind) for value, kind in typed]
        zeroed = zeroed or any(
            cell == "0" and kind == "Inventory" for cell, (_, kind) in zip(cells, typed, strict=True)
        )
        line = " | ".join(cells)
        if used + len(line) + 1 > MAX_CHARS:
            if shown:
                break
            keep = max(MAX_CHARS - used - 1 - _CUT_MARKER_ROOM, 0)
            cut = len(line) - keep
            line = f"{line[:keep]}…({cut} chars cut)"
        lines.append(line)
        used += len(line) + 1
        shown += 1
        if cut:
            break
    if shown < len(rows) or cut:
        clipped = f" The first row was cut short by {cut} characters where marked." if cut else ""
        lines.append(
            f"… truncated: showing the first {shown} of {len(rows)} rows.{clipped} "
            "Say in your answer that the result was truncated, or ask a narrower question — "
            "an aggregate (sum, count, GROUP BY), a date range or a LIMIT — instead of enumerating."
        )
    if zeroed:
        lines.append(_ZERO_FOOTNOTE)
    if table == "postings" and _COUNTING.search(_code_only(query)):
        lines.append(_COUNT_FOOTNOTE)
    return "\n".join(lines)


def render_cell(value: Any, declared_type: str) -> str:
    """One cell, rendered so its zero, its emptiness and its currency all show."""
    if value is None:
        return "(none)"
    if declared_type == "Inventory":
        positions = value if isinstance(value, Sequence) and not isinstance(value, str) else [value]
        if not positions:
            return "0"
        return ", ".join(_position(position) for position in positions)
    if declared_type in ("Position", "Amount", "Cost"):
        return _position(value)
    if declared_type == "set":
        items = value if isinstance(value, Sequence) and not isinstance(value, str) else [value]
        return ", ".join(cell_text(item, "|,") for item in items) if items else "(empty set)"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str | int | float):
        return cell_text(value)
    return _position(value)


def _position(value: Any) -> str:
    """An amount, a position or a lot, as a person would write it."""
    if value is None:
        return "(none)"
    if not isinstance(value, Mapping):
        return cell_text(value)
    if "units" in value:
        units = _position(value.get("units"))
        cost = value.get("cost")
        return f"{units} {{{_position(cost)}}}" if cost else units
    number = value.get("number")
    currency = value.get("currency")
    if number is not None or currency is not None:
        rendered = " ".join(cell_text(part) for part in (number, currency) if part is not None)
        label = value.get("label")
        acquired = value.get("date")
        extra = ", ".join(cell_text(part, "|,(){}") for part in (acquired, label) if part)
        return f"{rendered} ({extra})" if extra else rendered
    return json.dumps(value, sort_keys=True)
