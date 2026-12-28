"""Parsing and computing budgets."""

from __future__ import annotations

from collections import Counter, defaultdict
from decimal import Decimal
from fractions import Fraction
from typing import TYPE_CHECKING, Any, NamedTuple

from beancount.core.account import TYPE as ACCOUNT_TYPE
from beancount.core.account import is_valid as is_valid_account
from beancount.core.amount import Amount

from fava.helpers import BeancountError
from fava.util.date import days_in_daterange, get_interval


if TYPE_CHECKING:  # pragma: no cover
    import datetime
    from collections.abc import Collection, Mapping, Sequence

    from fava.beans.abc import Custom
    from fava.ledger import FavaLedger
    from fava.util.date import FiscalYearEnd, Interval


class Budget(NamedTuple):
    """A budget entry."""

    account: str
    date_start: datetime.date
    period: Interval
    number: Decimal
    currency: str


BudgetDict = dict[str, list[Budget]]
"""A map of account names to lists of budget entries."""


class BudgetError(BeancountError):
    """Error with a budget."""


class BudgetModule:
    """Parses budget entries."""

    def __init__(self, ledger: FavaLedger) -> None:
        self._budget_entries: BudgetDict = {}
        self.errors: Sequence[BudgetError] = []
        self.ledger = ledger
        self.load_file()

    def load_file(self) -> None:
        self._budget_entries, self.errors = parse_budgets(
            self.ledger.all_entries_by_type.Custom,
            self.ledger.fava_options.fiscal_year_end,
            self.ledger.root_accounts,
        )

    @property
    def accounts(self) -> list[str]:
        """The accounts that declare a budget (Beancount.io change: `bea report budget`)."""
        return sorted(self._budget_entries)

    @property
    def entries(self) -> BudgetDict:
        """The parsed budgets by account (Beancount.io change: `bea report budget`, w1/454)."""
        return self._budget_entries

    @property
    def precision(self) -> dict[str, int]:
        """Fractional digits of valid budget amounts (Beancount.io change)."""
        precision: dict[str, int] = {}
        for entries in self._budget_entries.values():
            for budget in entries:
                exponent = budget.number.as_tuple().exponent
                digits = max(0, -exponent) if isinstance(exponent, int) else 0
                precision[budget.currency] = max(digits, precision.get(budget.currency, 0))
        return precision

    def calculate(
        self,
        account: str,
        begin_date: datetime.date,
        end_date: datetime.date,
        *,
        precision: Mapping[str, int] | None = None,
    ) -> Mapping[str, Decimal]:
        """Calculate the budget for an account in an interval."""
        return calculate_budget(
            self._budget_entries,
            account,
            begin_date,
            end_date,
            precision=precision,
        )

    def calculate_children(
        self,
        account: str,
        begin_date: datetime.date,
        end_date: datetime.date,
    ) -> Mapping[str, Decimal]:
        """Calculate the budget for an account including its children."""
        return calculate_budget_children(
            self._budget_entries,
            account,
            begin_date,
            end_date,
        )


def parse_budgets(
    custom_entries: Sequence[Custom],
    fye: FiscalYearEnd,
    roots: Collection[str],
) -> tuple[BudgetDict, Sequence[BudgetError]]:
    """Parse budget directives from custom entries.

    Args:
        custom_entries: the Custom entries to parse budgets from.
        fye: the ledger's fiscal year end, under which `fiscal_year` and
            `fiscal_quarter` are budget intervals, as in Fava 1.31.
        roots: the ledger's five root account names, any of which a quoted
            budget may name whole (Beancount.io change).

    Returns:
        A dict of accounts to lists of budgets.

    Example:
        2015-04-09 custom "budget" Expenses:Books "monthly" 20.00 EUR
    """
    budgets: BudgetDict = defaultdict(list)
    errors = []

    for entry in (entry for entry in custom_entries if entry.type == "budget"):
        try:
            # Beancount.io: custom syntax permits any value first, but a
            # budget's row is keyed by it. A number, date or amount there
            # crashed the report's sort; a quoted `"Food"` became a row.
            if not _names_account(entry.values[0], roots):
                errors.append(
                    BudgetError(
                        entry.meta,
                        "Invalid account for budget entry",
                        entry,
                    ),
                )
                continue
            interval = get_interval(str(entry.values[1].value), fye)
            if not interval:
                errors.append(
                    BudgetError(
                        entry.meta,
                        "Invalid interval for budget entry",
                        entry,
                    ),
                )
                continue
            # Beancount.io: custom syntax permits scalar values here, but a
            # budget requires an amount. Diagnose this directive alone.
            amount = entry.values[2].value
            if not isinstance(amount, Amount):
                errors.append(
                    BudgetError(
                        entry.meta,
                        "Invalid amount for budget entry: expected NUMBER CURRENCY",
                        entry,
                    ),
                )
                continue
            budget = Budget(
                entry.values[0].value,
                entry.date,
                interval,
                amount.number,
                amount.currency,
            )
            budgets[budget.account].append(budget)
        except (IndexError, TypeError):
            errors.append(
                BudgetError(entry.meta, "Failed to parse budget entry", entry),
            )

    return budgets, errors


def _names_account(value: Any, roots: Collection[str]) -> bool:
    """Whether a custom value names an account (Beancount.io change, w1/301).

    An unquoted account is one the loader already read as such. A quoted
    string counts when it is spelled as one the loader would read, including
    a CJK or Thai leaf `is_valid` refuses (w5/829), or is one of the ledger's
    `roots`: `"Expenses"` budgets all spending, and only quoted, since an
    account token has two parts at least (w23-routine/535).
    """
    if value.dtype == ACCOUNT_TYPE:
        return True
    name = value.value
    if not isinstance(name, str):
        return False
    from bea_engine.ledger.text import _loads_as_account

    return name in roots or is_valid_account(name) or _loads_as_account(name)


def _matching_budgets(
    budgets: Sequence[Budget],
    date_active: datetime.date,
) -> Mapping[str, Budget]:
    """Find matching budgets.

    Returns:
        The budget that is active on the specified date for the
        specified account.
    """
    last_seen_budgets = {}
    for budget in budgets:
        if budget.date_start <= date_active:
            last_seen_budgets[budget.currency] = budget
        else:
            break
    return last_seen_budgets


def calculate_budget(
    budgets: BudgetDict,
    account: str,
    date_from: datetime.date,
    date_to: datetime.date,
    *,
    precision: Mapping[str, int] | None = None,
) -> Mapping[str, Decimal]:
    """Calculate budget for an account.

    Args:
        budgets: A list of :class:`Budget` entries.
        account: An account name.
        date_from: Starting date.
        date_to: End date (exclusive).
        precision: Optional fractional digits per currency for one final half-up rounding.

    Returns:
        A dictionary of currency to Decimal with the budget for the
        specified account and period.
    """
    budget_list = budgets.get(account, None)
    if budget_list is None:
        return {}

    # Beancount.io: repeated Decimal division perturbs exact halfway shares.
    # Keep the existing daily matching/calendar rules, accumulating exactly
    # until the requested period's total is rounded once.
    currency_dict: dict[str, Fraction] = defaultdict(Fraction)

    for day in days_in_daterange(date_from, date_to):
        matches = _matching_budgets(budget_list, day)
        for budget in matches.values():
            days_in_period = budget.period.number_of_days(day)
            currency_dict[budget.currency] += Fraction(budget.number) / days_in_period
    if precision is None:
        # Existing non-report callers receive unquantized Decimals.
        return {
            currency: Decimal(value.numerator) / Decimal(value.denominator) for currency, value in currency_dict.items()
        }
    return {currency: _round_budget(value, precision.get(currency, 2)) for currency, value in currency_dict.items()}


def _round_budget(value: Fraction, digits: int) -> Decimal:
    """Round an exact share half up, without applying a Decimal context (Beancount.io)."""
    scaled = abs(value) * Fraction(10) ** digits
    units, remainder = divmod(scaled.numerator, scaled.denominator)
    if remainder * 2 >= scaled.denominator:
        units += 1
    # A rounded zero has no sign, as elsewhere (the report's `_amounts`).
    return Decimal((1 if value < 0 and units else 0, Decimal(units).as_tuple().digits, -digits))


def calculate_budget_children(
    budgets: BudgetDict,
    account: str,
    date_from: datetime.date,
    date_to: datetime.date,
) -> Mapping[str, Decimal]:
    """Calculate budget for an account including budgets of its children.

    Args:
        budgets: A list of :class:`Budget` entries.
        account: An account name.
        date_from: Starting date.
        date_to: End date (exclusive).

    Returns:
        A dictionary of currency to Decimal with the budget for the
        specified account and period.
    """
    currency_dict: dict[str, Decimal] = Counter()  # type: ignore[assignment]

    for child in budgets:
        if child.startswith(account):
            currency_dict.update(
                calculate_budget(budgets, child, date_from, date_to),
            )
    return dict(currency_dict)
