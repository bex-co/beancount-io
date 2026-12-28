"""`bea price` — managed price status and refresh, or upstream `bean-price`.

`status` and `refresh` report the ledger's managed price includes; anything
else forwards to bean-price exactly as before (requires `bea engine enable
beanprice`). Recording a supplied quote remains `bea add price` and does not
need Beanprice.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import typer

from cli import context, output
from cli.config import default_entry
from cli.engine import launch
from cli.errors import LedgerError, UsageError, refuse_json, refuse_misplaced_global
from cli.native_command import ForwardingCommand
from cli.native_help import Declared, bea_declared, native_declared, native_options, native_value_options
from cli.paths import refuse_too_long_name
from cli.utils import single_line

#: `price`'s own verbs; anything else is forwarded to bean-price.
_VERBS = {
    "status": "List managed price sources with their freshness",
    "refresh": "Re-resolve managed price sources now",
    "export": "Snapshot a portable copy with local price files",
}


class PriceCommand(ForwardingCommand):
    """The `price` command, whose own verbs complete in place of file names (w5/421)."""

    def forwarded_options(self, ctx: Any) -> tuple[Declared, ...]:
        # bea's own options are `export`'s, and `status` and `refresh` take
        # none; anything else forwards to bean-price (w1/523).
        verb = ctx.args[0] if ctx.args else None
        if verb in _VERBS:
            return bea_declared("price") if verb == "export" else ()
        return native_declared("price")

    def shell_complete(self, ctx: Any, incomplete: str) -> list[Any]:
        from typer._click.shell_completion import CompletionItem

        items: list[Any] = super().shell_complete(ctx, incomplete)
        if ctx.args or incomplete.startswith("-"):
            return items
        return [CompletionItem(verb, help=text) for verb, text in _VERBS.items() if verb.startswith(incomplete)] + items


def price(ctx: typer.Context) -> None:
    """Inspect managed price includes, or fetch bean-price quotes.

    `status` lists every managed source with its freshness, revision, and
    errors; `refresh` re-resolves now and reports what changed; `export`
    snapshots a portable copy with local price files. Anything else forwards
    to bean-price (requires `bea engine enable beanprice`), so a quotes job
    file named `status` must be passed by path.
    """
    args = list(ctx.args)
    # Only status, refresh and export answer in JSON; `bea --json price FILE`,
    # the form the forward was sent to, is refused (w5/839).
    forwards = args[:1] not in (["status"], ["refresh"], ["export"])
    refuse_misplaced_global("price", args, native_options("price"), json_output=not forwards)
    if args[:1] == ["status"]:
        _status(args[1:])
        return
    if args[:1] == ["refresh"]:
        _refresh(args[1:])
        return
    if args[:1] == ["export"]:
        _export(args[1:])
        return
    context.current().require_network("price")
    refuse_json(
        "price",
        when="when it forwards to bean-price",
        hint="Run without --json to print price directives; bea price status, refresh and export answer in JSON.",
    )
    # bean-price loads a ledger named as a source file; its load cache goes
    # where every other load's does, not beside the ledger (w5/456).
    ledger = next((arg for arg in args if not arg.startswith("-") and os.path.isfile(arg)), None)
    if not _names_sources(args):
        # The ledger every other command reads is the default source, as it is
        # bean-check's FILENAME: `bea -f main.bean price -n` got bean-price's
        # "the following arguments are required: sources" (w1/587).
        selected = _selected_ledger()
        if selected is not None:
            ledger = str(selected)
            args = [ledger, *args]
    if ledger:
        code = launch.run_optional_native("beanprice", "bean-price", args, ledger=os.path.abspath(ledger))
    else:
        code = launch.run_optional_native("beanprice", "bean-price", args)
    raise typer.Exit(code)


def _names_sources(args: list[str]) -> bool:
    """Whether a bean-price argv names its own sources, or reads them as `-e` expressions.

    Read the way bean-price's argparse reads it: an option's value is not a
    source (`-d 2026-01-02`, `-d2026-01-02`, `--date=…`, `-nd …`), a long
    option may be cut to a prefix only it has, and anything after `--` is one.
    """
    declared = [names for names, _ in native_declared("price")]
    valued = native_value_options("price")
    expressions = next(names for names in declared if "-e" in names)
    index = 0
    while index < len(args):
        arg = args[index]
        index += 1
        if arg == "--":
            return index < len(args)
        if arg.startswith("--"):
            spelled, attached, _ = arg.partition("=")
            matched = [names for names in declared if spelled in names] or [
                names for names in declared if any(name.startswith(spelled) for name in names)
            ]
            option = matched[0] if len(matched) == 1 else ()
            if option == expressions:
                return True
            if valued.intersection(option) and not attached:
                index += 1
        elif arg.startswith("-") and arg != "-":
            for position, letter in enumerate(arg[1:], start=2):
                if f"-{letter}" in expressions:
                    return True
                if f"-{letter}" in valued:
                    if position == len(arg):  # Else the rest of the token is its value.
                        index += 1
                    break
        else:
            return True
    return False


def _selected_ledger() -> Path | None:
    """The ledger `--file`, `BEA_FILE` or the working directory selects; None when nothing does.

    A selected ledger that is missing is refused as everywhere else; with
    none selected or found, bean-price's own usage error answers.
    """
    current = context.current()
    if current.file is None and not os.environ.get("BEA_FILE") and default_entry() is None:
        return None
    return current.entry_file()


def _answer(argv: list[str], *, table_covers_sources: bool = False, writes: bool = False) -> dict[str, Any]:
    """The helper answer, with the load's own errors bannered, never raised.

    `price status` and `price refresh` show each managed source's state in
    their own table, so the load's "source unavailable … Run bea price status
    to inspect the source." told the user to run the command they had just
    run, and repeated the row below it (w5/354). There it is left out.
    """
    data = launch.helper_json(argv, writes=writes)
    errors = data.get("errors") or []
    if table_covers_sources:
        errors = [error for error in errors if "managed price source unavailable" not in str(error)]
    output.render_ledger_errors(errors, allow=True)
    return data


def _status(extra: list[str]) -> None:
    if extra:
        raise UsageError(f"bea price status takes no arguments; got: {' '.join(extra)}.")
    current = context.current()
    file = current.entry_file()
    data = _answer(["price-status", "--file", str(file)], table_covers_sources=True)
    sources: list[dict[str, Any]] = data["sources"]
    refused: list[dict[str, str]] = data.get("refused") or []
    if current.json_output:
        output.emit(
            {"sources": sources, "refused": refused},
            target=output.file_target(file),
            ledger_errors=[output.format_ledger_error(error) for error in data.get("errors") or []],
        )
        return
    # A refused URL include is still an include: "no managed price includes"
    # right below its refusal denied what the line above reported (w5/861).
    # The URL is the ledger's raw include text, so it is escaped as the table
    # below escapes its cells; JSON keeps it raw.
    if refused:
        typer.echo(f"Refused URL includes ({len(refused)}), never fetched:")
        for include in refused:
            typer.echo(f"  {single_line(include['url'])}: {single_line(include['reason'])}")
    if not sources:
        typer.echo("No usable managed price sources." if refused else "No managed price includes in this ledger.")
        return
    output.table(
        ["ALIAS", "FRESHNESS", "REVISION", "LATEST PRICE", "NEXT REFRESH", "SHADOWED", "ERROR"],
        [
            [
                str(source["alias"]),
                str(source["freshness"]),
                str(source["revision"] or "-"),
                str(source.get("latest_price_date") or "-"),
                str(source["next_refresh_at"] or "-"),
                str(source["shadowed_count"]),
                str(source["error"] or ""),
            ]
            for source in sources
        ],
    )


def _refresh(extra: list[str]) -> None:
    if extra:
        raise UsageError(f"bea price refresh takes no arguments; got: {' '.join(extra)}.")
    current = context.current()
    file = current.entry_file()
    data = _answer(["price-refresh", "--file", str(file)], table_covers_sources=True)
    sources: list[dict[str, Any]] = data["sources"]
    failed = [
        source
        for source in sources
        if source["error"]
        or source["freshness"] == "unavailable"
        or (data.get("strict_prices") and source["freshness"] == "stale")
    ]
    if failed:
        raise LedgerError(
            "Price refresh failed for " + ", ".join(source["alias"] for source in failed) + ".",
            details=[
                # The fetch messages end in a full stop, which read `….;` here (w5/379).
                f"{source['alias']}: {str(source['error'] or source['freshness']).rstrip('.')}; "
                f"serving revision {source['revision'] or 'none'}"
                for source in sources
            ],
            result={"sources": sources, "changed": data["changed"]},
        )
    if current.json_output:
        output.emit({"sources": sources, "changed": data["changed"]}, target=output.file_target(file))
        return
    if not sources:
        typer.echo("No managed price includes in this ledger.")
        return
    changed = {item["url"]: item for item in data["changed"]}
    for source in sources:
        alias = single_line(str(source["alias"]))
        if source["freshness"] == "unavailable":
            typer.echo(f"{alias}: still unavailable ({single_line(str(source['error'] or 'no cached revision'))})")
        elif source["url"] in changed:
            item = changed[source["url"]]
            before = single_line(str(item["previous_revision"] or "none"))
            typer.echo(f"{alias}: {before} → {single_line(str(item['revision']))}")
        else:
            typer.echo(f"{alias}: unchanged at {single_line(str(source['revision']))}")


def _export(args: list[str]) -> None:
    output_dir: str | None = None
    output_flag = ""
    allow_errors = False
    force = False
    pending = list(args)

    def take_output(flag: str, value: str) -> None:
        # Kept last, `-o first -o second` exported to `second` alone with exit
        # 0; every Typer command refuses two values for one option (w5/483).
        nonlocal output_dir, output_flag
        if output_dir is not None and value != output_dir:
            raise UsageError(
                f"Conflicting values for one option: {output_flag} {output_dir!r} and {flag} {value!r}. Pass it once."
            )
        output_dir, output_flag = value, flag

    while pending:
        arg = pending.pop(0)
        if arg in ("--output", "-o"):
            if not pending:
                raise UsageError("bea price export --output needs a directory.")
            value = pending.pop(0)
            # `-o ''` exported into the working directory (w5/387), which the
            # `--output=` spelling already refused.
            if not value.strip():
                raise UsageError(f"bea price export {arg} {value!r} is empty; name the directory to export into.")
            take_output(arg, value)
        elif arg.startswith("--output="):
            value = arg.split("=", 1)[1]
            if not value.strip():
                raise UsageError("bea price export --output needs a directory.")
            take_output("--output", value)
        elif arg.startswith("-o") and len(arg) > 2:
            # The attached spelling every Typer option accepts, `-o/abs/exp` (w5/852).
            value = arg[2:]
            if not value.strip():
                raise UsageError(f"bea price export -o {value!r} is empty; name the directory to export into.")
            take_output("-o", value)
        elif arg == "--allow-errors":
            allow_errors = True
        elif arg == "--force":
            force = True
        else:
            raise UsageError(f"bea price export takes only --output, --allow-errors and --force; got: {arg}.")
    current = context.current()
    file = current.entry_file()
    if output_dir is not None:
        # The export root holds a ledger every later command would refuse
        # to read; refuse it before anything is written, as `init`
        # does (w5/579, w5/794).
        context.refuse_expanding_ledger_path(output_dir)
        refuse_too_long_name(output_dir, output_flag)
    argv = ["price-export", "--file", str(file)]
    if output_dir is not None:
        argv += ["--output", output_dir]
    if allow_errors:
        argv.append("--allow-errors")
    if force:
        argv.append("--force")
    data = _answer(argv, writes=True)
    if current.json_output:
        output.emit(
            {
                "output": data["output"],
                "files": data["files"],
                "overwritten": data.get("overwritten") or [],
                "sources": data["sources"],
            },
            # Absolute, as every target path is: `-o exp` came back as `exp` (w5/324).
            target={**output.file_target(file), "into": os.path.abspath(data["output"])},
        )
        return
    files: list[str] = data["files"]
    output.success(f"Exported {len(files)} file{'s' if len(files) != 1 else ''} to {data['output']}.")
    overwritten: list[str] = data.get("overwritten") or []
    if overwritten:
        output.note(f"Overwrote {len(overwritten)} existing file(s) (--force): " + ", ".join(overwritten))
