/**
 * Windowed per-payee series for recurrence detection: map `queryShell` rows into
 * `Map<payee, SeriesPoint[]>`, summing same-day same-currency amounts so a
 * multi-posting transaction is one event.
 *
 * Free of `@/` value imports so the jest-lite runner can require it.
 */

import type { SeriesPoint } from "./detect-recurrence";
import {
  asNumber,
  asString,
  columnIndex,
  moneyRootsBqlFilter,
  type QueryResultTableLike,
} from "./bql-table";
import { utcDate } from "../../../common/calendar-date";

/**
 * How far back the series statement looks. ~37 months fits three yearly events
 * plus margin (the milestone's "covers yearly cadence with margin" intent);
 * a literal 15 months only ever holds two Dec-31 samples, which fails the
 * ≥3-event eligibility rule. Validated 2026-08-20 against `open_ledger/minimax`.
 */
export const PAYEE_SERIES_WINDOW_MONTHS = 37;

/** Column aliases on the fixed series statement. */
const COL = {
  date: "txn_date",
  payee: "payee",
  amount: "amount",
  currency: "currency",
  account: "account",
  costNumber: "cost_number",
  costCurrency: "cost_currency",
} as const;

/**
 * Fixed app-authored BQL returning one posting row of (date, payee, amount,
 * currency) for Expenses/Income legs only — balance-sheet counterparts would
 * cancel signed amounts on the same day. Cutoff is interpolated by the app;
 * never shown to the user (see `.pm/DO_NOT_DO.md:18` / m35 README).
 *
 * Validated 2026-08-20 against live `queryShell` on `open_ledger/minimax`
 * (aliases `txn_date`/`amount` work; `account ~ '^Expenses' OR '^Income'`
 * filters dual legs; Decimal amounts arrive as strings).
 */
export function buildPayeeSeriesBql(
  cutoffDate: string,
  roots?: { expenses?: string; income?: string },
): string {
  // Debited legs too, for a payee that is mostly transfers (a card payment, an
  // ATM withdrawal); `mapPayeeSeries` uses them only for such a payee
  // (w21/173). Their cost, for one bought at cost (w21/711).
  return (
    "SELECT date as txn_date, payee, number as amount, currency, account, " +
    "cost_number, cost_currency " +
    "WHERE payee != '' " +
    `AND (${moneyRootsBqlFilter(roots)} OR number > 0) ` +
    `AND date >= ${cutoffDate}`
  );
}

/** Whether `account` sits under the ledger's Expenses or Income root. */
function isMoneyLeg(
  account: string,
  roots: { expenses?: string; income?: string },
): boolean {
  return [roots.expenses || "Expenses", roots.income || "Income"].some(
    (root) => account === root || account.startsWith(`${root}:`),
  );
}

/**
 * Shift a ledger `YYYY-MM-DD` by `months` (negative = past). Day-of-month is
 * preserved when valid; otherwise clamped to the target month's last day so
 * Jan 31 − 1 month → Dec 31, not an invalid date.
 */
export function shiftLedgerMonths(
  isoDate: string,
  months: number,
): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const zeroBased = month - 1 + months;
  const nextYear = year + Math.floor(zeroBased / 12);
  const nextMonth = (((zeroBased % 12) + 12) % 12) + 1;
  const lastDay = utcDate(nextYear, nextMonth, 0).getUTCDate();
  const nextDay = Math.min(day, lastDay);
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-${String(nextDay).padStart(2, "0")}`;
}

/** One payee's legs by day: date → currency → summed amount. */
type DayAmounts = Map<string, Map<string, number>>;

function addLeg(
  legs: Map<string, DayAmounts>,
  payee: string,
  date: string,
  currency: string,
  amount: number,
): void {
  const days: DayAmounts = legs.get(payee) ?? new Map();
  legs.set(payee, days);
  const day = days.get(date) ?? new Map<string, number>();
  days.set(date, day);
  // Summed legs carry float noise (10.99 + 0.88 is 11.870000000000001).
  day.set(currency, Number(((day.get(currency) ?? 0) + amount).toFixed(10)));
}

/**
 * Whether a payee reads from its debited transfer legs (`moved`) instead of its
 * Expenses/Income legs (`money`): it does when more of its days are transfers
 * than payments. A day is a transfer when it has no Expenses/Income leg, or
 * only a fee: a smaller one, beside an amount the payee also moves without any.
 *
 * So a card payment or a withdrawal is a transfer (w21/173), with or without
 * fees (w21/334). A mortgage payment and a paycheck are not, although they
 * debit the loan and the bank account: while those legs counted, one real
 * transfer made the whole payee a transfer (w23-routine/510).
 */
function isMostlyTransfers(moved: DayAmounts, money: DayAmounts): boolean {
  const movedAlone = new Set<string>();
  let transferDays = 0;
  for (const [date, amounts] of moved) {
    if (money.has(date)) continue;
    transferDays += 1;
    for (const [currency, amount] of amounts) {
      movedAlone.add(`${amount} ${currency}`);
    }
  }
  let moneyDays = 0;
  for (const [date, amounts] of money) {
    const beside = moved.get(date) ?? new Map<string, number>();
    const isFee =
      [...beside].some(([currency, amount]) =>
        movedAlone.has(`${amount} ${currency}`),
      ) &&
      // A fee in another currency than the transfer has no size to compare.
      [...amounts].every(
        ([currency, amount]) =>
          Math.abs(amount) < (beside.get(currency) ?? Infinity),
      );
    if (isFee) transferDays += 1;
    else moneyDays += 1;
  }
  return transferDays > moneyDays;
}

/** Cutoff date for the series window ending on `today`. */
export function payeeSeriesCutoff(today: string): string | null {
  return shiftLedgerMonths(today, -PAYEE_SERIES_WINDOW_MONTHS);
}

/**
 * Map a series table into per-payee points. Columns resolved by name; null /
 * unparseable cells skipped; same (payee, date, currency) amounts summed.
 */
export function mapPayeeSeries(
  table: QueryResultTableLike | null | undefined,
  roots: { expenses?: string; income?: string } = {},
): Map<string, SeriesPoint[]> {
  const result = new Map<string, SeriesPoint[]>();
  if (!table?.types || !table.rows) {
    return result;
  }

  const dateIdx = columnIndex(table.types, COL.date);
  const payeeIdx = columnIndex(table.types, COL.payee);
  const amountIdx = columnIndex(table.types, COL.amount);
  const currencyIdx = columnIndex(table.types, COL.currency);
  if (dateIdx < 0 || payeeIdx < 0 || amountIdx < 0 || currencyIdx < 0) {
    return result;
  }
  // Absent from older statements: every row is then a money leg.
  const accountIdx = columnIndex(table.types, COL.account);
  const costNumberIdx = columnIndex(table.types, COL.costNumber);
  const costCurrencyIdx = columnIndex(table.types, COL.costCurrency);

  /** Expenses/Income legs, by payee. */
  const money = new Map<string, DayAmounts>();
  /** The other debited legs, for payees that are mostly transfers. */
  const moved = new Map<string, DayAmounts>();

  for (const row of table.rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const payee = asString(row[payeeIdx]);
    const date = asString(row[dateIdx]);
    const currency = asString(row[currencyIdx]);
    const amount = asNumber(row[amountIdx]);
    if (!payee || !date || !currency || amount === null) {
      continue;
    }
    const account = accountIdx < 0 ? null : asString(row[accountIdx]);
    const moneyLeg = account === null || isMoneyLeg(account, roots);
    // A transfer into a holding bought at cost (a monthly $500 into VTI) is
    // the money paid, not the shares: 1.5625 VTI read as "~1.5625 VTI"
    // (w21/711).
    const costNumber =
      moneyLeg || costNumberIdx < 0 ? null : asNumber(row[costNumberIdx]);
    const costCurrency =
      costNumber === null || costCurrencyIdx < 0
        ? null
        : asString(row[costCurrencyIdx]);
    const [value, unit] =
      costNumber !== null && costCurrency
        ? [amount * costNumber, costCurrency]
        : [amount, currency];
    addLeg(moneyLeg ? money : moved, payee, date, unit, value);
  }

  for (const payee of new Set([...money.keys(), ...moved.keys()])) {
    const ownMoney: DayAmounts = money.get(payee) ?? new Map();
    const ownMoved: DayAmounts = moved.get(payee) ?? new Map();
    const transfer = isMostlyTransfers(ownMoved, ownMoney);
    const points: SeriesPoint[] = [];
    for (const [date, amounts] of transfer ? ownMoved : ownMoney) {
      for (const [currency, amount] of amounts) {
        points.push({
          date,
          currency,
          amount,
          ...(transfer ? { transfer: true as const } : {}),
        });
      }
    }
    points.sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) {
        return byDate;
      }
      return a.currency.localeCompare(b.currency);
    });
    result.set(payee, points);
  }

  return result;
}
