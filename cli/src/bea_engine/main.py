"""The `bea-engine` command tree.

Every command is independently invocable: it takes ledger paths and ordinary
arguments, and answers with one JSON envelope (see `protocol`). Nothing here
knows about the frontend's terminal rendering, credentials or AI clients — the
frontend reads the envelope and decides how to show it.

`shell`, `source-shell`, `source-query`, `scoped` and `bean-check` stream terminal output
instead of an envelope. Every other command answers exactly one JSON object.

Init and import accounting operations live here as `init` / `import` (t021).
Balances and Fava reports live as `report` / `balance` (t020).
Ask's raw-text writes live as `append` (t022).
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Annotated, Any

import typer

from bea_engine import protocol, version
from bea_engine.paths import expand_path

app = typer.Typer(
    help="Beancount.io engine helper. Ledger operations that load Beancount, one JSON object per call.",
    no_args_is_help=True,
    add_completion=False,
)


@app.command()
def check(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to parse and validate.")],
    documents_only: Annotated[
        bool,
        typer.Option(
            "--documents-only",
            help="Report only document paths outside the ledger tree; validity was judged by bean-check.",
        ),
    ] = False,
) -> None:
    """Parse, validate and realize a ledger.

    Answers `{"valid": true, "errors": []}`. A ledger that does not load is a
    `validation` failure whose `details` hold one line per loader error; unlike
    the rest of the helper there is no lenient mode, because reporting the
    errors is the whole job. `--documents-only` is for the pass that follows a
    native `bean-check` the user ran with its own options: it must not re-judge
    a ledger bean-check already accepted under them. A plugin that failed to
    load fails under any of those options, so that pass answers
    `{"valid": false, "errors": [...], "plugin_failures": [...]}` for one, as
    it does with `booking_failures` for a transaction bean-check raises on and
    `valueless_customs` for a `custom` with no values, which fails its pad plugin.
    `unprintable` lists the forms, `text` and `json`, in which bean-check
    cannot print an error a plugin returned.
    `clean` says whether bean-check itself would find nothing: no loader
    error and none from the validations it adds.
    """
    with protocol.answering("check") as answer:
        answer.data = _validate(_ledger(file), documents_only=documents_only)


@app.command()
def describe(
    file: Annotated[
        list[Path],
        typer.Option("--file", "-f", help="Root ledger file to describe; repeat for each a folder's root may be."),
    ],
    withhold_encrypted: Annotated[
        bool, typer.Option("--withhold-encrypted", help="Count what only an encrypted file declares; never quote it.")
    ] = False,
) -> None:
    """What a ledger is made of: its files, currencies, open accounts, plugins and errors.

    For `bea init --existing` (w1/m42); the answer's shape is in this
    package's README. A ledger with load errors still answers. Reads only.
    """
    with protocol.answering("describe") as answer:
        from bea_engine.describing import describe_one_of

        answer.data = describe_one_of([_ledger(path) for path in file], withhold_encrypted=withhold_encrypted)


@app.command()
def syntax(
    files: Annotated[list[Path], typer.Argument(help="Ledger files to parse.")],
) -> None:
    """Report syntax errors per file, without following includes or validating semantics.

    Answers `{"files": {path: [errors]}}`, one `file:line: message` per error.
    A file that cannot be read reports that against its own path rather than
    failing the batch. `format --check` uses this to tell "already formatted"
    from "bean-format echoed text it could not parse".
    """
    with protocol.answering("syntax") as answer:
        from bea_engine.ledger import text

        answer.data = {"files": {str(path): text.syntax_errors(path) for path in files}}


@app.command()
def plaintext(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file whose include graph to walk.")],
) -> None:
    """Refuse a ledger that holds an encrypted file, without decrypting it or loading the ledger.

    Answers `{"files": [path, ...]}`, the root and every file it includes,
    when none is encrypted. For `bea doctor roundtrip`, which prints every
    entry to files beside the ledger (w1/694).
    """
    with protocol.answering("plaintext") as answer:
        from bea_engine.scoped import plaintext_files

        answer.data = {"files": [str(path) for path in plaintext_files(_ledger(file))]}


@app.command("format")
def format_files(
    files: Annotated[list[Path], typer.Argument(help="Ledger files to align.")],
    in_place: Annotated[
        bool, typer.Option("--in-place", "-i", help="Rewrite each file instead of only reporting it.")
    ] = False,
    render: Annotated[
        bool, typer.Option("--render", help="Return formatted text for one file or - for stdin.")
    ] = False,
    prefix_width: Annotated[int | None, typer.Option("--prefix-width", "-w", help="Force fixed prefix width.")] = None,
    num_width: Annotated[int | None, typer.Option("--num-width", "-W", help="Force fixed numbers width.")] = None,
    currency_column: Annotated[
        int | None, typer.Option("--currency-column", "-c", help="Align currencies to this column.")
    ] = None,
) -> None:
    """Align postings the way `bean-format` does, in memory.

    Answers `{"changed": [path, ...]}`: the files alignment would rewrite, or
    with `--in-place` the ones it did rewrite. Rewriting takes the same ledger
    lock every other writer takes and replaces each file atomically from a
    staged candidate, so an interrupted run leaves every target either
    byte-identical or completely formatted. A failure that had already rewritten
    earlier files carries them as `result.formatted`.
    """
    with protocol.answering("format") as answer:
        from bea_engine.ledger import formatting

        if render:
            if in_place or len(files) != 1:
                raise protocol.UsageError("--render needs exactly one file and cannot be combined with --in-place.")
            answer.data = {"text": formatting.render_file(files[0], (prefix_width, num_width, currency_column))}
            return
        answer.data = formatting.format_files(
            files,
            in_place=in_place,
            prefix_width=prefix_width,
            num_width=num_width,
            currency_column=currency_column,
        )


@app.command()
def query(
    query_string: Annotated[str, typer.Argument(help="The BQL statement, dot command or stored query to run.")],
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to query.")],
    format: Annotated[
        str, typer.Option("--format", help="Result shape: json for columns and rows, or text, csv, beancount.")
    ] = "json",
    output: Annotated[
        Path | None,
        typer.Option(
            "--output", "-o", help="Write a rendered result here instead of into the envelope.", readable=False
        ),
    ] = None,
    numberify: Annotated[
        bool, typer.Option("--numberify", "-m", help="Split amounts into per-currency columns.")
    ] = False,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Answer even when the ledger has load errors.")
    ] = False,
    spreadsheet_safe: Annotated[
        bool, typer.Option("--spreadsheet-safe", help="Prefix formula-looking CSV text cells with '.")
    ] = False,
) -> None:
    """Run one query and answer with its result.

    `--format json` answers `{"columns": [...], "rows": [...]}` with amounts as
    strings, exact. Any other format answers `{"text": "..."}` holding upstream's own rendering,
    dispatched through the shell so `PRINT` prints directives rather
    than a `ROW(*)` table.

    Both shapes also carry `errors`, the ledger's load errors formatted as
    `file:line: message`. Without `--allow-errors` a ledger that does not load
    is a `validation` failure instead: a total computed from a broken ledger
    reads as authoritative and is not.
    """
    with protocol.answering("query") as answer:
        from bea_engine import query as bql

        resolved = _ledger(file)
        if format == "json":
            answer.data = bql.rows_answer(
                resolved,
                query_string,
                allow_errors=allow_errors,
                numberify=numberify,
            )
        else:
            answer.data = bql.text_answer(
                resolved,
                query_string,
                output=output,
                format=format,
                numberify=numberify,
                allow_errors=allow_errors,
                spreadsheet_safe=spreadsheet_safe,
            )


@app.command("list")
def list_directives(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to read.")],
    type: Annotated[str, typer.Option("--type", "-t", help="Directive type: transaction, open, balance, price, ...")],
    limit: Annotated[int, typer.Option("--limit", "-l", help="Maximum number of results.")] = 50,
    from_date: Annotated[str | None, typer.Option("--from-date", help="Earliest directive date, YYYY-MM-DD.")] = None,
    to_date: Annotated[str | None, typer.Option("--to-date", help="Latest directive date, YYYY-MM-DD.")] = None,
    account: Annotated[
        str | None, typer.Option("--account", "-a", help="Account substring, case-insensitive; account-bearing types.")
    ] = None,
    currency: Annotated[
        str | None, typer.Option("--currency", "-c", help="Exact currency, case-insensitive; price and commodity.")
    ] = None,
    kind: Annotated[
        str | None,
        typer.Option(
            "--kind",
            help="Exact event/custom type, case-insensitive (engine name; frontend exposes this as --type).",
        ),
    ] = None,
    flag: Annotated[str | None, typer.Option("--flag", help="Transaction flag, such as '!'.")] = None,
    search: Annotated[
        list[str] | None, typer.Option("--search", help="Text in a transaction's payee or narration; repeatable.")
    ] = None,
    tag: Annotated[
        list[str] | None,
        typer.Option("--tag", help="Transaction tag, with or without '#'; repeatable."),
    ] = None,
    link: Annotated[
        list[str] | None, typer.Option("--link", help="Transaction link, with or without '^'; repeatable.")
    ] = None,
    newest: Annotated[
        bool,
        typer.Option("--newest", help="Take the most recent directives, not the earliest."),
    ] = False,
    details: Annotated[
        bool, typer.Option("--details", help="Also render each transaction as Beancount syntax.")
    ] = False,
    on_disk: Annotated[
        bool,
        typer.Option("--on-disk", help="Only directives written in a ledger file; hide plugin-synthesized rows."),
    ] = False,
) -> None:
    """Read one directive type out of a ledger.

    Answers `{"items": [...], "truncated": bool, "errors": [...]}`. Items are
    business JSON — dates as `YYYY-MM-DD`, amounts as strings — never Beancount
    objects. `truncated` says the limit cut the answer short.

    Unlike `check`, a ledger with load errors still answers: `errors` carries
    them, because whether a partial listing is acceptable depends on who is
    reading it, and only the caller knows that.
    """
    with protocol.answering("list") as answer:
        from bea_engine.ledger import listing

        answer.data = listing.answer(
            _ledger(file),
            type,
            limit=limit,
            from_date=_date("--from-date", from_date),
            to_date=_date("--to-date", to_date),
            account=account,
            currency=currency,
            kind=kind,
            flag=flag,
            search=list(search) if search else None,
            tags=list(tag) if tag else None,
            links=list(link) if link else None,
            newest=newest,
            details=details,
            on_disk_only=on_disk,
        )


@app.command()
def add(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file the write is validated against.")],
    type: Annotated[str, typer.Option("--type", "-t", help="Directive type: transaction, open, balance, price, ...")],
    request: Annotated[
        str, typer.Option("--request", help="The directive as JSON, or '-' to read that JSON from stdin.")
    ],
    into: Annotated[
        Path | None,
        typer.Option("--into", help="Write to this included file, relative to the root ledger.", readable=False),
    ] = None,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Accept semantic ledger errors; syntax must still be valid.")
    ] = False,
    strict_read: Annotated[
        bool, typer.Option("--strict-read", help="Refuse to read a ledger that has load errors (price only).")
    ] = False,
) -> None:
    """Validate a directive and append it to a ledger.

    Answers what reached the file: `{"written": 1, "directive": {...},
    "warnings": [...], "target": "/abs/path"}`. Nothing is written unless the
    whole ledger still loads afterwards, so a failure leaves every byte in
    place; `--allow-errors` accepts semantic errors but never bad syntax.

    `--request` is JSON holding what the customer typed — a posting such as
    `Assets:Stock 2 AAPL {100 USD}`, a balance tolerance, a typed metadata
    value — because reading those is Beancount's job. `src/bea_engine/README.md`
    documents the fields each type takes. Pass `-` to read the JSON from stdin,
    which is what a batch of transactions needs.
    """
    with protocol.answering("add") as answer:
        from bea_engine.ledger import adding, write

        ledger, into, redirect = write.write_through_root(_ledger(file), into)
        with _redirect_on_failure(redirect):
            answer.data = adding.answer(
                ledger,
                type,
                _request(request),
                into=into,
                allow_errors=allow_errors,
                strict_read=strict_read,
            )
        _report_redirect(answer.data, ledger, redirect, "warnings")


@app.command()
def update(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file the write is validated against.")],
    type: Annotated[str, typer.Option("--type", "-t", help="Directive type: transaction or transactions.")],
    request: Annotated[str, typer.Option("--request", help="The update as JSON, or '-' to read that JSON from stdin.")],
    into: Annotated[
        Path | None,
        typer.Option("--into", help="Constrain updates to an existing file, relative to the explicitly selected root."),
    ] = None,
    apply: Annotated[
        bool, typer.Option("--apply", help="Rewrite the entry; without it, preview the diff only.")
    ] = False,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Accept semantic ledger errors; syntax must still be valid.")
    ] = False,
) -> None:
    """Rewrite entries in place, previewed as a diff unless `--apply` writes them.

    A `transaction` request names its entry with `id` — an import-id, a
    `ref`, a bank ID, or `file:line` — and changes it with `account` (a bare
    account retargets the review queue's leg, `OLD=NEW` every posting at
    OLD), `flag`, `tags`, or `narration`. Only the entry's own lines change, so neighbours keep
    their bytes and the diff stays reviewable. Answers `{"id", "target",
    "lineno", "diff", "written", "warnings"}` with `written` 0 on a preview
    and 1 on an applied write. A `transactions` request carries `rows` of the
    same shape; valid rows always write, rejected rows never abort them, and
    any rejection exits 1 with per-row results.
    """
    with protocol.answering("update") as answer:
        from bea_engine.ledger import updating, write

        selected = _ledger(file)
        try:
            ledger, redirect = write.lookup_through_root(selected, into)
        except write.IncompleteRootSearch as exc:
            if type in updating.TYPES:
                import shlex

                original = "--from mapping" if type == "transactions" else "--id and change options"
                exc.details.append(
                    f"For bea update {type}, keep the original {original}; select the governing root with "
                    f"--file ROOT before update, and add --into {shlex.quote(str(selected))}."
                )
            raise
        with _redirect_on_failure(redirect):
            # Only the user's explicit selection constrains the entry. An
            # inferred leaf keeps the existing whole-root lookup behavior.
            answer.data = updating.answer(
                ledger, type, _request(request), into=into, apply=apply, allow_errors=allow_errors
            )
        _report_redirect(answer.data, ledger, redirect, "warnings")


@contextmanager
def _redirect_on_failure(redirect: str | None) -> Iterator[None]:
    """Say a refused write was checked against the root, as the answer would have.

    In the failure itself: a note on the helper's stderr is shown only on
    success, so a refused or partial write through an include never said it
    was checked against the root (w5/828). A partial write's result carries it
    in `warnings` too, as a whole one does.
    """
    try:
        yield
    except protocol.EngineError as exc:
        if redirect is not None:
            exc.details = [*exc.details, redirect]
            if isinstance(exc.result, dict):
                exc.result["warnings"] = [redirect, *(exc.result.get("warnings") or [])]
        raise


def _report_redirect(data: Any, ledger: Path, redirect: str | None, key: str) -> None:
    """Put a write's redirect through its root into the answer, where `--json` sees it (w5/613)."""
    if redirect is None or not isinstance(data, dict):
        return
    data[key] = [redirect, *(data.get(key) or [])]
    data["root"] = str(ledger)


@app.command()
def root(
    file: Annotated[Path, typer.Option("--file", "-f", help="The ledger file a write names.")],
) -> None:
    """The root ledger a write aimed at FILE is checked against, or null when FILE is the root.

    Answers `{"root", "into", "note"}`. Reads include lines only, never the
    ledger: the frontend asks before it reads import memory, which is kept
    per root (w5/613).
    """
    with protocol.answering("root") as answer:
        from bea_engine.ledger import write

        ledger, into, redirect = write.write_through_root(_ledger(file), None)
        answer.data = {
            "root": str(ledger) if into is not None else None,
            "into": str(into) if into is not None else None,
            "note": redirect,
        }


@app.command()
def append(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file the write is validated against.")],
    text: Annotated[
        str, typer.Option("--text", help="Raw Beancount directive text, or '-' to read that text from stdin.")
    ],
    into: Annotated[
        Path | None,
        typer.Option("--into", help="Write to this included file, relative to the root ledger.", readable=False),
    ] = None,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Accept semantic ledger errors; syntax must still be valid.")
    ] = False,
    dry_run: Annotated[
        bool,
        typer.Option("--dry-run", help="Validate only and return a snapshot token for a later commit."),
    ] = False,
    token: Annotated[
        str | None,
        typer.Option("--token", help="Snapshot token from a prior --dry-run; refuse if the ledger changed."),
    ] = None,
) -> None:
    """Validate and append raw Beancount directive text.

    For free-form ledger text rather than a typed `add`: the caller
    confirms with the user, and this command does the parse / validate / write.
    `--dry-run` answers `{"count", "target", "warnings", "token"}` without
    writing; a subsequent call with the same `--text` and that `--token`
    commits, or refuses with `conflict` if anything in the include graph
    changed while the user was confirming.
    """
    with protocol.answering("append") as answer:
        from bea_engine.ledger import appending, write

        ledger, into, redirect = write.write_through_root(_ledger(file), into)
        with _redirect_on_failure(redirect):
            answer.data = appending.answer(
                ledger,
                _text(text),
                into=into,
                allow_errors=allow_errors,
                dry_run=dry_run,
                token=appending.parse_token(token) if token is not None else None,
            )
        _report_redirect(answer.data, ledger, redirect, "warnings")


@app.command()
def report(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to report on.")],
    kind: Annotated[
        str,
        typer.Option(
            "--kind",
            "-k",
            help=(
                "Report: overview, income-statement, balance-sheet, trial-balance, "
                "holdings, register, capital-gains, cash-flow, or budget."
            ),
        ),
    ],
    conversion: Annotated[
        str | None, typer.Option("--conversion", "-x", help="Currency; defaults to the single operating currency.")
    ] = None,
    time: Annotated[
        str | None,
        typer.Option(
            "--time",
            "-t",
            help='Time filter: 2026, 2026-Q3, 2026-08, month, month-1 (last month), or "2026-01 - 2026-06"',
        ),
    ] = None,
    account: Annotated[
        str | None, typer.Option("--account", "-a", help="Account filter: a parent account or a regular expression")
    ] = None,
    interval: Annotated[str, typer.Option("--interval", "-i", help="Reporting interval")] = "monthly",
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Answer even when the ledger has load errors or missing prices.")
    ] = False,
    group_by: Annotated[str, typer.Option("--group-by", help="Holdings grouping: account or commodity.")] = "account",
    from_date: Annotated[
        str | None, typer.Option("--from-date", help="Include entries on or after YYYY-MM-DD.")
    ] = None,
    to_date: Annotated[str | None, typer.Option("--to-date", help="Include entries on or before YYYY-MM-DD.")] = None,
) -> None:
    """Compute one financial report and answer with its JSON-ready payload.

    Answers the same shapes `bea report … --json` has always emitted: metadata
    (period, conversion, valuation), account trees, interval series, and
    `display_precision` for human rounding. Amounts are strings; dates are ISO.
    """
    with protocol.answering("report") as answer:
        from bea_engine import report as reports

        ledger = _ledger(file)
        answer.too_deep = lambda: reports.too_deep(ledger)
        answer.data = reports.answer(
            ledger,
            kind,
            conversion=conversion,
            time=time,
            account=account,
            interval=interval,
            allow_errors=allow_errors,
            group_by=group_by,
            from_date=from_date,
            to_date=to_date,
        )


@app.command()
def balance(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to report on.")],
    accounts: Annotated[
        list[str] | None, typer.Argument(help="Account substrings; case-insensitive. Omit for the trial balance.")
    ] = None,
    conversion: Annotated[
        str | None, typer.Option("--conversion", "-x", help="Currency; defaults to the single operating currency.")
    ] = None,
    time: Annotated[
        str | None,
        typer.Option(
            "--time",
            "-t",
            help='Time filter: 2026, 2026-Q3, 2026-08, month, month-1 (last month), or "2026-01 - 2026-06"',
        ),
    ] = None,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Answer even when the ledger has load errors or missing prices.")
    ] = False,
) -> None:
    """Compute filtered account balances (or the trial balance) as JSON.

    Same payload as `bea balance --json`: five account-type trees (possibly
    pruned), valuation metadata, and display precision. With no account terms,
    every open account is included.
    """
    with protocol.answering("balance") as answer:
        from bea_engine import report as reports

        ledger = _ledger(file)
        answer.too_deep = lambda: reports.too_deep(ledger)
        answer.data = reports.answer(
            ledger,
            "balances",
            conversion=conversion,
            time=time,
            accounts=list(accounts) if accounts else None,
            allow_errors=allow_errors,
        )


@app.command("init")
def init_ledger(
    file: Annotated[Path, typer.Option("--file", "-f", help="New ledger file to create (must not already exist).")],
    currency: Annotated[str, typer.Option("--currency", "-c", help="Operating currency, e.g. USD or EUR.")],
    date: Annotated[str, typer.Option("--date", help="Earliest history/opening date YYYY-MM-DD.")],
    opening_balance: Annotated[
        list[str] | None,
        typer.Option("--opening-balance", help="'ACCOUNT NUMBER' in the operating currency; repeat for each account."),
    ] = None,
    preset: Annotated[
        str | None,
        typer.Option("--preset", help="Setup-catalog preset id, e.g. personal@1 (ADR026); replaces the fixed chart."),
    ] = None,
    title: Annotated[str | None, typer.Option("--title", help="Ledger title for a preset ledger.")] = None,
    module: Annotated[
        list[str] | None,
        typer.Option("--module", help="Setup-catalog module id for a personal@1 ledger; repeat for each module."),
    ] = None,
    property_name: Annotated[
        str | None, typer.Option("--property-name", help="Property account component for rental-property@1.")
    ] = None,
) -> None:
    """Create a starter personal ledger with common accounts.

    Answers `{"created": "...", "currency": "...", "date": "...", "accounts": [...]}`.
    The file is created atomically after validation; it never overwrites.
    """
    with protocol.answering("init") as answer:
        from bea_engine import initiating

        if preset is not None:
            answer.data = initiating.answer_preset(
                expand_path(file, "--file").absolute(),
                preset=preset,
                title=title,
                currency=currency,
                date=date,
                opening_balances=list(opening_balance) if opening_balance else None,
                modules=list(module) if module else None,
                property_name=property_name,
            )
        else:
            if module or property_name is not None:
                raise protocol.UsageError("--module and --property-name are only meaningful with --preset personal@1.")
            answer.data = initiating.answer(
                expand_path(file, "--file").absolute(),
                currency=currency,
                date=date,
                opening_balances=list(opening_balance) if opening_balance else None,
            )


@app.command("import")
def import_entries(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to import into.")],
    source: Annotated[Path, typer.Option("--source", help="Bank/card export file.")],
    csv_mapping: Annotated[
        str | None, typer.Option("--csv", help="Column mapping (date=Date,amount=Amount,...); no Python importer.")
    ] = None,
    csv_account: Annotated[
        str | None, typer.Option("--account", help="Source account for --csv or --ofx rows.")
    ] = None,
    ofx: Annotated[bool, typer.Option("--ofx", help="Read an OFX/QFX export; no Python importer.")] = False,
    date_format: Annotated[str | None, typer.Option("--date-format", help="strptime date format for --csv.")] = None,
    delimiter: Annotated[
        str | None, typer.Option("--delimiter", help="CSV field delimiter for --csv: ',', ';', '|', or 'tab'.")
    ] = None,
    encoding: Annotated[
        str | None, typer.Option("--encoding", help="CSV text encoding for --csv: utf-8, cp1252, or latin-1.")
    ] = None,
    decimal: Annotated[
        str | None,
        typer.Option("--decimal", help="Decimal convention for --csv amounts: 'comma' or 'point'."),
    ] = None,
    skip: Annotated[int, typer.Option("--skip", help="Leading rows to skip before the --csv header.")] = 0,
    no_header: Annotated[
        bool, typer.Option("--no-header", help="The --csv file has no header row; the mapping names positions.")
    ] = False,
    rules_file: Annotated[
        Path | None, typer.Option("--rules", help="TOML categorization rules for --csv or --ofx rows.", readable=False)
    ] = None,
    default_account: Annotated[
        str | None, typer.Option("--default-account", help="Counter account for unmatched --csv or --ofx rows.")
    ] = None,
    config: Annotated[Path | None, typer.Option("--config", help="Python CONFIG file of Beangulp importers.")] = None,
    importer_name: Annotated[str | None, typer.Option("--importer", help="Importer name when multiple match.")] = None,
    apply: Annotated[bool, typer.Option("--apply", help="Validate and write the previewed entries.")] = False,
    duplicates: Annotated[
        str, typer.Option("--duplicates", help="Decision for possible duplicates: review, skip, or include.")
    ] = "review",
    id_key: Annotated[
        list[str] | None, typer.Option("--id-key", help="Stable bank ID metadata key; repeatable.")
    ] = None,
    into: Annotated[
        Path | None,
        typer.Option("--into", help="Write to an included file, relative to the root ledger.", readable=False),
    ] = None,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Accept semantic ledger errors; syntax must still be valid.")
    ] = False,
    config_source: Annotated[
        str, typer.Option("--config-source", help="Label for how the importer/mapping was chosen (for the preview).")
    ] = "--config",
    delimiter_source: Annotated[
        str,
        typer.Option(
            "--delimiter-source", help="Where the delimiter was given: --delimiter or --csv, or detected in the file."
        ),
    ] = "--delimiter",
    time_per_row: Annotated[
        bool,
        typer.Option(
            "--time-per-row",
            help="Read each --csv date cell's time of day on its own; --date-format's date reads the date.",
        ),
    ] = False,
    recalled_settings: Annotated[
        str | None,
        typer.Option("--recalled-settings", help="On a remembered --csv run, the flags its advice must repeat."),
    ] = None,
    remembered: Annotated[
        str | None,
        typer.Option("--remembered", help="What import memory, not the command line, supplied: a JSON object."),
    ] = None,
    sign_advice: Annotated[
        str | None,
        typer.Option(
            "--sign-advice",
            help="With no sign= chosen for the --csv file: the --csv value its note offers to read it ledger-signed.",
        ),
    ] = None,
) -> None:
    """Extract bank-export entries, review duplicates, optionally append.

    Answers the same preview payload `bea import --json` has always emitted:
    rows with status/reason/entry text, ready/written counts, validation
    errors/warnings, and a unified diff. Exact import-id matches are always
    skipped; `--duplicates` only decides possible (fingerprint) matches.
    """
    with protocol.answering("import") as answer:
        from bea_engine import importing
        from bea_engine.ledger import write

        ledger, into, redirect = write.write_through_root(_ledger(file), into)
        if redirect is not None:
            # The frontend resolves the root itself before reading its import
            # memory, so this is a direct caller's write through a leaf.
            protocol.note(redirect)
        # An apply decides its rows against the ledger it read, so it queues
        # behind other `bea` writers before that read rather than refusing
        # what one of them committed meanwhile (w5/183). The lock covers the
        # whole graph, not just root and target, so a write to an include in
        # another directory queues too (w5/869). A preview writes nothing and
        # takes no lock.
        with write.locked_graph(ledger, write.destination(ledger, into), deciding=True) if apply else nullcontext():
            answer.data = importing.answer(
                ledger,
                source,
                csv_mapping=csv_mapping,
                csv_account=csv_account,
                ofx=ofx,
                date_format=date_format,
                delimiter=delimiter,
                encoding=encoding,
                decimal=decimal,
                skip=skip,
                headerless=no_header,
                rules_file=rules_file,
                default_account=default_account,
                config=config,
                importer_name=importer_name,
                apply=apply,
                duplicates=duplicates,
                id_keys=list(id_key) if id_key else None,
                into=into,
                allow_errors=allow_errors,
                config_source="--ofx" if ofx else config_source,
                delimiter_source=delimiter_source,
                time_per_row=time_per_row,
                recalled_settings=recalled_settings,
                remembered=remembered,
                sign_advice=sign_advice,
            )


@app.command("importer-recognizes")
def importer_recognizes(
    config: Annotated[Path, typer.Option("--config", help="Python CONFIG file of Beangulp importers.")],
    source: Annotated[Path, typer.Option("--source", help="Bank/card export file.")],
) -> None:
    """Whether a Python importer recognizes an export, without a ledger and without extracting a row.

    Answers `{"recognized": bool | null}`, null when the configuration cannot
    say: it does not load, or an `identify()` raises. The frontend asks when
    bea can read an OFX file itself and the ledger remembers importers too.
    """
    with protocol.answering("importer-recognizes") as answer:
        from bea_engine import importing

        answer.data = {"recognized": importing.recognized(config, source)}


@app.command("remembered-accounts")
def remembered_accounts(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to read.")],
    account: Annotated[list[str], typer.Option("--account", help="An account import memory names; repeat for each.")],
) -> None:
    """What the accounts of remembered import settings are in a ledger today.

    Answers `{"complete": bool, "accounts": {name: {"opened", "closed",
    "held_by"}}}`: `closed` is the date of its close, if any, and `held_by`
    the accounts that hold the entries once imported into a name that is not
    open. `complete` is false when a file, include or plugin was not read, so
    a missing `open` proves nothing. The frontend asks only when settings of
    several accounts, or of another than the one typed, read a header row.
    """
    with protocol.answering("remembered-accounts") as answer:
        from bea_engine import remembered

        answer.data = remembered.answer(_ledger(file), account)


@app.command()
def shell(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to query.")],
    format: Annotated[str, typer.Option("--format", help="Query output format.")] = "text",
    output: Annotated[Path | None, typer.Option("--output", "-o", help="Query output file.", readable=False)] = None,
    numberify: Annotated[
        bool, typer.Option("--numberify", "-m", help="Split amounts into per-currency columns.")
    ] = False,
    no_errors: Annotated[bool, typer.Option("--no-errors", "-q", help="Do not report load errors on startup.")] = False,
    allow_errors: Annotated[
        bool, typer.Option("--allow-errors", help="Open the shell even when the ledger does not load cleanly.")
    ] = False,
    spreadsheet_safe: Annotated[
        bool, typer.Option("--spreadsheet-safe", help="Prefix formula-looking CSV text cells with '.")
    ] = False,
    debug: Annotated[bool, typer.Option("--debug", help="Print a traceback after a query's explanation.")] = False,
) -> None:
    """Open the interactive query shell on this terminal.

    The one exception to the envelope contract: this command streams to stdout
    and reads stdin, because that is what an interactive session is. It is the
    shell `bean-query` opens, with its dot commands, readline and pager, plus
    the exact-path and result-precision fixes in `bea_engine.query`.
    """
    import sys

    from bea_engine import query as bql
    from bea_engine import stopping

    stopping.interactive()
    try:
        ledger = _ledger(file)
        # Inside the handler as well: a strict read refuses the session itself,
        # and that refusal is an ordinary message, not a crash.
        bql.interactive(
            ledger,
            format=format,
            output=output,
            numberify=numberify,
            show_errors=not no_errors,
            allow_errors=allow_errors,
            spreadsheet_safe=spreadsheet_safe,
            debug=debug,
        )
    except protocol.EngineError as exc:
        # No envelope to put it in, so it reads like any other program's
        # complaint. `bea` resolves the ledger before it gets here, so this is
        # for someone running the helper directly.
        print(f"error: {exc}", file=sys.stderr)
        for detail in exc.details or ():
            print(f"  {detail}", file=sys.stderr)
        raise SystemExit(exc.exit_code) from None


def _source_io_failure(exc: OSError) -> int:
    """Report an I/O failure on a native source in one line; the exit status to use (w5/250).

    Upstream opens what `--source` names with no guard of its own, so an
    unreadable file reached the helper's exception printer as a traceback
    through bea's engine files. A refused permission is the filesystem's
    answer (3); anything else is a source that cannot be read (1).
    """
    named = f": '{exc.filename}'" if exc.filename else ""
    protocol.note(f"error: Cannot read the --source{named}: {exc.strerror or type(exc).__name__}.")
    return protocol.EXIT_AUTH if isinstance(exc, PermissionError) else protocol.EXIT_VALIDATION


@app.command("source-shell")
def source_shell(
    source: Annotated[str, typer.Argument(help="Native Beanquery source URI or ledger path.")],
    format: Annotated[str, typer.Option("--format", help="Query output format.")] = "text",
    output: Annotated[Path | None, typer.Option("--output", "-o", help="Query output file.", readable=False)] = None,
    numberify: Annotated[bool, typer.Option("--numberify", "-m")] = False,
    no_errors: Annotated[bool, typer.Option("--no-errors", "-q")] = False,
    debug: Annotated[bool, typer.Option("--debug")] = False,
) -> None:
    """Stream a native query shell with protection for its input files."""
    from bea_engine import query as bql
    from bea_engine import stopping

    stopping.interactive()
    try:
        bql.native_interactive(
            source, format=format, output=output, numberify=numberify, show_errors=not no_errors, debug=debug
        )
    except protocol.EngineError as exc:
        protocol.note(str(exc))
        raise SystemExit(exc.exit_code) from None
    except OSError as exc:
        if debug or isinstance(exc, BrokenPipeError):
            raise
        raise SystemExit(_source_io_failure(exc)) from None


@app.command("source-query")
def source_query(
    source: Annotated[str, typer.Argument(help="Native Beanquery source URI or ledger path.")],
    query_string: Annotated[str, typer.Argument(help="The BQL statement, dot command or stored query to run.")],
    format: Annotated[str, typer.Option("--format", help="Query output format.")] = "text",
    output: Annotated[Path | None, typer.Option("--output", "-o", help="Query output file.", readable=False)] = None,
    numberify: Annotated[bool, typer.Option("--numberify", "-m")] = False,
    no_errors: Annotated[bool, typer.Option("--no-errors", "-q")] = False,
    debug: Annotated[bool, typer.Option("--debug")] = False,
) -> None:
    """Run one native query, streaming upstream's rendering, with a failing status for usage errors."""
    import traceback

    from bea_engine import query as bql

    try:
        bql.native_one_shot(
            source, query_string, format=format, output=output, numberify=numberify, show_errors=not no_errors
        )
    except protocol.EngineError as exc:
        # Upstream's own spelling of a failure, now with a failing status.
        protocol.note(f"error: {exc}")
        for detail in exc.details or ():
            protocol.note(f"  {detail}")
        raise SystemExit(exc.exit_code) from None
    except BrokenPipeError:
        raise
    except OSError as exc:
        raise SystemExit(_source_io_failure(exc)) from None
    except Exception as exc:
        # Anything else upstream raised: one line, the stack only under `--debug` (w5/472).
        if debug:
            protocol.note("".join(traceback.format_exception(exc)).rstrip())
            protocol.note(f"error: {bql.unexpected_failure(exc)}")
        else:
            protocol.note(f"error: {bql.unexpected_failure(exc)} Pass --debug before the command for a traceback.")
        raise SystemExit(protocol.EXIT_VALIDATION) from None


@app.command(
    "scoped",
    context_settings={"allow_extra_args": True, "ignore_unknown_options": True},
)
def scoped_command(
    ctx: typer.Context,
    op: Annotated[str, typer.Argument(help="bean-doctor operation, such as region or linked.")],
) -> None:
    """Run `bean-doctor region` / `linked`, numbering balances from the scope.

    Like `shell`, this streams upstream's own output rather than an envelope:
    `bea` captures it, and the tree upstream prints is the answer.

    `roundtrip` always runs here, where no file is decrypted for it (w1/694).
    Any other operation does when its ledger carries a BOM or a non-NFC account
    name, which only this process reads as `bea` does (w5/135).
    """
    from bea_engine import scoped

    raise SystemExit(scoped.run(op, list(ctx.args)))


@app.command(
    "bean-check",
    context_settings={"allow_extra_args": True, "ignore_unknown_options": True},
)
def bean_check_command(ctx: typer.Context) -> None:
    """Run upstream's `bean-check` over bea's load, for a ledger its own executable reports wrongly.

    That is an encrypted root, which it names in no error (w1/693), and a
    plugin's error it cannot print (w1/715).

    Like `scoped`, this streams upstream's own output and answers with its exit
    status rather than an envelope.
    """
    from bea_engine import scoped

    raise SystemExit(scoped.check(list(ctx.args)))


@app.command("version")
def version_command() -> None:
    """Report the engine version, for provisioning to confirm what it installed."""
    with protocol.answering("version") as answer:
        answer.data = {"version": version()}


@app.command("price-status")
def price_status(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to inspect.")],
) -> None:
    """Report every managed price include in the ledger with its freshness.

    Answers `{"sources": [...], "refused": [...], "errors": [...]}`: one
    record per resolved URL with alias, revision, observed-at, latest price date,
    fetched-at, next refresh, freshness computed at read time, shadowed count,
    and the last error when any; one `{url, reason}` per URL include the
    origin policy refused, which is never fetched; plus the load's own errors
    for the frontend to banner. Status never fails on ledger errors; only
    strict mode fails it, on a source that is unavailable, stale, or serving
    cached prices after a failed refresh.
    """
    with protocol.answering("price-status") as answer:
        from bea_engine import managed_load
        from bea_engine.ledger.write import LedgerSnapshot
        from bea_engine.query import format_errors

        ledger = _ledger(file)
        loaded = managed_load.load_with_sources(ledger)
        refused = managed_load.refused_includes(LedgerSnapshot.capture(ledger))
        answer.data = {
            "sources": [managed_load.source_json(source) for source in loaded.sources],
            "refused": [{"url": url, "reason": reason} for url, reason in refused.items()],
            "errors": format_errors(loaded.errors, ledger),
        }


@app.command("price-refresh")
def price_refresh(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to refresh.")],
) -> None:
    """Zero every managed source window and re-resolve, reporting what changed.

    Answers `{"sources": [...], "changed": [...], "errors": [...]}`: the
    fresh status records, one `{url, alias, previous_revision, revision}` per
    source whose serving revision differs from before the refresh, and the
    load's own errors for the frontend to banner.
    """
    with protocol.answering("price-refresh") as answer:
        from bea_engine import managed_load
        from bea_engine.managed_price_cache import cache_write_problem, feed_dir, zero_next_refresh
        from bea_engine.query import format_errors

        root = _ledger(file)
        # The before-read never fails: it only records previous revisions, and
        # strict mode judges the re-resolved state below, not the stale one.
        before = managed_load.cached_revisions(root)
        if managed_load._env_flag(managed_load.OFFLINE_ENV):
            raise protocol.UsageError("price refresh requires network access; remove --offline.")
        for url in before:
            try:
                zero_next_refresh(url)
            except OSError as error:
                raise protocol.LedgerError(
                    f"Cannot refresh {url}: {cache_write_problem(error, feed_dir(url) / 'head.json')}."
                ) from error
        # Collect every source outcome even in strict mode. The frontend fails
        # explicit refreshes with the full result instead of losing later sources.
        loaded = managed_load.load_with_sources(root, strict=False)
        after = {source.url: source for source in loaded.sources}
        answer.data = {
            "strict_prices": managed_load._env_flag(managed_load.STRICT_ENV),
            "sources": [managed_load.source_json(source) for source in loaded.sources],
            "changed": [
                {
                    "url": url,
                    "alias": source.alias,
                    "previous_revision": before.get(url),
                    "revision": source.revision,
                }
                for url, source in sorted(after.items())
                if source.revision != before.get(url)
            ],
            "errors": format_errors(loaded.errors, root),
        }


@app.command("price-export")
def price_export(
    file: Annotated[Path, typer.Option("--file", "-f", help="Root ledger file to export.")],
    output: Annotated[
        Path | None, typer.Option("--output", "-o", help="Directory for the portable copy.", readable=False)
    ] = None,
    allow_errors: Annotated[
        bool,
        typer.Option("--allow-errors", help="Export unavailable sources with their marker alone."),
    ] = False,
    force: Annotated[
        bool,
        typer.Option("--force", help="Overwrite files already at the export's destinations."),
    ] = False,
) -> None:
    """Snapshot the ledger with local price files and relative includes.

    Answers `{"output": ..., "files": [...], "overwritten": [...], "sources": [...], "errors": [...]}`.
    An unavailable source refuses the export naming it unless `--allow-errors`
    carries the marker alone; a destination that already holds a file refuses it
    unless `--force`.
    """
    with protocol.answering("price-export") as answer:
        from bea_engine import managed_load
        from bea_engine.query import format_errors

        ledger = _ledger(file)
        exported = managed_load.export_portable(ledger, output, allow_errors=allow_errors, force=force)
        answer.data = {
            "output": str(exported.output),
            "files": list(exported.files),
            "overwritten": list(exported.overwritten),
            "sources": [managed_load.source_json(source) for source in exported.sources],
            "errors": format_errors(exported.errors, ledger),
        }


def _ledger(file: Path) -> Path:
    """The ledger as an absolute path, or a usage failure naming what is wrong.

    Absolute because Beancount's loader asserts on a relative entry path and
    resolves every `include` against it — lexically, like the loader's own
    `abspath`, so a symlinked root keeps its includes beside the link (w1/056).
    """
    if not file.exists():
        raise protocol.UsageError(f"No ledger file at '{file}'.")
    if not file.is_file():
        raise protocol.UsageError(f"Ledger path '{file}' is not a regular file.")
    return Path(os.path.abspath(file))


def _date(option: str, value: str | None) -> Any:
    """An optional `YYYY-MM-DD` filter, or a usage failure naming the option."""
    if value is None:
        return None
    import datetime

    try:
        return datetime.date.fromisoformat(value)
    except ValueError:
        raise protocol.UsageError(f"{option} must be a date in YYYY-MM-DD form, not {value!r}.") from None


def _request(value: str) -> dict[str, Any]:
    """The JSON request object, from argv or from stdin when it is `-`.

    stdin because a batch of transactions does not fit in an argument list, and
    because a request read from a pipe needs no shell quoting at all.
    """
    text = _text(value)
    try:
        from bea_engine.amounts import JsonFloat, restore_json_float

        request = json.loads(text, parse_float=JsonFloat, object_hook=restore_json_float)
    except ValueError as exc:
        raise protocol.UsageError(f"--request is not valid JSON: {exc}.") from None
    if not isinstance(request, dict):
        raise protocol.UsageError(f"--request must be a JSON object, not {type(request).__name__}.")
    return request


def _text(value: str) -> str:
    """A text payload from argv, or from stdin when it is `-`."""
    import sys

    return sys.stdin.read() if value == "-" else value


def _written_document_path(entry: Any) -> str | None:
    """The path string a document directive's source line spells, or None when unreadable."""
    import re

    source, lineno = entry.meta.get("filename"), entry.meta.get("lineno")
    if not isinstance(source, str) or not isinstance(lineno, int) or lineno < 1:
        return None
    try:
        # From bytes: `read_text` would turn a lone `\r` into an extra line.
        lines = Path(source).read_bytes().decode("utf-8-sig").split("\n")
    except (OSError, UnicodeDecodeError):
        return None
    if lineno > len(lines):
        return None
    match = re.search(r'\bdocument\s+[^\s"]+\s*"((?:[^"\\]|\\.)*)"', lines[lineno - 1])
    return match.group(1).replace('\\"', '"').replace("\\\\", "\\") if match else None


def _validate(file: Path, *, documents_only: bool = False) -> dict[str, Any]:
    import os.path

    from beancount.core.data import Document

    from bea_engine.compat import is_reserved_location
    from bea_engine.managed_load import (
        data_type_errors,
        is_booking_failure,
        is_encrypted_url_include,
        is_valueless_custom,
        unprinted_by_bean_check,
    )
    from bea_engine.query import (
        backslash_document,
        closing_assertion,
        default_root_errors,
        documents_error,
        documents_options,
        dropped_zero_divisor,
        format_error,
        format_errors,
        is_plugin_failure,
        is_unlocated_include,
        unclosed_push,
        unlocated_occurrences,
    )
    from fava.core.loader import load_file

    entries, errors, options = load_file(str(file))
    # Whether native `bean-check` would accept this ledger as loaded: its own
    # loader errors plus the validations it adds for `check`. With no
    # bean-check option to honor, a clean answer spares the frontend a second
    # load that would run every plugin again (w5/430).
    validation_errors = data_type_errors(entries, options)
    clean = not errors and not validation_errors

    from bea_engine.ledger.write import root_read_hint

    hint = root_read_hint(file) if errors else None
    # bean-check's own validations count here too: a plugin's malformed
    # entries failed text `check` and passed `--json check`, the verdict
    # scripts gate on (w5/493). `--documents-only` leaves them to bean-check.
    found = [*errors, *validation_errors]
    if found and not documents_only:
        raise protocol.LedgerError(
            f"{file}: {len(found)} error(s).",
            details=[*format_errors(found, file), *([hint] if hint else [])],
        )
    failed = [format_error(error, ledger_file=file) for error in errors if is_plugin_failure(error)]
    unbookable = [format_error(error, ledger_file=file) for error in errors if is_booking_failure(error)]
    reserved = [format_error(error, ledger_file=file) for error in errors if is_reserved_location(error)]
    # bean-check reports an include that matches nothing (w1/269), or that
    # loads a file a second time (w1/273), at `<load>:0`: no file or line.
    # So it does a URL include inside an encrypted member (w1/512).
    includes = format_errors(
        [error for error in errors if is_unlocated_include(error) or is_encrypted_url_include(error)], file
    )
    # A `custom` with no values fails bean-check's pad plugin at `<load>:0`,
    # and every balance a pad covers with it (w1/299).
    customs = [format_error(error, ledger_file=file) for error in errors if is_valueless_custom(error)]
    # A `pushtag` or `pushmeta` never closed: bean-check reports it at line 0
    # of its file (w1/345).
    pushes = [f"{path}:{line}: {text}" for path, line, text in filter(None, map(unclosed_push, errors))]
    # A missing `option "documents"` folder or a misdated file in one, at
    # line 0 of the root, and a `check_closing` assertion at
    # `<check_closing>:0` (w1/459).
    line_zero = [
        f"{located[0]}:{located[1]}: {located[2]}"
        for error, occurrence in zip(errors, unlocated_occurrences(errors), strict=True)
        if (located := documents_error(error, occurrence) or closing_assertion(error, file))
    ]
    # A zero divisor whose result feeds more arithmetic: bean-check prints
    # CPython's `SystemError` at its line (w1/489).
    divisors = [line for line in map(dropped_zero_divisor, errors) if line is not None]
    # A `document` missing only for the `\` in its path: bean-check names the
    # path as Beancount built it, never the `/` spelling that names the file
    # (w1/591).
    backslashed = [f"{path}:{line}: {text}" for path, line, text in filter(None, map(backslash_document, errors))]
    # An included file that refuses a root the root file renames: bean-check
    # never says that Beancount applies `option "name_*"` per file (w1/600).
    renamed = default_root_errors(errors, file)
    # An error a plugin returned without the fields Beancount asks for:
    # bean-check stops at it with a traceback, before the errors after it (w1/715).
    unprintable = sorted(
        {form for error in found for form in unprinted_by_bean_check(error)} if options.get("plugin") else ()
    )
    if (
        failed
        or unbookable
        or reserved
        or includes
        or customs
        or pushes
        or line_zero
        or divisors
        or backslashed
        or renamed
        or unprintable
    ):
        # bean-check prints these as a traceback at `<load>:0`, raises on the
        # transaction booking cannot do the arithmetic for (w5/538), or accepts
        # metadata that overwrites an entry's location (w5/630); the caller,
        # which knows the options bean-check was given, picks the lines to show (w5/256).
        # A list that stands in for bean-check's own holds what its validations find, too.
        worded = format_errors(found if unprintable else errors, file)
        return {
            "valid": False,
            "errors": worded,
            "plugin_failures": failed,
            "booking_failures": unbookable,
            "valueless_customs": customs,
            "reserved_keys": reserved,
            "include_errors": includes,
            "unclosed_pushes": pushes,
            "line_zero_errors": line_zero,
            "zero_divisors": divisors,
            "backslash_documents": backslashed,
            "renamed_roots": [worded[index] for index in renamed],
            "unprintable": unprintable,
            "root_hint": hint,
            "clean": False,
        }

    from bea_engine.ledger.text import outside_ledger_tree

    root = file.parent.resolve()
    # Where Beancount searches each `option "documents"` value: relative to
    # the root ledger, the only file whose options it reads.
    folders = {value: Path(os.path.abspath(os.path.join(file.parent, value))) for value in options.get("documents", [])}
    discovered: dict[str, int] = {}
    portable: list[str] = []
    for entry in entries:
        if not isinstance(entry, Document):
            continue
        path = Path(entry.filename)
        # Beancount makes every document path absolute on load, so a relative
        # `../x.pdf` arrives here resolved too; the containment rule is the
        # one `add document` applies, and the message quotes the source text.
        if not path.is_absolute() or not outside_ledger_tree(path, root):
            continue
        # A document Beancount found in an `option "documents"` folder has no
        # directive and no written path, only line 0 of the root ledger: the
        # finding belongs to the option, once, however many files it holds.
        option = next((v for v, folder in folders.items() if path.is_relative_to(folder)), None)
        if entry.meta.get("lineno") == 0 and option is not None:
            discovered[option] = discovered.get(option, 0) + 1
            continue
        written = _written_document_path(entry) or entry.filename
        portable.append(
            f"{entry.meta.get('filename', file)}:{entry.meta.get('lineno', '?')}: "
            f"Document path {written!r} resolves to {str(path.resolve())!r}, outside the ledger "
            f"directory {root}. Move the file under the ledger directory and use a relative path "
            "so copies stay portable."
        )
    option_lines = documents_options(file)
    for value, count in discovered.items():
        lineno = next((line for line, spelled, _ in option_lines if spelled == value), None)
        where = f"{file}:{lineno}" if lineno is not None else str(file)
        portable.append(
            f'{where}: option "documents" {json.dumps(value, ensure_ascii=False)} resolves to '
            f"{str(folders[value].resolve())!r}, outside the ledger directory {root} "
            f"({count} document(s) found there). Move the folder under the ledger directory "
            "so copies stay portable."
        )
    if portable:
        raise protocol.LedgerError(
            f"{file}: {len(portable)} portable-document warning(s).",
            details=portable,
        )
    return {
        "valid": True,
        "errors": [],
        **({"root_hint": hint} if hint else {}),
        **({"clean": clean} if documents_only else {}),
    }
