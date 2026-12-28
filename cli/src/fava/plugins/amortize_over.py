# pylint: skip-file
# Copyright (c) 2017 Cary Kempston
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
# The above copyright notice and this permission notice shall be included in
# all copies or substantial portions of the Software.
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
from __future__ import annotations

import re
from collections import namedtuple
from datetime import date
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Directive, Transaction
from dateutil.relativedelta import relativedelta


__plugins__ = ["amortize_over"]

AmortizationError = namedtuple("AmortizationError", "source message entry")

# 1200 periods is 100 years. The value is ledger data, so an absurd one must
# fail on its own transaction rather than stall every load.
MAX_AMORTIZE_MONTHS = 1200

# The most copies one pass of this plugin may make. The hosted port holds a
# ledger's passes to this number together and reports it in the same words
# (``MAX_GENERATED_COPIES`` there); ``fava.plugins.forecast`` keeps it too.
MAX_GENERATED_COPIES = 100_000

# ASCII digits only, as in the hosted port: Python's ``\d`` and ``Decimal`` also
# read other scripts' digits, which JavaScript's ``\d`` does not.
_WHOLE_NUMBER_TEXT = re.compile(r"[+-]?[0-9]+(?:\.[0-9]+)?")


def amortize_over(
    entries: list[Directive],
    _unused_options_map: dict[str, object],
) -> tuple[list[Directive], list[AmortizationError]]:
    """Repeat a transaction based on metadata.
    Args:
      entries: A list of directives. We're interested only in the
               Transaction instances.
      _unused_options_map: A parser options dict.
    Returns:
      A list of entries and a list of errors.
    Example use:
    This plugin will convert the following transactions
        2017-06-01 * "Pay car insurance"
            Assets:Bank:Checking               -600.00 USD
            Assets:Prepaid-Expenses
        2017-06-01 * "Amortize car insurance over six months"
            amortize_months: 3
            Assets:Prepaid-Expenses            -600.00 USD
            Expenses:Insurance:Auto
    into the following transactions over six months:
        2017/06/01 * Pay car insurance
            Assets:Bank:Checking               -600.00 USD
            Assets:Prepaid-Expenses             600.00 USD
        2017/06/01 * Amortize car insurance over six months
            Assets:Prepaid-Expenses            -200.00 USD
            Expenses:Insurance:Auto             200.00 USD
        2017/07/01 * Amortize car insurance over six months
            Assets:Prepaid-Expenses            -200.00 USD
            Expenses:Insurance:Auto             200.00 USD
        2017/08/01 * Amortize car insurance over six months
            Assets:Prepaid-Expenses            -200.00 USD
            Expenses:Insurance:Auto             200.00 USD
    Note that transactions are not included past today's date.  For example,
    if the above transactions are processed on a date of 2017/07/25, the
    transaction dated 2017/08/01 is not included.

    Each transaction is amortized on its own. One that cannot be (not exactly
    two postings, or ``amortize_months`` that is not a whole number from 1 to
    1200, written as a number or as ASCII digits in a string) stays in the ledger
    unchanged and is reported at its own line; every other one still splits.
    The rules and messages match the hosted ledger service's port.

    The pass makes at most ``MAX_GENERATED_COPIES`` copies. The first transaction
    whose copies do not fit, and every one after it, stays unchanged, and one
    error at the first counts them all.
    """
    new_entries: list[Directive] = []
    errors: list[AmortizationError] = []
    copies_left = MAX_GENERATED_COPIES
    over_budget: list[Transaction] = []

    for entry in entries:
        if isinstance(entry, Transaction) and "amortize_months" in entry.meta:
            result = amortize_transaction(entry, copies_left)
            if result is None:
                copies_left = 0
                over_budget.append(entry)
                new_entries.append(entry)
                continue
            a_entries, a_errors = result
            if not a_errors:
                copies_left -= len(a_entries)
            new_entries.extend(a_entries)
            errors.extend(a_errors)
        else:
            # Always replicate the existing entries - unless 'amortize_months'
            # is in the metadata
            new_entries.append(entry)

    if over_budget:
        message = (
            f"Transactions not amortized: {len(over_budget)}. "
            f"Plugins can generate at most {MAX_GENERATED_COPIES} entries in one ledger."
        )
        errors.append(AmortizationError(over_budget[0].meta, message, over_budget[0]))
    return new_entries, errors


def split_amount(amount: Decimal, periods: int) -> list[Decimal]:
    """Split ``amount`` into ``periods`` parts quantized like it, summing to it exactly."""
    parts: list[Decimal] = []
    remainder = amount
    for remaining in range(periods, 1, -1):
        part = (remainder / remaining).quantize(amount)
        parts.append(part)
        remainder -= part
    parts.append(remainder)
    return parts


def _whole_months(value: object) -> int | None:
    """Read ``amortize_months`` as a whole number, or None when it is not one."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        text = value.strip()
        if _WHOLE_NUMBER_TEXT.fullmatch(text) is None:
            return None
        value = Decimal(text)
    if isinstance(value, int):
        return value
    if isinstance(value, Decimal) and value.is_finite() and value == value.to_integral_value():
        return int(value)
    return None


def _refused(entry: Transaction, message: str) -> tuple[list[Transaction], list[AmortizationError]]:
    """Keep ``entry`` as written and report why it was not amortized."""
    return [entry], [AmortizationError(entry.meta, message, entry)]


def _copies_due(start: date, periods: int, today: date) -> int:
    """Count the monthly copies dated up to ``today``; later ones are not included."""
    elapsed = (today.year - start.year) * 12 + today.month - start.month
    if elapsed < 0:
        return 0
    if start + relativedelta(months=elapsed) <= today:
        elapsed += 1
    return min(elapsed, periods)


def amortize_transaction(
    entry: Transaction, copies_left: int = MAX_GENERATED_COPIES
) -> tuple[list[Transaction], list[AmortizationError]] | None:
    """Split one transaction, or return None when it needs more than ``copies_left`` copies."""
    if len(entry.postings) != 2:
        return _refused(entry, "Amortized transactions must have exactly two postings.")

    first_posting_units = entry.postings[0].units
    if first_posting_units is None or first_posting_units.number is None:
        return _refused(entry, "First posting must have units specified.")

    periods = _whole_months(entry.meta["amortize_months"])
    if periods is None or periods < 1:
        return _refused(entry, "amortize_months must be a positive integer.")
    if periods > MAX_AMORTIZE_MONTHS:
        return _refused(
            entry,
            f"amortize_months is {periods}, which exceeds the maximum of {MAX_AMORTIZE_MONTHS} months; the transaction was not amortized.",
        )

    today = date.today()
    copies = _copies_due(entry.date, periods, today)
    if copies > copies_left:
        return None

    amount = abs(first_posting_units.number)
    currency = first_posting_units.currency

    monthly_amounts = split_amount(amount, periods)

    new_entries: list[Transaction] = []
    for n_month, monthly_number in enumerate(monthly_amounts[:copies]):
        new_date = entry.date + relativedelta(months=n_month)
        new_postings = []
        for posting in entry.postings:
            new_monthly_number = monthly_number
            posting_units = posting.units
            if posting_units is not None and posting_units.number is not None and posting_units.number < 0:
                new_monthly_number = -monthly_number
            new_posting = posting._replace(units=Amount(number=new_monthly_number, currency=currency))
            new_postings.append(new_posting)

        new_entries.append(
            entry._replace(
                narration=f"{entry.narration} ({n_month + 1}/{periods})",
                postings=new_postings,
                date=new_date,
            )
        )
    return new_entries, []
