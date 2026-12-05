"""The wire format between `bea` and `bea-engine`, and the errors it can carry.

One invocation writes exactly one JSON object to stdout and nothing else, so a
caller does a single read and a single parse. Failures use the same envelope
with `ok: false` rather than a second stream, because a caller that must decide
which stream to parse before it knows the outcome has a race, not a protocol.
stderr stays unstructured: progress, warnings, and whatever the engine's
dependencies print. It is never parsed.

The exit code repeats what the envelope says so a shell caller needs neither a
JSON parser nor stdout. Codes match `cli.errors` on the frontend side — 1 for a
ledger or validation failure, 2 for a bad invocation, 3 for a permission
refusal, 4 for a lost race with another writer — so the frontend can pass a
category straight through instead of translating one table into another.
"""

from __future__ import annotations

import dataclasses
import enum
import io
import json
import os
import sys
import tempfile
import traceback
from collections.abc import Callable, Iterator
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from dataclasses import dataclass, field
from typing import Any, NoReturn

EXIT_OK = 0
EXIT_VALIDATION = 1
EXIT_USAGE = 2
EXIT_AUTH = 3
EXIT_CONFLICT = 4


class EngineError(Exception):
    """A failure with a category the frontend can re-render without guessing.

    `details` carries the per-error lines a ledger failure produces, already
    formatted: the frontend has no Beancount objects to format for itself, and
    after the ADR014 migration it will have no Beancount at all.
    """

    category = "validation"
    exit_code = EXIT_VALIDATION

    def __init__(
        self,
        message: str,
        *,
        details: list[str] | None = None,
        ledger_errors: list[str] | None = None,
        result: dict[str, Any] | None = None,
        traceback: str | None = None,
    ) -> None:
        super().__init__(message)
        self.details = details or []
        # Tolerated load errors from an earlier successful read, distinct from
        # `details` which belong to this failure.
        self.ledger_errors = ledger_errors or []
        # Partial success payload (e.g. which rows of a batch were written).
        self.result = result
        # Child-process traceback for `--debug` when user importer code fails.
        self.traceback = traceback


class LedgerError(EngineError):
    """The ledger does not load, or a directive failed validation."""


class PluginExited(LedgerError):
    """A ledger plugin ended the load with `sys.exit`, so its transformations never finished.

    `errors` holds the loader's error for each such plugin, one per line of
    `details`, so a write that loaded a staged copy can refuse at the ledger's
    own plugin line instead of the copy's (w1/526).
    """

    def __init__(self, message: str, *, details: list[str], errors: list[Any]) -> None:
        super().__init__(message, details=details)
        self.errors = errors


class UndecodableLedger(LedgerError):
    """A ledger file the parser could not read as UTF-8; `path` names it as the load did."""

    def __init__(self, message: str, *, path: str) -> None:
        super().__init__(message)
        self.path = path


class StagingFailed(EngineError):
    """The filesystem would not take a staged copy: a full disk, a size limit.

    Not a `LedgerError`, though it shares the category and exit status. Batch
    writers read a `LedgerError` from validation as rows the ledger refused,
    so a full disk came back as "Pass --partial", every row "rejected" and an
    import that "would leave the ledger invalid" (w5/607).
    """


class UsageError(EngineError):
    """The invocation is wrong: a missing ledger, a bad argument."""

    category = "usage"
    exit_code = EXIT_USAGE


class EmptyStoredWindow(UsageError):
    """A stored query whose window covers no days: `.run *` skips it by name.

    Still a usage error under `.run NAME` (exit 2, naming the query) — only
    the `*` loop treats it as skippable, so one empty window stops no other
    stored query answering (w5/746).
    """


class AuthError(EngineError):
    """The filesystem refused: a read-only ledger, an unwritable destination."""

    category = "auth"
    exit_code = EXIT_AUTH


class ConflictError(EngineError):
    """Something else changed the ledger while this operation was running."""

    category = "conflict"
    exit_code = EXIT_CONFLICT


@dataclass
class Answer:
    """The business result a command fills in, published when its block exits."""

    data: dict[str, Any] = field(default_factory=dict)
    # The refusal to publish when the answer outruns Python's recursion limit.
    # Only the command knows what was nested — for a report, which account.
    # None when nothing plausibly nested that far: the recursion came from
    # elsewhere, and the generic failure below reports it honestly (w5/806).
    too_deep: Callable[[], EngineError | None] | None = None


@contextmanager
def capturing(logs: io.StringIO) -> Iterator[None]:
    """Collect Python and descriptor output from user plugins and importers."""
    with tempfile.TemporaryFile() as sink:
        saved: list[tuple[int, int]] = []
        for stream in (sys.stdout, sys.stderr):
            try:
                stream.flush()
                fd = stream.fileno()
            except (AttributeError, OSError, ValueError):
                continue
            if fd in (1, 2) and all(fd != kept for kept, _ in saved):
                saved.append((fd, os.dup(fd)))
                os.dup2(sink.fileno(), fd)
        try:
            with redirect_stdout(logs), redirect_stderr(logs):
                yield
        finally:
            for fd, copy_fd in saved:
                os.dup2(copy_fd, fd)
                os.close(copy_fd)
            sink.seek(0)
            logs.write(sink.read().decode("utf-8", "replace"))


@contextmanager
def answering(command: str) -> Iterator[Answer]:
    """Run a command body and publish exactly one envelope, whatever happens.

    An unexpected exception becomes a `validation` failure rather than a
    traceback on stderr with nothing on stdout: the frontend is a machine, and
    an empty stdout would tell it only that the protocol broke.
    """
    answer = Answer()
    try:
        with _stdout_reserved():
            yield answer
    except EngineError as exc:
        _write(_failure(command, exc))
        raise SystemExit(exc.exit_code) from None
    except Exception as exc:  # noqa: BLE001 - the protocol owes the caller an envelope
        if isinstance(exc, RecursionError) and answer.too_deep is not None:
            nested = answer.too_deep()
            if nested is not None:
                _write(_failure(command, nested))
                raise SystemExit(nested.exit_code) from None
        # The type and the engine-side traceback travel too: without them a
        # bare "month must be in 1..12" names neither what failed nor where,
        # and `--debug` could only show the frontend's own frames (w1/085).
        message = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
        _write(_failure(command, EngineError(message, traceback=traceback.format_exc())))
        raise SystemExit(EXIT_VALIDATION) from None
    try:
        _write({"engine": _version(), "command": command, "ok": True, "data": answer.data})
    except RecursionError:
        # Encoding walks the answer one frame per level, after the body has
        # returned; unanswered, the frontend could only report an engine that
        # "did not answer" and print this traceback as its evidence (w5/209).
        _refuse_nesting(command, answer)


def _refuse_nesting(command: str, answer: Answer) -> NoReturn:
    """Publish the failure for an answer too deeply nested to compute or encode."""
    error = answer.too_deep() if answer.too_deep is not None else None
    if error is None:
        error = EngineError("The result nests too deeply to encode as an answer.")
    _write(_failure(command, error))
    raise SystemExit(error.exit_code)


@contextmanager
def _stdout_reserved() -> Iterator[None]:
    """Point file descriptor 1 at stderr while a command body runs.

    The body runs user code — ledger plugins, importer configurations — and
    whatever it prints, through `print`, a child process or `os.write(1, …)`,
    would land in front of the envelope; the frontend then cannot parse the
    answer and reports a write that happened as an unknown outcome (w1/061).
    Swapping `sys.stdout` alone is not enough: a child process or a raw write
    inherits the descriptor, not the Python object. The descriptor comes back
    before the envelope is written, so the envelope is the only thing stdout
    carries. A stdout that is not descriptor 1 (an in-process caller that
    captured it) is left as it is.
    """
    try:
        reserved = sys.stdout.fileno() == 1
        diverted = sys.stderr.fileno()
    except (AttributeError, OSError, ValueError):
        reserved = False
    if not reserved:
        yield
        return
    sys.stdout.flush()
    saved = os.dup(1)
    try:
        os.dup2(diverted, 1)
        yield
    finally:
        try:
            sys.stdout.flush()
        except (OSError, ValueError):
            pass
        os.dup2(saved, 1)
        os.close(saved)


def note(message: str) -> None:
    """Progress for a person watching a slow load. stderr, so stdout stays parseable."""
    print(message, file=sys.stderr)


#: Opens a stderr line the frontend shows while the command is still running,
#: instead of holding it for the end with the rest. `cli.engine.launch` matches it.
NOTICE_PREFIX = "bea-engine-notice: "


def notice(message: str) -> None:
    """Tell a person the command is waiting on something, before the answer exists."""
    print(f"{NOTICE_PREFIX}{message}", file=sys.stderr, flush=True)


#: The whole command line when the real arguments follow on stdin instead.
#: `cli.engine.launch` sends it for arguments too long for an argument list.
ARGUMENTS_ON_STDIN = "--arguments-on-stdin"


def arguments_from_stdin() -> list[str]:
    """The arguments sent as one JSON array on stdin's first line (w1/518).

    An argument list has a system limit — on Linux 128 KiB for one argument —
    and a query piped to `bea query`, or the files `bea format` walked in a
    folder, can pass it. stdin has no limit. Only that line is read, so a
    command that reads stdin itself (`--request -`) still gets the rest.
    """
    line = sys.stdin.buffer.readline()
    try:
        arguments = json.loads(line)
    except ValueError:
        arguments = None
    if isinstance(arguments, list) and all(isinstance(argument, str) for argument in arguments):
        return arguments
    error = UsageError(f"{ARGUMENTS_ON_STDIN} needs a JSON array of strings on the first line of stdin.")
    _write(_failure("usage", error))
    raise SystemExit(error.exit_code)


def _failure(command: str, exc: EngineError) -> dict[str, Any]:
    error: dict[str, Any] = {
        "category": exc.category,
        "message": str(exc),
        "details": exc.details,
        "exit_code": exc.exit_code,
    }
    if exc.ledger_errors:
        error["ledger_errors"] = exc.ledger_errors
    if exc.result is not None:
        error["result"] = exc.result
    if exc.traceback:
        error["traceback"] = exc.traceback
    return {"engine": _version(), "command": command, "ok": False, "error": error}


def _write(envelope: dict[str, Any]) -> None:
    # Flushed at once: buffered to a pipe, the answer waited for interpreter
    # shutdown, and a stop in the meantime took a committed write's answer
    # with it (w5/825).
    print(json.dumps(_jsonable(envelope)), flush=True)


def jsonable(value: Any) -> Any:
    """The envelope's own conversion, for a command that must encode before it writes.

    `answering()` encodes the answer after the command body has returned, so a
    value it cannot encode fails *after* the file has already been replaced —
    exit 1 with no envelope, and a caller that retries appends the directive a
    second time. A write command converts its answer with this first, so an
    unencodable answer is a refusal with nothing written.
    """
    return _jsonable(value)


def _cost_spec_jsonable(cost: Any) -> dict[str, Any]:
    """A parsed cost constraint, reported field by field.

    A CostSpec is not an Amount: it carries a per-unit number, a total number,
    and a `MISSING` sentinel — a class, which `json.dumps` cannot encode — in
    any field the caller left open. Encoding it by the Amount shape crashed on
    `{}`/`{EUR}` (the sentinel currency reached the encoder) and reported
    `number: 0` for a total-only cost `{{250 USD}}`, which no longer describes
    the same lot when it is fed back in. Every field is reported explicitly:
    unspecified parts are null, and the total keeps its own key.
    """
    from decimal import Decimal

    total = cost.number_total if isinstance(cost.number_total, Decimal) else None
    per = cost.number_per if isinstance(cost.number_per, Decimal) else None
    # `{{250 USD}}` parses as per-unit zero plus a total; that zero is the
    # grammar's spelling of "no per-unit component", not a cost of nothing.
    if total is not None and per is not None and not per:
        per = None
    return {
        "number": _jsonable(per),
        "number_total": _jsonable(total),
        "currency": cost.currency if isinstance(cost.currency, str) else None,
        "date": _jsonable(cost.date),
        "label": cost.label if isinstance(cost.label, str) else None,
    }


def _jsonable(value: Any) -> Any:
    """Serialize a command's result the way the frontend's `cli.output.jsonable` does.

    Deliberately the same walk, value for value: a helper command may put a
    Beancount entry straight into its answer, and the frontend then re-encodes
    the same payload into its own envelope. Two walks that disagreed would make
    the shape of `bea add --json` depend on which side built it.

    Named shapes come before structural ones. Beancount's directives, amounts
    and positions are namedtuples, so `_asdict` is what keeps their field names;
    rendering them as bare arrays would silently drop every label. Inventories
    are dict subclasses keyed by `(currency, cost)` tuples, which JSON cannot
    encode as keys — their own iteration yields the positions a caller wants.
    """
    from datetime import date, datetime
    from decimal import Decimal
    from pathlib import Path

    if value is None or isinstance(value, str | bool | int):
        return value
    # Exact dict/list first: most of what passes through here is already JSON.
    if type(value) is dict:
        return {str(k): _jsonable(v) for k, v in value.items()}
    if type(value) is list:
        return [_jsonable(v) for v in value]
    # Fixed-point, never exponent notation: `str(Decimal("0.00000001"))` is
    # `1E-8`, which bea's own amount inputs refuse, so the output could not be
    # fed back in.
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, float):
        return format(Decimal(repr(value)), "f")
    if isinstance(value, date | datetime):
        return value.isoformat()
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, enum.Enum):
        # `Booking.FIFO` is a Python spelling; the ledger says `"FIFO"`.
        return value.name
    if getattr(value, "_fields", None) == ("value", "dtype"):
        return _custom_value_jsonable(value)
    if isinstance(value, type) and value.__module__ == "beancount.core.number" and value.__name__ == "MISSING":
        return None
    if hasattr(value, "number_per") and hasattr(value, "number_total"):
        return _cost_spec_jsonable(value)
    number = getattr(value, "number", None)
    currency = getattr(value, "currency", None)
    if number is not None and currency is not None:
        amount: dict[str, Any] = {"number": _jsonable(number), "currency": _jsonable(currency)}
        if hasattr(value, "date") and hasattr(value, "label"):
            # A Cost is an Amount plus the lot's acquisition date and label —
            # the two fields that tell one lot from another.
            amount["date"] = _jsonable(value.date)
            amount["label"] = value.label
        return amount
    for attr in ("model_dump", "_asdict"):
        method = getattr(value, attr, None)
        if callable(method):
            return _jsonable(method())
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {f.name: _jsonable(getattr(value, f.name)) for f in dataclasses.fields(value)}
    if isinstance(value, dict):
        if type(value).__module__ == "beancount.core.inventory":
            return [_jsonable(position) for position in value]
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, set | frozenset):
        # A set has no order of its own; iterating it follows the process's
        # string hash seed, so `tags` and `links` came out differently from
        # one identical run to the next (w5/105). Sorted, as the text table
        # and `bea list` already print them.
        members = [_jsonable(v) for v in value]
        try:
            return sorted(members)
        except TypeError:
            return sorted(members, key=lambda member: json.dumps(member, sort_keys=True, default=str))
    if isinstance(value, list | tuple):
        return [_jsonable(v) for v in value]
    return str(value)


def _custom_value_jsonable(item: Any) -> dict[str, Any]:
    """One value of a `custom` directive, in the tagged shape `bea list custom` answers.

    Dumped field by field it carried its Python type along — `"<class 'str'>"`,
    `"<AccountDummy>"`, and for an amount the two property reprs of the Amount
    class — into machine output (w5/104). The kind says what the type did.
    """
    from datetime import date
    from decimal import Decimal

    value, dtype = item.value, item.dtype
    if isinstance(value, bool):
        return {"kind": "bool", "value": value}
    if isinstance(value, str) and dtype is str:
        return {"kind": "text", "value": value}
    if getattr(value, "number", None) is not None and getattr(value, "currency", None) is not None:
        return {"kind": "amount", "number": _jsonable(value.number), "currency": value.currency}
    if isinstance(value, Decimal):
        return {"kind": "number", "value": format(value, "f")}
    if isinstance(value, date):
        return {"kind": "date", "value": value.isoformat()}
    return {"kind": "account", "value": str(value)}


def _version() -> str:
    from bea_engine import version

    return version()
