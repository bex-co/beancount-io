"""`bea update <type>` — rewrite directives of a local ledger in place.

The locating and the rewriting happen in the engine (`bea-engine update`);
this module owns the option surface, the checks that need no Beancount (an id
was given, something changes), and the messages a person reads. Every form
previews a diff first and writes only with `--apply`, like `bea import`.
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated, Any

import typer

from cli import context, output
from cli.amounts import json_float_default
from cli.completion import complete_transaction_flag
from cli.errors import BeaError, UsageError
from cli.rows import parse_json, read_text
from cli.single_value import SingleValueCommand
from cli.utils import IntoPath, RawPath, inert_diff

update_app = typer.Typer(
    help="Rewrite directives of a local .bean file in place", no_args_is_help=True, rich_markup_mode=None
)


class _SingleValueCommand(SingleValueCommand):
    advice = "Pass it once; repeat the command for another entry."


IntoOpt = Annotated[
    Path | None,
    typer.Option(
        "--into",
        click_type=IntoPath(),
        help="Constrain updates to this existing file, relative to the root ledger; skip automatic root discovery",
    ),
]


def _update(
    directive_type: str,
    request: dict[str, Any],
    *,
    into: Path | None = None,
    apply: bool = False,
    allow_errors: bool = False,
) -> tuple[Path, dict[str, Any]]:
    """Hand one update request to the engine and return the ledger plus its answer.

    The request goes over stdin rather than in the argument list, as `add`
    sends its requests: a narration full of quotes needs no escaping on the
    way through a pipe.
    """
    from cli.engine import launch

    file = context.current().entry_file()
    argv = ["update", "--file", str(file), "--type", directive_type, "--request", "-"]
    if into is not None:
        argv += ["--into", str(into)]
    if apply:
        argv.append("--apply")
    if allow_errors:
        argv.append("--allow-errors")
    # The shared JSON reader keeps a decimal as a typed marker; sent as `add`
    # sends it, so one malformed `1.25` cell is that row's refusal rather than
    # a serializer crash that loses the whole batch (w5/1028).
    data = launch.helper_json(argv, stdin=json.dumps(request, default=json_float_default), writes=apply)
    root = data.pop("root", None)
    return (Path(root) if root else file), data


def _rendered(data: dict[str, Any], *, file: Path, apply: bool) -> None:
    """Show one entry's diff or its applied write — the same way for every type."""
    target = data.pop("target")
    warnings = data.pop("warnings", [])
    dest = output.write_target(file, target)
    if context.current().json_output:
        if warnings:
            data["warnings"] = warnings
        output.emit(data, target=dest)
        return
    for warning in warnings:
        output.note(warning)
    # Ledger bytes reach the terminal only neutralized, as the import preview
    # does: an escape sequence in a narration would otherwise repaint the
    # screen that is asking for approval.
    diff = inert_diff(str(data.get("diff") or ""))
    if diff:
        typer.echo(diff)
    if data.get("noop"):
        output.note(f"No changes to {dest['into']}:{data.get('lineno')}; the entry already matches.")
    elif apply:
        output.success(f"Updated 1 transaction in {dest['into']}.")
    else:
        typer.echo("Preview only. Review the diff, then repeat with --apply to write.")


@update_app.command("transaction", cls=_SingleValueCommand)
def update_transaction(
    entry_id: Annotated[
        str, typer.Option("--id", help="Entry to change: an import-id, a ref, a bank ID, or file:line")
    ],
    account: Annotated[
        str | None,
        typer.Option(
            "--account",
            "-a",
            help="Retarget postings: an account for the review leg, or OLD=NEW for every posting at OLD",
        ),
    ] = None,
    flag: Annotated[
        str | None,
        typer.Option("--flag", help="Transaction flag", autocompletion=complete_transaction_flag),
    ] = None,
    tag: Annotated[list[str] | None, typer.Option("--tag", help="Tag to add (repeat for multiple)")] = None,
    narration: Annotated[str | None, typer.Option("--narration", "-n", help="Replacement narration")] = None,
    into: IntoOpt = None,
    apply: Annotated[
        bool, typer.Option("--apply", help="Rewrite the entry; without it, preview the diff only")
    ] = False,
    allow_errors: Annotated[
        bool,
        typer.Option(
            "--allow-errors", help="Allow semantic ledger errors; syntax and pad account references must be valid"
        ),
    ] = False,
) -> None:
    """Recategorize or retouch one imported transaction.

    Clears the review queue `bea import` leaves behind: point --id at the
    row's import-id, or at the bank's own transaction ID, and pass the
    account it belongs to. The entry is located by its import-id (a merged
    transfer's import-id-2 included), by a ref metadata value, by a bank ID
    (the bank_id, fitid, transaction_id or imported_id an import kept), or
    by file:line on any of its lines, such as a posting's location as bea
    query prints it; an id shared by two entries is refused rather than
    guessed at. Only the entry's own lines change, so the diff stays
    reviewable:

    \b
      bea update transaction --id 9f2c --account Expenses:Groceries --flag '*'

    A bare --account retargets the queue's leg (the posting to
    Expenses:Uncategorized); OLD=NEW retargets every posting at OLD instead:

    \b
      bea update transaction --id 9f2c \\
        --account 'Expenses:Dining=Expenses:Coffee'

    When the entry posts to that account more than once, such as a split
    receipt with two Expenses:Uncategorized legs, pass one leg's own
    file:line as --id and only that posting moves.

    Previews a diff by default and writes only with --apply. An ambiguous or
    unknown id exits 2 and changes nothing; a write the ledger would reject
    exits 1; a raced edit exits 4.
    """
    if account is None and flag is None and not tag and narration is None:
        raise UsageError(
            "Nothing to change: pass --account, --flag, --tag, or --narration alongside --id. Nothing was written."
        )
    request: dict[str, Any] = {"id": entry_id}
    if account is not None:
        request["account"] = account
    if flag is not None:
        request["flag"] = flag
    if tag:
        request["tags"] = list(tag)
    if narration is not None:
        request["narration"] = narration
    try:
        file, data = _update("transaction", request, into=into, apply=apply, allow_errors=allow_errors)
    except BeaError as exc:
        # A preview the ledger refuses still shows the diff it judged, ahead
        # of the refusal; `--json` keeps it in `error.result` (w1/259).
        diff = exc.result.get("diff") if isinstance(exc.result, dict) else None
        if diff and not context.current().json_output:
            typer.echo(inert_diff(str(diff)))
        raise
    _rendered(data, file=file, apply=apply)


_CSV_COLUMNS = ("id", "account", "flag")


def _rows_from_json(text: str, name: str) -> list[Any]:
    """The mapping's JSON array; a misshapen file is a usage error quoting the input."""
    loaded = parse_json(text, name)
    if not isinstance(loaded, list):
        raise UsageError(f"'{name}' (from --from) must hold an array of rows, or CSV with an id column.")
    return loaded


def _csv_records(text: str, delimiter: str) -> Iterator[tuple[int, list[str]]]:
    """The mapping's non-blank CSV records under one separator, each with its row number in the sheet."""
    # A quoted reference may hold a line break; split into physical lines
    # first, `statement\n2026` lost it and selected `statement2026` (w5/1037).
    parsed = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)
    return ((number, row) for number, row in enumerate(parsed, start=1) if any(cell.strip() for cell in row))


def _csv_delimiter(text: str) -> str:
    """The separator the mapping's header row splits on into known columns.

    Spreadsheets in comma-decimal locales save "CSV" with `;`, and a TSV
    download uses tabs: read comma-only, the whole header was one unknown
    column, refused with advice to use the columns it already named (w1/563).
    Column names hold no separator, so at most one candidate splits a header
    of two or more into known names and the empty cells beside them; a header
    that names an unknown column under every one takes the separator `bea
    import` would detect, so the refusal quotes the cells as written.
    """
    from cli.csv_mapper import CANDIDATE_DELIMITERS, detect_text_delimiter

    cells = {}
    for delimiter in CANDIDATE_DELIMITERS:
        try:
            _, header = next(_csv_records(text, delimiter), (0, []))
        except csv.Error:
            continue
        if header and all(_csv_column(cell) in ("", *_CSV_COLUMNS) for cell in header):
            cells[delimiter] = len(header)
    if cells:
        # Trimmed, `id<TAB>` is the one column `id` under a comma too.
        return max(cells, key=cells.__getitem__)
    return detect_text_delimiter(text)


def _csv_column(cell: str) -> str:
    """A header cell as a column name: `ID` and ` Account ` read as `id` and `account`, as import matches headers."""
    return cell.strip().casefold()


def _rows_from_csv(text: str, name: str) -> list[dict[str, str]]:
    """The mapping's CSV rows: an `id` column plus `account` and `flag`.

    Fields may be separated by commas, semicolons, tabs or pipes, and header
    names ignore case and surrounding spaces. Empty cells mean "leave it": a
    row with only an id and a flag retargets nothing. Unknown columns are
    refused rather than ignored, so a misspelled header cannot silently drop
    a column of changes. A column without a heading, which a spreadsheet
    leaves where something was cleared, is passed over while it is empty; a
    value in one is refused (w1/810).
    """
    try:
        delimiter = _csv_delimiter(text)
        rows = list(_csv_records(text, delimiter))
    except csv.Error as exc:
        raise UsageError(f"Invalid CSV in '{name}' (from --from): {exc}") from exc
    if not rows:
        raise UsageError(f"'{name}' (from --from) holds no rows.")
    heading_row, heading_cells = rows[0]
    unknown = [cell.strip() for cell in heading_cells if _csv_column(cell) not in ("", *_CSV_COLUMNS)]
    if unknown:
        raise UsageError(
            f"'{name}' (from --from) has unknown column {', '.join(repr(h) for h in unknown)}; "
            f"use {', '.join(_CSV_COLUMNS)}."
        )
    headers = [_csv_column(cell) for cell in heading_cells]
    # A repeated column kept only its last cell, so a second `id` picked
    # another transaction and a second `account` another category (w5/1027),
    # where the same repeat in JSON is refused.
    repeated = [header for header in dict.fromkeys(headers) if header and headers.count(header) > 1]
    if repeated:
        raise UsageError(
            f"'{name}' (from --from) repeats column {', '.join(repr(h) for h in repeated)}; "
            "give each column once. Nothing was written."
        )
    if "id" not in headers:
        raise UsageError(f"'{name}' (from --from) needs an 'id' column; use {', '.join(_CSV_COLUMNS)}.")
    mapped = []
    for number, row in rows[1:]:
        entry = {}
        for column, cell in enumerate(row):
            if not cell.strip():
                continue
            header = headers[column] if column < len(headers) else ""
            if not header:
                unused = [known for known in _CSV_COLUMNS if known not in headers]
                advice = [f"name that column {' or '.join(unused)}"] if unused else []
                advice.append("clear that column")
                if column >= len(headers):
                    advice.append(f"put quotes around a value that holds {delimiter!r}")
                # The batch numbers its rows from the first one below the
                # headings; this is the sheet's own number, and says so.
                raise UsageError(
                    f"'{name}' (from --from) row {number} (the headings are row {heading_row}) has "
                    f"{output.truncate(cell.strip(), 40)!r} in column {column + 1}, which has no heading; "
                    f"{', or '.join(advice)}. Nothing was written."
                )
            # The id is matched exactly, so it keeps the spaces and line breaks
            # it was given; the other cells name accounts and flags, which have none.
            entry[header] = cell if header == "id" else cell.strip()
        mapped.append(entry)
    if not mapped:
        raise UsageError(f"'{name}' (from --from) holds no rows.")
    return mapped


def _load_mapping(from_file: str) -> dict[str, Any]:
    """The `--from` batch request: a JSON array or a CSV mapping, and its form.

    Detected by content — a `[` or `{` opens JSON, anything else is CSV — so
    stdin needs no format flag either. An object is refused as not an array;
    read as CSV, it came back quoted as column names (w1/378). The form rides
    along so a CSV row that changes nothing is told to fill its account or
    flag cell, not to pass `tags` or `narration`, which the CSV form refuses
    (w1/380), and a refused apply's example row is a CSV row (w1/381).
    """
    text, name = read_text(from_file, noun="Mappings", json_only=False)
    if not text.strip():
        raise UsageError(f"'{name}' (from --from) holds no rows.")
    if text.lstrip().startswith(("[", "{")):
        return {"rows": _rows_from_json(text, name)}
    return {"rows": _rows_from_csv(text, name), "form": "csv"}


def _untouched(rows: list[dict[str, Any]]) -> list[str]:
    """What rows say of an OLD they did not find, each text once with the rows it is about.

    A refused apply prints no table, and a mapping run again can hold hundreds
    of finished rows beside the one that is still wrong.
    """
    told: dict[str, list[str]] = {}
    for row in rows:
        if note := row.get("note"):
            told.setdefault(str(note), []).append(str(row["row"]))
    return [f"Row{'s' if len(numbers) > 1 else ''} {', '.join(numbers)}: {note}." for note, numbers in told.items()]


def _rendered_batch(data: dict[str, Any], *, file: Path, apply: bool) -> None:
    """Show the batch's per-row results and its combined diff."""
    warnings = data.pop("warnings", [])
    total = len(data["rows"])
    if context.current().json_output:
        if warnings:
            data["warnings"] = warnings
        # Rows land across the include graph, so the envelope names the ledger,
        # and each row names its own file; a single `into` cannot hold them.
        output.emit(data, target=output.file_target(file))
        return
    for warning in warnings:
        output.note(warning)
    output.utf8_stdout()
    table_rows = []
    for row in data["rows"]:
        if row["status"] == "rejected":
            detail = ""
        else:
            # An unchanged row whose OLD is not in the entry says so: a row
            # applied before reads like one with a mistake in it (w1/806).
            told = [*(row.get("changes") or []), row.get("note")]
            detail = "; ".join(str(text) for text in told if text) or "unchanged"
        table_rows.append([str(row["row"]), row["status"], str(row.get("id") or ""), detail])
    output.table(["ROW", "STATUS", "ID", "DETAIL"], table_rows)
    for row in data["rows"]:
        if row["status"] == "rejected":
            typer.echo(f"\n{row['reason']}")
            # The ledger errors that refused the row, so the preview says
            # what to fix before the rerun (w1/258).
            for detail in row.get("details") or []:
                typer.echo(f"  {detail}")
    diff = inert_diff(str(data.get("diff") or ""))
    if diff:
        typer.echo(diff)
    rejected = int(data.get("rejected") or 0)
    written = int(data.get("written") or 0)
    unchanged = int(data.get("unchanged") or 0)
    if rejected:
        noun = "row" if rejected == 1 else "rows"
        typer.echo(f"Preview only. Fix the {rejected} rejected {noun}, then preview again.")
    elif not apply:
        if written == 0 and unchanged == total:
            output.note("No changes; every row is already up to date.")
        else:
            typer.echo("Preview only. Review the diff, then repeat with --apply to write.")
    elif written:
        # The files written, as the single-row form names its one; the root
        # named an include's rows as if they had landed in it (w1/363).
        written_rows = [row for row in data["rows"] if row["status"] == "ok"]
        into = list(dict.fromkeys(output.write_target(file, row["target"])["into"] for row in written_rows))
        # Rows retargeting two legs of one entry share its target and line,
        # one transaction (w1/476): the count then says rows, as `written`
        # counts, and how many transactions they changed (w1/477).
        located = [(row["target"], row["lineno"]) for row in data["rows"] if row["status"] != "rejected"]
        if len(set(located)) == len(located):
            counted = f"{written} of {total} transactions"
        else:
            transactions = len({(row["target"], row["lineno"]) for row in written_rows})
            counted = f"{written} of {total} rows ({transactions} transaction{'' if transactions == 1 else 's'})"
        message = f"Updated {counted} in {', '.join(into)}."
        if unchanged:
            message += f" {unchanged} already up to date."
        output.success(message)
    else:
        output.note("No changes; every row is already up to date.")


@update_app.command("transactions", cls=_SingleValueCommand)
def update_transactions(
    from_file: Annotated[
        str, typer.Option("--from", click_type=RawPath(), help="JSON or CSV file mapping ids to changes; - reads stdin")
    ],
    into: IntoOpt = None,
    apply: Annotated[
        bool, typer.Option("--apply", help="Rewrite the entries; without it, preview the diff only")
    ] = False,
    allow_errors: Annotated[
        bool,
        typer.Option(
            "--allow-errors", help="Allow semantic ledger errors; syntax and pad account references must be valid"
        ),
    ] = False,
) -> None:
    """Recategorize many transactions from a JSON or CSV mapping.

    Previews by default and writes only with --apply. With --apply, every
    valid row writes and a rejected row never aborts the valid ones, but the
    exit status is still 1 whenever any row was rejected, with `written_rows`
    and `rejected_rows` in the JSON result, as `bea add transactions
    --partial` reports. Each file's rows land in one atomic write.

    A preview writes nothing and exits 0 even when it rejects rows: each
    rejection shows in its row status and in the `rejected` count
    (`data.rejected` under --json). To gate an apply on the preview, check
    that count, not the exit status.

    JSON rows use the single-row fields:

    \b
      [{"id": "9f2c", "account": "Expenses:Groceries", "flag": "*"}]

    CSV rows map an id to an account and a flag; empty cells leave the field:

    \b
      id,account,flag
      9f2c,Expenses:Groceries,*
      71ab,,*

    A transaction with two wrong accounts takes two rows with its id, each
    with an OLD=NEW:

    \b
      id,account
      9f2c,Assets:Checking=Liabilities:Card
      9f2c,Expenses:Dining=Expenses:Groceries

    A spreadsheet's export reads as saved: fields may be separated by
    commas, semicolons, tabs or pipes, the header names ignore case
    (ID,Account,Flag), and an empty column needs no name. Pass --from - to
    read either form from stdin.
    """
    try:
        file, data = _update(
            "transactions", _load_mapping(from_file), into=into, apply=apply, allow_errors=allow_errors
        )
    except BeaError as exc:
        for line in _untouched((exc.result or {}).get("rows") or []):
            output.note(line)
        raise
    _rendered_batch(data, file=file, apply=apply)
