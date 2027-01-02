"""A write as it is judged before it is made: the ledger loaded with it, and what its checks look up there.

`checks.validate_candidate` builds one `Proposal` and hands it to every check, so the ledger is loaded with the write
once, whatever refuses it, and as it stands at most once, for the first reader of `before_entries` or `before_errors`.
"""

from __future__ import annotations

import datetime
import os
from collections import Counter
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from functools import cached_property, partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple, cast

from bea_engine import managed_load
from bea_engine.ledger import rewrites, uncosted_covers, unheld_lots, unopened_shorts, untaken_gains
from bea_engine.ledger.added_costs import CurrencyLessCost, LotCurrency, currency_less_costs, lot_currencies
from bea_engine.ledger.assertion_hints import _appended_transactions, _assertion_key
from bea_engine.ledger.entry_places import (
    Dropped,
    StagedFiles,
    _lifecycles,
    _meta_location,
    _proposed_entry,
    _rewritten_in_place,
    line_before,
)
from bea_engine.ledger.held_units import LedgerHoldings
from bea_engine.ledger.lot_moves import UndatedMove, UndatedSwap, undated_moves
from bea_engine.ledger.lot_specs import (
    MovedLot,
    ToldRow,
    _cost_terms,
    _lots_less,
    _lots_named,
    _lots_taken,
    _names_no_lot,
    _positive_lots,
    _spec_matches,
)
from bea_engine.ledger.refusals import RowText, _exit_refusal, is_invalid_pad_account, is_syntax_error, is_unused_open
from bea_engine.ledger.sale_forms import Fetched, SaleLots, _after, _Holding, _lots_to_sell, _too_few
from bea_engine.ledger.standing import _in_line_order, _on_the_writes_copy, _preexisting_errors
from bea_engine.ledger.text import lexer_lines
from bea_engine.ledger.uncosted_legs import _filled_with, _uncosted_legs, _uncosted_moves, _UncostedMove
from bea_engine.ledger.write import LedgerSnapshot, member_lines, refuse_cache_over_ledger
from bea_engine.protocol import (
    EngineError,
    PluginExited,
    UsageError,
)
from bea_engine.query import padding_locations, same_file

if TYPE_CHECKING:
    from bea_engine.ledger import own_units
    from bea_engine.ledger.lot_advice import LotsTold


#: What a validation shows its caller of the load it makes: the entries, the file each staged copy stands for, and
#: the options.
type Inspect = Callable[[list[Any], dict[Path, Path], dict[str, Any]], None]


@dataclass
class Gains:
    """Asks a validation what the write does to the gains of the sales the ledger has, and holds the answer (w1/772)."""

    #: Whether the write follows, or this is a preview of it.
    written: bool
    #: What to warn of, and the lines that keep each gain, one item each; empty where none changes.
    said: list[str] = field(default_factory=list)


class _CostIndex(NamedTuple):
    """What the ledger with the write says of units held at a cost, read in one pass."""

    #: The entries that post each commodity at a cost, by `id`.
    holders: dict[str, set[int]]
    #: Each account's postings at a cost, by commodity and in load order: what a sale hint needs to name a lot `{}`
    #: cannot (w1/398).
    postings: dict[tuple[str, str], list[tuple[Any, Any]]]
    #: What each account's open says of booking and of currencies.
    bookings: dict[str, Any]
    currencies: dict[str, Sequence[str]]


@dataclass(eq=False)
class Proposal:
    """A write before it is made: what its caller says of it, the ledger loaded with it, and what the checks look up.

    The ledger with the write is loaded here. Every lookup is made on first
    use and kept, so a write pays only for the checks that can refuse it, and
    the thousands of errors that one misdated `open` makes share one pass over
    the entries (w5/124).
    """

    #: The staged copy being judged, and the file it stands for, which the errors name.
    candidate: Path
    file: Path
    #: `--allow-errors`: errors the ledger already had are tolerated.
    allow_errors: bool = False
    snapshot: LedgerSnapshot | None = None
    #: Other files' candidates, staged beside this one (see `LedgerSnapshot.staged`).
    also: Mapping[Path, Path] | None = None
    #: The ledger as the caller loaded it, so that a refusal does not load it again (w1/736).
    before: rewrites.Before | None = None
    #: The candidate is `file` with text added at its end that holds a cost, so every transaction past its original
    #: lines is the write's own. A rewrite moves existing entries past those lines and keeps it off; an append with no
    #: `{` cannot book a cost and pays for no walk of the entries.
    appended_costs: bool = False
    #: The same of an append holding an `@`.
    appended_prices: bool = False
    #: The same of an append that leaves a posting's amount for Beancount to fill.
    appended_fills: bool = False
    #: The same of an append with a leg that takes units away or leaves its amount out, or any leg beside a price, with
    #: neither a cost nor a price of its own.
    appended_moves: bool = False
    #: The request appends nothing but pads: an unused one of them is no error of the write's (`introduced`).
    stages_pad: bool = False
    #: The request appends nothing but opens: an unused one of them is no error of the write's (`introduced`).
    stages_open: bool = False
    #: The pad is `add balance --pad-from`'s, not a directive the user wrote, and its date was given.
    pad_from: bool = False
    pad_date_explicit: bool = False
    #: The proposed postings whose currency is a guess from the operating currency, so hints blame the guess instead of
    #: advising an exchange never made (w5/804).
    operating_defaults: dict[int, list[str] | None] | None = None
    #: The appended text that holds a line of the candidate, whose row (`RowText`) a duplicate of it is told (w1/716),
    #: and how two transactions to write instead of one are given: as commands, as rows, or with `raw_text` as ledger
    #: text (w1/762).
    row_at: Callable[[int], str] | None = None
    raw_text: bool = False
    #: An importer made the entries: what may close a short that is not there is told of and refuses nothing (w1/791).
    imported: bool = False
    #: The rows of the same batch that this load leaves out, refused before it, with the lots they were told (w1/775).
    absent: Sequence[ToldRow] = ()
    dropped: Dropped = field(default_factory=dict)
    #: Nothing is written whatever the answer: the files stay as they are.
    previewed: bool = False

    # The ledger with the write, as loaded.
    entries: list[Any] = field(init=False)
    options: dict[str, Any] = field(init=False)
    #: The load's own errors; `errors` is all there is to say of it.
    load_errors: list[Any] = field(init=False)
    #: The root of the ledger, which `file` may be an include of.
    ledger: Path = field(init=False)
    #: The file each staged copy stands for.
    filenames: StagedFiles = field(init=False)
    #: Every file's lines before the write.
    original_lines: dict[Path, list[bytes]] = field(init=False)
    target: Path = field(init=False)
    #: How many lines `file` had before the write.
    existing_lines: int = field(init=False)

    #: What each transaction the write adds that gives up units it brings in is told, by its first line (w1/762).
    own_advice: dict[int, own_units.OwnUnits | None] = field(init=False, default_factory=dict)
    #: The lots that the refused rows of the write are told to take, which `Judged` words (w1/775).
    told: LotsTold = field(init=False)

    _targets: dict[str, bool] = field(init=False, default_factory=dict)
    _as_written: dict[int, Any] | None = field(init=False, default=None)
    _parsed_files: dict[Path, dict[int, Any]] = field(init=False, default_factory=dict)
    _read_last: tuple[Any, dict[Any, Any]] = field(init=False, default=(None, {}))
    #: What each transaction that the write adds is told if it made the units it takes in (w1/776), by its line.
    made: dict[int, Any] = field(init=False, default_factory=dict)
    _cost_flows: dict[tuple[str, str], tuple[dict[Any, Decimal], Counter[Any]]] = field(
        init=False, default_factory=dict
    )

    def __post_init__(self) -> None:
        snapshot, file, candidate = self.snapshot, self.file, self.candidate
        # The staged copy has a private name, so the guard inside the load would
        # name that; a `{filename}` cache pattern is about the ledger file itself.
        refuse_cache_over_ledger(file, snapshot.contents if snapshot else [file], snapshot.patterns if snapshot else ())
        # `file` is the write's destination; error locations come from the include
        # closure and plugin lines of the ledger being loaded, which an `--into`
        # file below the root cannot see (w1/275).
        self.ledger = snapshot.root if snapshot else file
        filenames = {candidate: file}

        def ended(exc: PluginExited) -> EngineError:
            return _exit_refusal(exc, StagedFiles(filenames, self.dropped, lambda: False))

        try:
            if snapshot is None:
                self.entries, self.load_errors, self.options = managed_load.load_file(candidate)
                # `bea init` validates a candidate before the destination exists; treat
                # a missing original as zero lines so creation still works.
                self.original_lines = {file.resolve(): lexer_lines(file.read_bytes())} if file.exists() else {}
            else:
                with snapshot.staged(candidate, file, self.also) as (root, filenames):
                    try:
                        self.entries, errors, self.options = managed_load.load_file(root)
                    except UsageError:
                        # An encrypted member gpg cannot decrypt, named with the
                        # file that includes it rather than its staged copy (w1/504).
                        snapshot.refuse_undecryptable()
                        raise
                    except PluginExited as exc:
                        # Worded here, while its lines name the copy whose numbers they are.
                        raise ended(exc) from None
                self.load_errors = [*errors, *snapshot.staged_include_errors(file)]
                self.original_lines = {
                    path.resolve(): member_lines(path, content) for path, content in snapshot.contents.items()
                }
        except InvalidOperation as exc:
            # Booking quantizes an interpolated amount under the 28-digit decimal
            # context and raises, instead of reporting, when it does not fit (w5/263).
            raise UsageError(
                "Beancount cannot load the ledger with this write: it has to calculate an amount wider than the "
                "28 significant digits its arithmetic keeps, which happens when a posting's amount is left for it "
                "to infer beside a number that wide. Give every posting an explicit amount, or use a number of at "
                "most 28 significant digits. Nothing was written."
            ) from exc
        except PluginExited as exc:
            raise ended(exc) from None
        self.filenames = StagedFiles(filenames, self.dropped, lambda: not (self.previewed or self.is_refused))
        self.target = file.resolve()
        self.existing_lines = len(self.original_lines.get(self.target, []))

    def real(self, name: Any) -> Path:
        """The file that a loaded `filename` stands for: a staged copy's own, or itself."""
        path = Path(str(name))
        return self.filenames.get(path, path)

    @cached_property
    def into(self) -> str | None:
        """What `--into` calls `file`, or None where it is the ledger's root."""
        return None if same_file(self.file, self.ledger) else os.path.relpath(self.file, self.ledger.parent)

    def row(self, line: int) -> RowText | None:
        """The row of a batch that wrote a line of the candidate."""
        row = self.row_at(line) if self.row_at is not None else None
        return row if isinstance(row, RowText) else None

    # The write's own entries.

    def appended(self, meta: Mapping[str, Any]) -> bool:
        """Whether an entry or an error placed at `meta` is in what the write appends to `file`."""
        line = meta.get("lineno")
        if not isinstance(line, int) or line <= self.existing_lines:
            return False
        name = str(meta.get("filename", ""))
        if name not in self._targets:
            self._targets[name] = self.real(name).resolve() == self.target
        return self._targets[name]

    def own(self, entry: Any) -> bool:
        return self.appended(entry.meta)

    @cached_property
    def own_transactions(self) -> list[Any]:
        """The transactions the write adds."""
        from beancount.core.data import Transaction

        return [entry for entry in self.entries if isinstance(entry, Transaction) and self.own(entry)]

    def as_written(self, name: str) -> dict[int, Any]:
        """The write's own transactions as written, by their line in `file`.

        `name` is the path that `file`'s loaded entries carry. Booking drops a currency group it cannot fill and fills
        the cost of one it can, so only the text says a cost was written `{}`.
        """
        from beancount.core.data import Transaction
        from beancount.parser import parser

        if self._as_written is None:
            self._as_written = {}
            # Beancount reads no commodity of one letter, as `-10 T`, at the very end of a text.
            tail = b"\n".join([*self._candidate_lines[self.existing_lines :], b""]).decode("utf-8", errors="replace")

            def located(meta: Any) -> dict[str, Any]:
                return {**(meta or {}), "filename": name, "lineno": self.existing_lines + int(meta["lineno"])}

            for parsed in parser.parse_string(tail)[0]:
                if isinstance(parsed, Transaction):
                    self._as_written[self.existing_lines + int(parsed.meta["lineno"])] = parsed._replace(
                        meta=located(parsed.meta),
                        postings=[posting._replace(meta=located(posting.meta)) for posting in parsed.postings],
                    )
        return self._as_written

    @property
    def own_written(self) -> dict[int, Any]:
        """The same, where no loaded entry is at hand to say that path."""
        staged = next((path for path, real in self.filenames.items() if real.resolve() == self.target), self.target)
        return self.as_written(str(staged))

    def typed_entry(self, entry: Any) -> Any | None:
        """One of the write's own loaded transactions, as written."""
        return self.as_written(str(entry.meta["filename"])).get(entry.meta["lineno"])

    def typed_at(self, metadata: Mapping[str, Any]) -> Any | None:
        """The one of the write's own transactions, as written, that holds an error's line."""
        written = self.as_written(str(metadata.get("filename", "")))
        start = max((at for at in written if at <= metadata["lineno"]), default=None)
        return written[start] if start is not None else None

    @cached_property
    def lines_on_disk(self) -> dict[Path, int]:
        """How many lines each file had before the write."""
        return {path: len(lines) for path, lines in self.original_lines.items()}

    @cached_property
    def written_lines(self) -> dict[Path, list[bytes]]:
        """Every file the write changes, as it would stand."""
        others = {path.resolve(): lexer_lines(stand_in.read_bytes()) for path, stand_in in (self.also or {}).items()}
        return {self.target: self._candidate_lines, **others}

    @cached_property
    def rewritten(self) -> set[Path]:
        """The files that the write changes in place; none for an append."""
        return _rewritten_in_place(self.original_lines, self.written_lines)

    @cached_property
    def located_lines(self) -> dict[Path, list[bytes]]:
        """Each file as an entry's line number reads it.

        An update that collapses a two-line narration moves every later line
        up, so a file it rewrites in place reads as written: read as it stood,
        the assertion below the edit sat on another line and was blamed on a
        plugin (w1/465). Every other file reads as it stood: an append keeps
        those lines where they were, and its own stay past the original end.
        """
        return {**self.original_lines, **{path: self.written_lines[path] for path in self.rewritten}}

    def written_line(self, posting: Any) -> str | None:
        """A posting's line as written, the write's own read from the candidate."""
        path = self.real((posting.meta or {}).get("filename", "")).resolve()
        lineno = (posting.meta or {}).get("lineno")
        lines = self.original_lines.get(path, [])
        if isinstance(lineno, int) and lineno > len(lines) and path == self.target:
            lines = self._candidate_lines
        if isinstance(lineno, int) and 0 < lineno <= len(lines):
            return lines[lineno - 1].decode("utf-8", errors="replace")
        return None

    @cached_property
    def _candidate_lines(self) -> list[bytes]:
        return lexer_lines(self.candidate.read_bytes())

    def written_price(self, posting: Any) -> tuple[str, Decimal, str]:
        """A leg's price as written, `@` or `@@`: a total stays a total, which its divided unit price, repeating or
        rounded, would not balance."""
        from bea_engine.amounts import split_total_price

        line = self.written_line(posting)
        if line is not None and (total := split_total_price(line)) is not None:
            return "@@", total[0], total[1]
        return "@", posting.price.number, posting.price.currency

    def written_at(self, metadata: Mapping[str, Any]) -> Any:
        """The transaction holding an error's line, its own first or a posting's, as the write leaves its file, or None.

        Booking drops the postings of a group it cannot fill, so only the text still has them.
        """
        from beancount.core.data import Transaction
        from beancount.parser import parser

        name = str(metadata.get("filename", ""))
        lineno = metadata.get("lineno")
        if not isinstance(lineno, int):
            return None
        path = self.real(name).resolve()
        if path not in self._parsed_files:
            self._parsed_files[path] = {}
            lines = self.located_lines.get(path)
            if lines is not None:
                for parsed in parser.parse_string(b"\n".join(lines).decode("utf-8", errors="replace"))[0]:
                    if isinstance(parsed, Transaction):
                        meta = {**parsed.meta, "filename": name}
                        self._parsed_files[path][parsed.meta["lineno"]] = parsed._replace(
                            meta=meta,
                            postings=[p._replace(meta={**(p.meta or {}), "filename": name}) for p in parsed.postings],
                        )
        written = self._parsed_files[path]
        start = max((at for at in written if at <= lineno), default=None)
        if start is None or lineno not in {start, *((leg.meta or {}).get("lineno") for leg in written[start].postings)}:
            return None
        return written[start]

    @property
    def called(self) -> str:
        """What the user calls this write: an update appends nothing (w1/716)."""
        return "change" if self.rewritten else "append"

    # What the ledger's options call its accounts and its money.

    @cached_property
    def assets(self) -> str:
        return str(self.options.get("name_assets", "Assets"))

    @cached_property
    def income(self) -> str:
        return str(self.options.get("name_income", "Income"))

    @cached_property
    def expenses(self) -> str:
        return str(self.options.get("name_expenses", "Expenses"))

    @cached_property
    def liabilities(self) -> str:
        return str(self.options.get("name_liabilities", "Liabilities"))

    @cached_property
    def equity(self) -> str:
        return str(self.options.get("name_equity", "Equity"))

    @cached_property
    def operating(self) -> str | None:
        """The first operating currency."""
        return next(iter(self.options.get("operating_currency") or ()), None)

    # The legs the write adds with no cost, which book beside their account's lots.

    @cached_property
    def priced_legs(self) -> list[tuple[Any, Any]]:
        """The legs the write adds that are refused by their price (w1/440)."""
        if not self.appended_prices:
            return []
        return _uncosted_legs(self.entries, self.own, self.options.get("booking_method"), self.assets)

    @cached_property
    def filled_legs(self) -> list[tuple[Any, Any]]:
        """The legs the write adds that are refused by the leg Beancount filled to balance them (w1/457)."""
        if not self.appended_fills:
            return []
        booking = self.options.get("booking_method")
        return _uncosted_legs(self.entries, self.own, booking, self.assets, filled=True, income=self.income)

    @cached_property
    def beside_shorts(self) -> list[uncosted_covers.Beside]:
        """The legs the write adds at a price alone, or at none beside a leg Beancount filled with them, in an
        account that is short of the units at a cost (w1/792)."""
        if not (self.appended_prices or self.appended_fills):
            return []
        written = self.own_written.values() if self.appended_costs else ()
        return uncosted_covers.beside(
            self.entries, self.own_transactions, self.options, uncosted_covers.opened_by(written)
        )

    @cached_property
    def moves(self) -> list[_UncostedMove]:
        """The moves the write adds that are refused with the postings that keep the lot."""
        return [move for move in self._moves if not (self.imported and move.booked)]

    @cached_property
    def misbooked(self) -> list[_UncostedMove]:
        """Those that an import writes as it did before, with another lot reduced than the one they name (w1/798)."""
        return [move for move in self._moves if self.imported and move.booked]

    @cached_property
    def _moves(self) -> list[_UncostedMove]:
        """The moves the write adds that keep no lot, with the postings that do.

        One the load could not book is left out of the checks that read its
        `{}` as a purchase's or a sale's (w1/696, w1/697).
        """
        from beancount.core.data import Transaction

        if not (self.appended_moves or self.appended_costs):
            return []
        # Where something is quoted in the units, a filled leg counts as what
        # it was filled with (w1/710), but a sale's gains leg stays that.
        sold = {
            _meta_location(entry)
            for entry, leg in self.filled_legs
            if _filled_with(entry, leg).account.split(":", 1)[0] == self.income
        }
        sold -= {_meta_location(entry) for entry, leg in self.filled_legs if leg.units.number > 0}
        return _uncosted_moves(
            self.entries,
            self.own if self.appended_moves else lambda entry: False,
            self.options.get("booking_method"),
            assets=self.assets,
            income=self.income,
            expenses=self.expenses,
            operating=self.operating,
            written={_meta_location(entry): entry for entry in self.own_written.values()}
            if self.appended_costs
            else {},
            failed={_meta_location(error.entry) for error in self.load_errors if isinstance(error.entry, Transaction)},
            refused=sold | {_meta_location(entry) for entry, _ in self.priced_legs},
            told=self.told.moved,
            gains=partial(untaken_gains.is_named_for_gains, self),
            imported=self.imported,
        )

    @cached_property
    def tendered(self) -> set[Any]:
        """The commodities that the ledger before the write holds with no cost, or states a cost or a price in."""
        return {
            getattr(amount, "currency", None)
            for entry in self._standing
            for leg in entry.postings
            for amount in (leg.cost, leg.price, None if leg.cost else leg.units)
        }

    @cached_property
    def quoted(self) -> set[Any]:
        """The commodities that the ledger before the write has a market price for: in a `price` directive that no
        plugin made of a posting, or in a posting."""
        from beancount.core.data import Price

        listed = {
            entry.currency
            for entry in self.entries
            if isinstance(entry, Price) and "__implicit_prices__" not in entry.meta
        }
        return listed | {leg.units.currency for entry in self._standing for leg in entry.postings if leg.price}

    @cached_property
    def settled(self) -> set[tuple[str, str]]:
        """The accounts, each with a currency, that the ledger before the write settles trades in lots with."""
        return untaken_gains.settled(self._standing, (self.assets, self.liabilities), self.income)

    @cached_property
    def gains_taken(self) -> list[tuple[Any, set[str], str]]:
        """The transactions that close a lot or a short at a price, and where their gains went."""
        return uncosted_covers.gains_taken(self.entries, self.income)

    @cached_property
    def used_for_gains(self) -> set[str]:
        """The income accounts that took the gain of a trade before this write, alone in their transactions (w1/797)."""

        def income(entry: Any) -> set[str]:
            return {leg.account for leg in entry.postings if unheld_lots._root(leg.account) == self.income}

        return {taker for entry, _, taker in self.gains_taken if not self.own(entry) and income(entry) == {taker}}

    @cached_property
    def _by_day(self) -> dict[datetime.date, list[Any]]:
        from beancount.core.data import Transaction

        days: dict[datetime.date, list[Any]] = {}
        for entry in self.entries:
            if isinstance(entry, Transaction):
                days.setdefault(entry.date, []).append(entry)
        return days

    def on_day(self, day: datetime.date) -> Sequence[Any]:
        """The transactions of a day, a plugin's among them."""
        return self._by_day.get(day, ())

    @property
    def _standing(self) -> Iterator[Any]:
        from beancount.core.data import Transaction

        return (entry for entry in self.entries if isinstance(entry, Transaction) and not self.own(entry))

    @cached_property
    def unfound(self) -> set[int]:
        """The lines of the moves whose lot the load found none for."""
        return {leg.meta["lineno"] for move in self.moves if move.why for leg in move.entry.postings}

    @cached_property
    def given_up(self) -> set[tuple[Any, Any]]:
        """The postings the write adds that are refused for the units they give up.

        Another one of the batch is judged as if each named its lot (w1/769).
        """
        return {_meta_location(leg) for _, leg in (*self.priced_legs, *self.filled_legs) if leg.units.number < 0}

    @cached_property
    def taken_in(self) -> set[tuple[Any, Any]]:
        """The postings the write adds that are refused for the units they take in with no cost."""
        return {_meta_location(leg) for _, leg in (*self.priced_legs, *self.filled_legs) if leg.units.number > 0}

    @cached_property
    def untaken(self) -> list[untaken_gains.Untaken]:
        """The sales the write adds at a price whose gain no posting takes, so that it is left in the account given no
        amount (w1/799)."""
        if not (self.appended_costs and self.appended_prices and self.appended_fills):
            return []
        return untaken_gains.untaken(self)

    @cached_property
    def answered(self) -> set[Any]:
        """The lines of the postings and the transactions that the write adds and that are told of a lot, a cost or a
        short, or refused by the load."""
        legs = [leg for _, leg in (*self.priced_legs, *self.filled_legs)]
        legs += [item.posting for item in self.beside_shorts]
        entries = [*(error.entry for error in self.unheld), *(item.entry for item in self.unopened)]
        return {one.meta["lineno"] for one in (*legs, *entries)} | self.unfound | self.failed

    @cached_property
    def failed(self) -> set[int]:
        """The lines of the transactions the write adds that the load has an error on."""
        found = (self.typed_at(error.source) for error in self.load_errors if self.appended(error.source or {}))
        return {entry.meta["lineno"] for entry in found if entry is not None}

    # The costs the write adds.

    @cached_property
    def undated(self) -> tuple[list[UndatedMove], list[UndatedSwap]]:
        """The postings the write adds that re-date the lots their transaction moves (w1/555), and the transactions
        that give lots up for units of another commodity with no date (w1/708)."""
        failed = {error.source["lineno"] for error in self.load_errors if self.appended(error.source or {})}
        return undated_moves(
            self.entries, self.filenames, self.candidate, self.target, self.existing_lines, self.options, failed
        )

    @cached_property
    def currency_less(self) -> list[CurrencyLessCost]:
        """The postings the write adds at a cost whose currency booking found nowhere (w1/637)."""
        return currency_less_costs(
            self.entries, self.load_errors, self.options, self.filenames, self.target, self.existing_lines
        )

    @cached_property
    def lot_costs(self) -> list[list[LotCurrency]]:
        """The reductions the write adds whose cost names no currency and booking found none for (w1/698)."""
        if not self.appended_costs:
            return []
        unsettled = [error for error in self.load_errors if (error.source or {}).get("lineno") not in self.unfound]
        return lot_currencies(
            self.entries,
            unsettled,
            self.options,
            self.filenames,
            self.target,
            self.existing_lines,
            self.currency_less,
        )

    @cached_property
    def lot_costs_at(self) -> dict[int, LotCurrency]:
        return {item.lineno: item for items in self.lot_costs for item in items}

    # What is wrong with the ledger with the write, and what was wrong before it.

    @cached_property
    def type_errors(self) -> list[Any]:
        return managed_load.data_type_errors(self.entries, self.options)

    @cached_property
    def _placed(self) -> tuple[list[Any], dict[int, tuple[str, int]]]:
        return _on_the_writes_copy(self.load_errors, self.appended)

    @property
    def first_copies(self) -> dict[int, tuple[str, int]]:
        """Where the first copy is of the entry each such error is about.

        A repeated entry is reported on the write's own copy, never at a line
        only the staged file has (w1/716).
        """
        return self._placed[1]

    @cached_property
    def returned_by(self) -> dict[int, str]:
        """The plugin that returned each error, by its `id`."""
        found = managed_load.returning_plugins(self.load_errors, self.options)
        return found | {
            id(moved): found[id(error)]
            for moved, error in zip(self._placed[0], self.load_errors, strict=True)
            if id(error) in found
        }

    @cached_property
    def unbooked_entries(self) -> Any:
        return unheld_lots.unbooked_entries(self._placed[0])

    @cached_property
    def _without_lot(self) -> Any:
        """What the write sells or moves from an account that holds none of it, which Beancount books as a new short
        and says nothing of (w1/735)."""
        return unheld_lots.appended_unheld(
            self.entries, self.options, self.own, self.typed_entry, self.unbooked_entries
        )

    @property
    def stranded(self) -> list[unheld_lots.Found]:
        """What the ledger's own later entries give up that the write leaves them no lot for."""
        return self._without_lot.stranded if self.appended_costs else []

    @cached_property
    def _unheld(self) -> tuple[list[unheld_lots.UnheldLot], Any]:
        if not self.appended_costs:
            return [], ()
        return unheld_lots.as_errors(
            self._without_lot.refused, self.entries, self._placed[0], self.options, self.typed_entry
        )

    @property
    def unheld(self) -> list[unheld_lots.UnheldLot]:
        """The errors `bea` adds for what the write gives up and its account does not hold."""
        return self._unheld[0]

    @cached_property
    def unopened(self) -> list[unopened_shorts.Unopened]:
        """What the write closes of shorts that its accounts do not have, which Beancount books as new long lots and
        says nothing of (w1/791)."""
        if not self.appended_costs:
            return []
        return unopened_shorts.unopened(self.entries, self.options, self.own, self.typed_entry, self.unbooked_entries)

    @cached_property
    def unopened_errors(self) -> list[unopened_shorts.UnopenedShort]:
        """Those that refuse the write."""
        return [] if self.imported else unopened_shorts.as_errors(self.unopened, self._placed[0])

    @cached_property
    def early_covers(self) -> list[unopened_shorts.Early]:
        """What the write closes of shorts that other files open further down that day, where Beancount books it as a
        long lot that the sale then takes (w1/796)."""
        return unopened_shorts.early(self) if self.appended_costs else []

    @cached_property
    def errors(self) -> list[Any]:
        """Everything wrong with the ledger with the write, in line order."""
        unheld, answered = self._unheld
        placed = [error for error in self._placed[0] if id(error) not in answered]
        return _in_line_order([*placed, *self.type_errors, *unheld, *self.unopened_errors])

    @cached_property
    def _stood(self) -> tuple[list[Any], list[Any]]:
        # Loaded once and shared by every new-vs-pre-existing judgment: two
        # baselines that disagreed would misclassify an error either way.
        if self.before is not None:
            typed = managed_load.data_type_errors(self.before.entries, self.before.options)
            return self.before.entries, [*self.before.errors, *typed]
        if not self.ledger.exists():
            return [], []
        entries, errors, _ = managed_load.load_file(self.ledger, snapshot=self.snapshot, check_types=True)
        return entries, errors

    @property
    def before_entries(self) -> list[Any]:
        """The ledger as it stands, without the write: loaded for the first reader."""
        return self._stood[0]

    @property
    def before_errors(self) -> list[Any]:
        """The errors the ledger has without the write, of the same load."""
        return self._stood[1]

    @cached_property
    def keeps_lots(self) -> bool:
        """Whether the ledger's own postings take and bring the lots with the write that they do without it."""
        ledger = (entry for entry in self.entries if not self.own(entry))
        return list(rewrites.costed(ledger)) == list(rewrites.costed(self.before_entries))

    def standing(self, errors: list[Any], filenames: dict[Path, Path] | None = None) -> dict[int, int]:
        """Which of `errors` the ledger already had, each by its position there and here.

        Matched so the same failure after the append reads as the same error.
        Appends land at end of file over verbatim existing bytes, so a
        pre-existing error keeps its file and line; anything unmatched is newly
        introduced. An update rewrites lines in place, so the directive it
        edits is judged as it would read (`written_lines`), not as it did
        (w1/446), and a line below one that it drops by the number it had
        (w1/807).
        """
        return _preexisting_errors(
            errors,
            self.before_errors,
            self.filenames if filenames is None else filenames,
            self.original_lines,
            self._own_lifecycle_accounts,
            lambda: {path: self.written_lines[path] for path in self.rewritten},
            lambda path, line: line_before(self.dropped.get(path, ()), line),
        )

    def _own_lifecycle_accounts(self) -> set[str]:
        """Accounts this write itself opens or closes, walked only when an inactive-account error needs classifying: a
        valid ledger pays for no extra entries walk (w5/772)."""
        from beancount.core.data import Close, Open

        return {entry.account for entry in self.entries if isinstance(entry, Open | Close) and self.proposed(entry)}

    @cached_property
    def preexisting(self) -> dict[int, int]:
        """Which of `errors` the ledger already had."""
        return self.standing(self.errors)

    @cached_property
    def on_appended(self) -> list[bool]:
        """Whether each error is on a line the write appends."""
        return [self._on_appended_line(error) for error in self.errors]

    def _on_appended_line(self, error: Any) -> bool:
        source = self.real((error.source or {}).get("filename", self.candidate))
        lineno = (error.source or {}).get("lineno")
        return isinstance(lineno, int) and lineno > self.lines_on_disk.get(source.resolve(), lineno)

    @cached_property
    def introduced(self) -> list[bool]:
        """Whether each error counts as the write's: every one does, but for those that `--allow-errors` tolerates.

        A write that leaves nothing wrong has no old errors to tell from new
        ones, so the flag loads nothing for it: the ledger as it stands may not
        load at all, and this write be what repairs it (w2/145).
        """
        if not self.allow_errors or not self.errors:
            return [True] * len(self.errors)
        tolerated = self.preexisting
        return [index not in tolerated and self._is_introduced(index, error) for index, error in enumerate(self.errors)]

    def _is_introduced(self, index: int, error: Any) -> bool:
        """A staged pad's `Unused Pad` is the documented carve-out — the two-step pad-then-balance flow cannot start
        without it.

        A staged open's `Unused account` is the other, for the same reason.
        """
        exempt = (self.stages_pad and "Unused Pad" in getattr(error, "message", "")) or (
            self.stages_open and is_unused_open(error)
        )
        return not (self.on_appended[index] and exempt)

    @cached_property
    def unreadable(self) -> bool:
        """Whether some of the ledger's text could not be read at all."""
        return any(is_syntax_error(error) for error in self.errors)

    @cached_property
    def pad_invalid(self) -> bool:
        return any(is_invalid_pad_account(error) for error in self.errors)

    @cached_property
    def blocking(self) -> list[int]:
        """The positions of the errors that refuse the write: those that are its own, and the two kinds that no flag
        writes past."""
        return [
            index
            for index, (error, is_new) in enumerate(zip(self.errors, self.introduced, strict=True))
            if is_new or is_syntax_error(error) or is_invalid_pad_account(error)
        ]

    @property
    def is_refused(self) -> bool:
        """Whether the errors refuse the write.

        Settled before any hint is worded: an accepted write's warnings
        describe the ledger as written, never the append as "not written"
        (w1/691).
        """
        return bool(self.blocking)

    # What the write does to the entries it leaves alone.

    def proposed(self, entry: Any) -> bool:
        """Whether an entry is in the write's own lines, which are not written yet."""
        return _proposed_entry(entry, self.filenames, self.original_lines)

    @cached_property
    def update(self) -> rewrites.Update:
        """What the write does to the entries it leaves alone, by the ledger with it and before it (w1/736)."""
        return rewrites.Update(
            rewrites.Load(
                entries=self.entries,
                errors=self.errors,
                before=self.before or rewrites.Before(self.before_entries, self.before_errors, self.options),
                filenames=self.filenames,
                original_lines=self.original_lines,
                written=self.written_lines,
                dropped=self.dropped,
            )
        )

    @property
    def rewriting(self) -> rewrites.Update | None:
        """The same of a write that rewrites a file in place; None for an append."""
        return self.update if self.rewritten else None

    def tried(self, edits: Mapping[Path, Mapping[int, Sequence[str]]]) -> rewrites.Books | None:
        """The ledger with the write and with lines of it edited by hand, each given by its file and the line it has
        with the write; None where it does not load (w1/761)."""
        if self.snapshot is None:
            return None
        names = {path.resolve(): path for path in self.snapshot.contents} | {self.target: self.file}
        stands = {self.file: self.candidate, **(self.also or {})}
        contents = {path.resolve(): stand.read_bytes() for path, stand in stands.items()}
        came: dict[Path, list[int]] = {}  # the line that each line of an edited file was
        for path, lines in edits.items():
            rows: list[bytes] = []
            came[path] = [0]
            for line, row in enumerate(
                (contents[path] if path in contents else self.snapshot.source(names[path])).split(b"\n"), start=1
            ):
                texts = [text.encode() for text in lines[line]] if line in lines else [row]
                rows += texts
                came[path] += [line] * len(texts)
            contents[path] = b"\n".join(rows)
        return self._loaded_with(contents, lambda path, line: (path, came[path][line] if path in came else line))

    def appended_to(self, path: Path) -> rewrites.Books | None:
        """The ledger with what the write appends at the end of `path` instead, another of its files, as `--into` puts
        it there; None where it does not load (w1/796). The write's own lines are placed as in the write itself."""
        if self.snapshot is None or self.also:
            return None
        start, stood = len(self.original_lines[path]), self.original_lines.get(self.target, [])
        contents = {
            self.target: b"\n".join([*stood, b""]),
            path: b"\n".join([*self.original_lines[path], *self._candidate_lines[self.existing_lines :], b""]),
        }

        def place(name: Path, line: int) -> tuple[Path, int]:
            return (self.target, line - start + self.existing_lines) if name == path and line > start else (name, line)

        return self._loaded_with(contents, place)

    def _loaded_with(
        self, contents: Mapping[Path, bytes], at: Callable[[Path, int], tuple[Path, int]]
    ) -> rewrites.Books | None:
        """The ledger with other `contents` of some files, the write's own among them. `at` says where a line of a file
        stands in the write."""
        if self.snapshot is None:
            return None
        names = {path.resolve(): path for path in self.snapshot.contents} | {self.target: self.file}
        others = {names[path]: content for path, content in contents.items() if path != self.target}
        try:
            with self.snapshot.staged(contents[self.target], self.file, others) as (root, staged):
                loaded, found, loaded_options = managed_load.load_file(root)
        except (EngineError, InvalidOperation):
            return None
        paths: dict[str, Path] = {}

        def place(meta: Mapping[str, Any]) -> tuple[Path, int]:
            name, line = str(meta.get("filename", "")), meta.get("lineno")
            if name not in paths:
                paths[name] = staged.get(Path(name), Path(name)).resolve()
            return at(paths[name], line if isinstance(line, int) else 0)

        def placed(error: Any) -> Any:
            if not error.source:
                return error
            path, line = place(error.source)
            moved = {} if path == paths[str(error.source.get("filename", ""))] else {"filename": str(path)}
            return error._replace(source={**error.source, **moved, "lineno": line})

        found = [
            *found,
            *self.snapshot.staged_include_errors(self.file),
            *managed_load.data_type_errors(loaded, loaded_options),
        ]
        stood = self.standing([placed(error) for error in found], staged) if found else {}
        return rewrites.Books(loaded, [error for n, error in enumerate(found) if n not in stood], place)

    @cached_property
    def rebooked(self) -> rewrites.Rebooked:
        """The entries that booked until the write changed the lots of their accounts, and what they are told
        (w1/761)."""
        return rewrites.Rebooked(
            self.update,
            self.tried,
            self.row_at,
            needs_flag=bool(self.preexisting) and not self.allow_errors,
            has_flag=self.allow_errors,
        )

    @cached_property
    def changed_transactions(self) -> list[rewrites.Change]:
        """The transactions the write adds or rewrites."""
        if (update := self.rewriting) is not None:
            return update.changes
        return _appended_transactions(self.entries, self.filenames, self.original_lines)

    @cached_property
    def held_assertions(self) -> set[tuple[Any, ...]]:
        """The assertions that held before the write: one it breaks is told what moved it, instead of advice for
        writing a new one (w1/456)."""
        from beancount.core.data import Balance

        failing = {
            _assertion_key(error.entry)
            for error in self.before_errors
            if isinstance(error.entry, Balance) and "Balance failed" in getattr(error, "message", "")
        }
        return {_assertion_key(entry) for entry in self.before_entries if isinstance(entry, Balance)} - failing

    # Accounts and what they hold.

    @cached_property
    def lifecycles(self) -> dict[str, list[Any]]:
        """Each account's opens and closes."""
        return _lifecycles(self.entries, self.original_lines)

    @cached_property
    def pads(self) -> frozenset[tuple[Any, Any]]:
        """Where the load's pads book their padding: what a `P` transaction must sit at to be one (w1/283)."""
        return padding_locations(self.entries)

    @cached_property
    def holdings(self) -> LedgerHoldings:
        return LedgerHoldings(self.entries, self.options)

    @cached_property
    def _costs(self) -> _CostIndex:
        from beancount.core.data import Open

        index = _CostIndex({}, {}, {}, {})
        for entry in self.entries:
            if isinstance(entry, Open):
                index.bookings[entry.account] = entry.booking
                index.currencies[entry.account] = entry.currencies or ()
            for posting in getattr(entry, "postings", []) or []:
                if posting.cost is not None and posting.units is not None:
                    index.holders.setdefault(posting.units.currency, set()).add(id(entry))
                    index.postings.setdefault((posting.account, posting.units.currency), []).append((entry, posting))
        return index

    @property
    def lot_postings(self) -> dict[tuple[str, str], list[tuple[Any, Any]]]:
        return self._costs.postings

    @property
    def listed_currencies(self) -> dict[str, Sequence[str]]:
        """The currencies each account's open lists."""
        return self._costs.currencies

    def booking(self, account: str) -> Any:
        """An account's booking method."""
        return self._costs.bookings.get(account) or self.options.get("booking_method")

    def held_at_cost(self, entry: Any) -> set[str]:
        """The commodities an entry other than `entry` holds at cost."""
        return {currency for currency, holders in self._costs.holders.items() if holders != {id(entry)}}

    def read(self, entry: Any) -> dict[Any, Any]:
        """What was read so far of what is there for `entry`, kept for the last one asked about: its advice, and that
        of the rows after it, asks the same several times over (w1/775)."""
        if self._read_last[0] is not entry:
            self._read_last = entry, {}
        return self._read_last[1]

    def holding(
        self, entry: Any, account: str, commodity: str, *, settled: bool = False, in_order: bool = False
    ) -> Any:
        """What `account` holds of `commodity` at cost before `entry`, as an inventory.

        `entry` may be a transaction as written, which stands where its booked copy loaded. `settled` leaves out what
        the write adds, for how an entry of the ledger booked before it. Where the load dropped `entry`, or booked it
        with no cost, all of its day count as before it: `in_order` leaves out what the write's later ones bring in,
        which is not there for it to name (w1/775).
        """
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost

        key = "held", account, commodity, settled, in_order
        if key in (read := self.read(entry)):
            return read[key]
        inventory = read[key] = Inventory()
        place = (entry.meta.get("filename"), entry.meta.get("lineno"))
        in_order = in_order and self.own(entry)
        for prior, held in self.lot_postings.get((account, commodity), ()):
            if (
                prior is entry
                or prior.date > entry.date
                or (prior.date == entry.date and (prior.meta.get("filename"), prior.meta.get("lineno")) == place)
            ):
                break
            if in_order and prior.date == entry.date and held.units.number > 0:
                if self.own(prior) and prior.meta["lineno"] > place[1]:
                    continue
            if isinstance(held.cost, Cost) and not (settled and self.own(prior)):
                inventory.add_amount(held.units, held.cost)
        return inventory

    def brought(self, entry: Any, posting: Any) -> bool:
        """Whether the account held no lot of the units before, so that the lot in question is the entry's own
        (w1/769)."""
        return bool(self.holding(entry, posting.account, posting.units.currency).is_empty())

    def held_anywhere(self, entry: Any, commodity: str) -> bool:
        """Whether an account holds a lot of a commodity before `entry`."""
        return any(
            held == commodity and _positive_lots(self.holding(entry, account, commodity))
            for account, held in self.lot_postings
        )

    def held_lots(self, entry: Any, posting: Any, currency: str | None) -> tuple[Any, list[Any], list[str]]:
        """The sale's account's booking method, the lots of its commodity it holds at cost before `entry`, oldest first,
        and the cost currencies of the lots it holds besides.

        A sale priced in `currency` reduces only a lot costed in it: Beancount refuses a cost and a price in different
        currencies, and books `{}` at a price as a cost in the price's currency (w1/458). `entry` may be the write's own
        transaction as written, which stands where its booked copy loaded.
        """
        inventory = self.holding(entry, posting.account, posting.units.currency, in_order=True)
        booking = self.booking(posting.account)
        lots = _positive_lots(inventory)
        others = sorted({lot.cost.currency for lot in lots if currency and lot.cost.currency != currency})
        return booking, [lot for lot in lots if lot.cost.currency not in others], others

    def sale_lots(self, entry: Any, posting: Any, currency: str | None) -> SaleLots:
        """The lots a sale example reduces, each with the units it gives up (`_lots_to_sell`).

        Only lots costed in the sale's `currency` count; where the account holds none, no lot is named, only the
        currencies its lots are costed in (w1/458). Nor is one that a refused row before the sale is told to take
        (w1/775), or that another posting of its own transaction takes (w1/797).
        """
        key = "sale", posting.account, str(posting.units), currency, unheld_lots._line(posting)
        if key not in self.read(entry):
            found = self._sale_lots(entry, posting, currency)
            self.read(entry)[key] = found
        return cast(SaleLots, self.read(entry)[key])

    def _sale_lots(self, entry: Any, posting: Any, currency: str | None) -> SaleLots:
        booking, lots, others = self.held_lots(entry, posting, currency)
        if not lots and others:
            return SaleLots([], others)
        account, commodity, sold = posting.account, posting.units.currency, -posting.units.number
        legs, hidden = _lots_to_sell(lots, sold, booking)
        named, unnamed = self._lots_beside(entry, posting, lots)
        taken, beside = self.told.taken(entry, {(account, commodity)}), [*named, *unnamed]
        if not (taken or beside):
            return SaleLots(legs, hidden=hidden)
        left = [lot for lot in self.free_lots(entry, posting) if currency in (None, lot.cost.currency)]
        if (holds := sum((lot.units.number for lot in left), Decimal(0))) < sold:
            where, after = f"a cost in {currency}" if others else "cost", _after(taken, commodity, beside)
            return SaleLots([], short=_too_few(account, commodity, entry.date, sold, holds, where, after))
        # `{}` was ambiguous among the lots, or may take the one that another posting names.
        in_full = self.told.unnamed(booking, lots) or bool(named)

        def to_sell(left: Sequence[Any]) -> tuple[list[tuple[Decimal, str]], bool]:
            found, hidden = _lots_to_sell(left, sold, booking)
            if in_full and found[0][1] == "{}":
                lots = sorted(_lots_taken(account, left, sold, booking), key=lambda lot: lot.cost.date)
                found = [(lot.units, lot.spec) for lot in lots]
            return found, hidden

        found, hidden = to_sell(left)
        if taken and found != (to_sell(_lots_less(lots, beside))[0] if beside else legs):
            return SaleLots(found, hidden=hidden, allows=f"This allows for {taken} first.")
        return SaleLots(found, hidden=hidden)

    def lots_told(self, entry: Any, posting: Any, currency: str | None) -> list[MovedLot]:
        """The lots that `sale_lots` has a posting take, with the units of each."""
        left = [lot for lot in self.free_lots(entry, posting) if currency in (None, lot.cost.currency)]
        legs = self.sale_lots(entry, posting, currency).legs
        return _lots_named(posting.account, left, legs, self.booking(posting.account))

    def free_lots(self, entry: Any, posting: Any) -> list[Any]:
        """The lots of a posting's commodity that its account has for it, oldest first: less what refused rows before
        its transaction take (w1/775), and what the other postings of that do (w1/797)."""
        lots = self.told.left_lots(entry, posting)
        named, unnamed = self._lots_beside(entry, posting, lots)
        return _lots_less(lots, [*named, *unnamed]) if named or unnamed else lots

    def named_beside(self, entry: Any, posting: Any, lots: Sequence[Any]) -> list[MovedLot]:
        """What the other postings of a posting's transaction take of the `lots` by name."""
        return self._lots_beside(entry, posting, lots)[0]

    def _lots_beside(self, entry: Any, posting: Any, lots: Sequence[Any]) -> tuple[list[MovedLot], list[MovedLot]]:
        """What the other postings of its transaction take of the `lots` that a posting's account holds: those that name
        a lot, wherever they stand, and those before it that name none."""
        from beancount.core.data import Booking
        from beancount.core.position import Cost

        account, commodity, line = posting.account, posting.units.currency, unheld_lots._line(posting)
        beside = [
            leg
            for leg in entry.postings
            if leg is not posting
            and leg.account == account
            and unheld_lots._units(leg) < 0
            and leg.units.currency == commodity
            and unheld_lots._line(leg) != line
        ]
        if not beside or line is None:
            return [], []
        booking = self.booking(account)
        left = list(lots)
        named: list[MovedLot] = []
        unnamed: list[MovedLot] = []
        open_ = [leg for leg in beside if not isinstance(leg.cost, Cost) and _names_no_lot(leg.cost)]
        for leg in beside:
            if any(leg is other for other in open_):
                continue
            if isinstance(leg.cost, Cost):
                fit = [lot for lot in left if lot.cost == leg.cost]
            elif booking is Booking.NONE:
                terms = _cost_terms(leg.cost, leg.units, entry.date)
                fit = [lot for lot in left if _cost_terms(lot.cost, lot.units) == terms]
            else:
                fit = [lot for lot in left if _spec_matches(leg, lot.cost)]
            taken = _lots_taken(account, fit, -leg.units.number, booking)
            named += taken
            left = _lots_less(left, taken)
        for leg in open_:
            if left and (unheld_lots._line(leg) or line) < line:
                legs = _lots_to_sell(left, -leg.units.number, booking)[0]
                taken = _lots_named(account, left, legs, booking)
                unnamed += taken
                left = _lots_less(left, taken)
        return named, unnamed

    @cached_property
    def uncosted_postings(self) -> dict[tuple[str, str], list[tuple[Any, Any]]]:
        """Each account's postings with no cost, by commodity and in load order: where the units a sale at cost cannot
        reduce came from (w1/440)."""
        uncosted: dict[tuple[str, str], list[tuple[Any, Any]]] = {}
        for prior in self.entries:
            for posting in getattr(prior, "postings", None) or []:
                if posting.cost is None and isinstance(getattr(posting.units, "number", None), Decimal):
                    key = (posting.account, posting.units.currency)
                    uncosted.setdefault(key, []).append((prior, posting))
        return uncosted

    def loose_held(self, entry: Any, account: str, commodity: str) -> Decimal:
        """How many units of a commodity with no cost an account holds before `entry`."""
        place = _meta_location(entry)
        loose = [
            leg.units.number
            for prior, leg in self.uncosted_postings.get((account, commodity), ())
            if prior.date <= entry.date and _meta_location(prior) != place and _meta_location(leg) not in self.given_up
        ]
        return sum(loose, Decimal(0))

    def all_held(self, entry: Any, posting: Any, *, left: bool = True, beside: bool = False) -> _Holding:
        """What a posting's account holds of its commodity before `entry`, at cost or else with none (w1/732), and with
        `left` less what the refused rows before it are told to take (w1/775). With `beside`, less the lots that the
        other postings of `entry` name (w1/797)."""
        booking, lots, _ = self.held_lots(entry, posting, None)
        named, after = False, ""
        if left and (taken := self.told.taken(entry, {(posting.account, posting.units.currency)})):
            named, after = self.told.unnamed(booking, lots), f" after {taken}"
            lots = self.told.left_lots(entry, posting)
        if beside and (own := self.named_beside(entry, posting, lots)):
            named, after = True, _after(after.removeprefix(" after "), posting.units.currency, own)
            lots = _lots_less(lots, own)
        currencies = {lot.cost.currency for lot in lots}
        for account, commodity in self.lot_postings:
            if account == posting.account and commodity != posting.units.currency:
                currencies |= {lot.cost.currency for lot in self.holding(entry, account, commodity)}
        loose = Decimal(0) if lots else self.loose_held(entry, posting.account, posting.units.currency)
        return _Holding(booking, lots, loose, currencies, named, after)

    def fetched(self, entry: Any, sales: Sequence[Any]) -> Fetched:
        """What the other postings of `entry` say that its postings `sales` went for in all (w1/797)."""
        key = "fetched", *((sale.account, str(sale.units), unheld_lots._line(sale)) for sale in sales)
        if key not in self.read(entry):
            found = untaken_gains.fetched(self, entry, sales)
            self.read(entry)[key] = found
        return cast(Fetched, self.read(entry)[key])

    def paid_beside(self, entry: Any, sales: Sequence[Any], apart: Mapping[str, Decimal]) -> Sequence[str] | None:
        """The posting given no amount with what it gets, or pays, once `sales` have their prices, less what is traded
        `apart` from this entry; None where that is not known (w1/799)."""
        return untaken_gains.blank_of(self, entry, sales, apart).paid

    def cost_flow(self, entry: Any, posting: Any) -> tuple[dict[Any, Decimal], Counter[Any]]:
        """What a posting's account holds of its commodity at cost before each entry, by the entry's place, and how
        often it is given a lot of each date, read once however many purchases ask (w1/764)."""
        from beancount.core.position import Cost

        key = (posting.account, posting.units.currency)
        if key not in self._cost_flows:
            before: dict[Any, Decimal] = {}
            dates: Counter[Any] = Counter()
            total = Decimal(0)
            for prior, leg in self.lot_postings.get(key, ()):
                before.setdefault(_meta_location(prior), total)
                if isinstance(leg.cost, Cost):
                    total += leg.units.number
                    dates[leg.cost.date] += leg.units.number > 0
            self._cost_flows[key] = before, dates
        return self._cost_flows[key]
