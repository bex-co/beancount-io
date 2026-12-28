"""Recurring-transaction forecasting via narration markers.

Transactions flagged ``#`` act as templates for recurring activity. When the
narration ends with a bracketed recurrence marker, the template is removed
from the ledger and replaced by one concrete copy per occurrence::

    2014-03-08 # "Electricity bill [MONTHLY]"
      Expenses:Electricity   50.10 USD
      Assets:Checking       -50.10 USD

The marker grammar is::

    [FREQUENCY]
    [FREQUENCY SKIP <n> TIMES]
    [FREQUENCY REPEAT <n> TIMES]
    [FREQUENCY UNTIL <YYYY-MM-DD>]

where FREQUENCY is one of DAILY, WEEKLY, MONTHLY or YEARLY, and the optional
clauses must appear in the order above (they can be combined). ``SKIP n
TIMES`` stretches the interval to every (n+1)-th period. ``REPEAT n TIMES``
caps the number of occurrences and wins over ``UNTIL`` when both are given.
Without either bound, occurrences run through the end of the current calendar
year. Generated copies keep every field of the template (flag, payee,
postings, tags, links, metadata); only the date and the narration (with the
marker stripped) change. ``#``-flagged transactions without a valid marker
are passed through untouched.

Each template expands on its own. One that cannot (an UNTIL that is not a
real calendar date, a recurrence that leaves the years 1-9999, or one that
asks for more occurrences than its frequency's limit) stays in the ledger as
written and is reported at its own line, while every other template still
expands. One pass makes at most ``MAX_GENERATED_COPIES`` copies: the first
template whose copies do not fit, and every one after it, stays as written, and
one error at the first counts them all. The limits and messages match the hosted ledger service's port of
this plugin, so one ledger reads the same in both places.

This is a from-scratch MIT-licensed reimplementation of the marker
convention established by the ``beancount.plugins.forecast`` example plugin
that shipped with Beancount v2; it is drop-in compatible with ledgers that
use that syntax.

Copyright (c) 2019-2026 Beancount.io
License: MIT
"""

from __future__ import annotations

import datetime
import itertools
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

from beancount.core import data
from dateutil import rrule

from fava.helpers import BeancountError


if TYPE_CHECKING:  # pragma: no cover
    from typing import Literal

    from fava.beans.types import BeancountOptions

    _Frequency = Literal[0, 1, 2, 3]


__plugins__ = ("forecast_plugin",)


FORECAST_FLAG = "#"

_FREQUENCIES: dict[str, _Frequency] = {
    "DAILY": rrule.DAILY,
    "WEEKLY": rrule.WEEKLY,
    "MONTHLY": rrule.MONTHLY,
    "YEARLY": rrule.YEARLY,
}

# The most occurrences one template may expand to. DAILY allows roughly a
# century; a template past its limit is refused rather than cut short.
_OCCURRENCE_LIMITS: dict[str, int] = {
    "DAILY": 40_000,
    "WEEKLY": 10_000,
    "MONTHLY": 1_200,
    "YEARLY": 1_200,
}

# The most copies one pass of this plugin may make. The hosted port holds a
# ledger's passes to this number together and reports it in the same words
# (``MAX_GENERATED_COPIES`` there); ``fava.plugins.amortize_over`` keeps it too.
MAX_GENERATED_COPIES = 100_000

# Marker and UNTIL digits are ASCII, as in the hosted port: Python's ``\d`` also
# reads other scripts' digits, and ``int`` reads them too.
_CALENDAR_DATE = re.compile(r"([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})")


class ForecastError(BeancountError):
    """A template that could not be expanded; it stays in the ledger as written."""


class _InvalidRecurrence(ValueError):
    """Why one template's marker cannot be expanded."""


_MARKER = re.compile(
    r"(?P<narration>^.*)"
    r"\[(?P<frequency>DAILY|WEEKLY|MONTHLY|YEARLY)"
    r"(?:\s+SKIP\s+(?P<skip>[1-9][0-9]*)\s+TIMES?)?"
    r"(?:\s+REPEAT\s+(?P<repeat>[1-9][0-9]*)\s+TIMES?)?"
    r"(?:\s+UNTIL\s+(?P<until>[0-9-]+))?"
    r"\]",
    # An existing multiline narration is valid input; its marker still counts.
    re.DOTALL,
)


@dataclass(frozen=True)
class _Recurrence:
    """A parsed narration recurrence marker."""

    narration: str
    frequency_name: str
    frequency: _Frequency
    interval: int
    count: int | None
    until: datetime.date | None


def _parse_until(raw: str) -> datetime.date:
    """Read an UNTIL bound, which must be a real calendar date."""
    match = _CALENDAR_DATE.fullmatch(raw)
    if match is not None:
        try:
            return datetime.date(int(match[1]), int(match[2]), int(match[3]))
        except ValueError:
            pass
    msg = f"Invalid forecast UNTIL date: {raw}"
    raise _InvalidRecurrence(msg)


def _parse_marker(narration: str) -> _Recurrence | None:
    """Parse the trailing ``[...]`` recurrence marker, if there is one.

    Raises ``_InvalidRecurrence`` for a marker that cannot be expanded.
    """
    match = _MARKER.search(narration)
    if match is None:
        return None
    frequency_name = match["frequency"]
    limit = _OCCURRENCE_LIMITS[frequency_name]
    count = int(match["repeat"]) if match["repeat"] else None
    if count is not None and count > limit:
        msg = f"Forecast recurrence requests {count} occurrences, exceeding the {frequency_name} maximum of {limit}."
        raise _InvalidRecurrence(msg)
    until: datetime.date | None = None
    if count is None:
        if match["until"]:
            until = _parse_until(match["until"])
        else:
            until = datetime.date(datetime.date.today().year, 12, 31)
    skips = int(match["skip"]) if match["skip"] else 0
    return _Recurrence(
        narration=match["narration"].strip(),
        frequency_name=frequency_name,
        frequency=_FREQUENCIES[frequency_name],
        interval=skips + 1,
        count=count,
        until=until,
    )


def _occurrences(
    template: data.Transaction, recurrence: _Recurrence, copies_left: int
) -> list[data.Transaction] | None:
    """Instantiate the template once per recurrence date.

    Returns None when that takes more than ``copies_left`` copies.

    Raises ``_InvalidRecurrence`` when the recurrence exceeds its frequency's
    limit or runs past the year 9999 before reaching its REPEAT count, where
    ``rrule`` would otherwise stop silently.
    """
    limit = _OCCURRENCE_LIMITS[recurrence.frequency_name]
    rule = rrule.rrule(
        recurrence.frequency,
        dtstart=template.date,
        interval=recurrence.interval,
        count=recurrence.count,
        until=recurrence.until,
    )
    dates = [occurrence.date() for occurrence in itertools.islice(rule, min(limit, copies_left) + 1)]
    if len(dates) > limit:
        msg = f"Forecast recurrence exceeds the {recurrence.frequency_name} maximum of {limit} occurrences."
        raise _InvalidRecurrence(msg)
    if len(dates) > copies_left:
        return None
    if recurrence.count is not None and len(dates) < recurrence.count:
        msg = "Forecast recurrence exceeds the supported date range."
        raise _InvalidRecurrence(msg)
    return [template._replace(date=date, narration=recurrence.narration) for date in dates]


def forecast_plugin(
    entries: list[data.Directive], _options_map: BeancountOptions
) -> tuple[list[data.Directive], list[BeancountError]]:
    """Expand ``#``-flagged template transactions into recurring copies."""
    regular: list[data.Directive] = []
    generated: list[data.Directive] = []
    errors: list[BeancountError] = []
    copies_left = MAX_GENERATED_COPIES
    over_budget: list[data.Transaction] = []
    for entry in entries:
        if not (isinstance(entry, data.Transaction) and entry.flag == FORECAST_FLAG):
            regular.append(entry)
            continue
        try:
            recurrence = _parse_marker(entry.narration or "")
            if recurrence is None:
                # Markerless `#` transactions sort in with the generated entries,
                # after all regular ones — matches the ordering of the original
                # beancount v2 plugin, which downstream consumers rely on.
                generated.append(entry)
                continue
            occurrences = _occurrences(entry, recurrence, copies_left)
        except (ValueError, OverflowError) as error:
            # One bad template must not undo every other one: keep it as
            # written, in the generated section, and name it in the error.
            generated.append(entry)
            errors.append(ForecastError(entry.meta, f"Forecast template was not expanded: {error}", entry))
            continue
        if occurrences is None:
            copies_left = 0
            over_budget.append(entry)
            generated.append(entry)
            continue
        copies_left -= len(occurrences)
        generated.extend(occurrences)
    if over_budget:
        message = (
            f"Forecast templates not expanded: {len(over_budget)}. "
            f"Plugins can generate at most {MAX_GENERATED_COPIES} entries in one ledger."
        )
        errors.append(ForecastError(over_budget[0].meta, message, over_budget[0]))
    generated.sort(key=data.entry_sortkey)
    return regular + generated, errors
