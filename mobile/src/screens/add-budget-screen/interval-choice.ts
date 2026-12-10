import type { FiscalYearEnd } from "../../common/fiscal-year";
import { refusesBudgetInterval } from "../budget-screen/build-budget-entry";
import {
  budgetIntervalOptions,
  nearestWritableInterval,
  writableBudgetInterval,
  type WritableBudgetInterval,
} from "../budget-screen/selectors/budget-labels";

/**
 * The cadence the form starts at. An Update keeps its card's, as the schema
 * names it: `year` is YEARLY and `fiscal_year` FISCAL_YEAR, so changing only
 * the amount keeps a fiscal budget fiscal (w23-routine/335). Add starts
 * Monthly.
 */
export function initialBudgetInterval(
  cardInterval: string | undefined,
): WritableBudgetInterval {
  return cardInterval ? writableBudgetInterval(cardInterval) : "MONTHLY";
}

/**
 * Whether a failed save was a server older than fiscal budget writes refusing
 * the fiscal cadence it was sent. Nothing ran, so nothing was written, and the
 * form goes back to the calendar cadences (`FiscalWriteState.refused`).
 */
export function olderServerRefusedFiscal(
  interval: WritableBudgetInterval,
  error: unknown,
): boolean {
  return (
    (interval === "FISCAL_YEAR" || interval === "FISCAL_QUARTER") &&
    refusesBudgetInterval(error)
  );
}

/** What the ledger's `fiscal-year-end` read and the server have said so far. */
export type FiscalWriteState = {
  /** The ledger's year end; undefined until read, or when the read failed. */
  yearEnd: FiscalYearEnd | null | undefined;
  /** Whether the read has answered, with the year end or with an error. */
  settled: boolean;
  /**
   * Whether the server refused a fiscal cadence as a `BudgetInterval` it does
   * not have: one older than fiscal budget writes (`8d2eff2dc`).
   */
  refused: boolean;
};

/**
 * The Interval row's options and whether Done may send the chosen cadence.
 * The options are the ledger's (`budgetIntervalOptions`). A cadence outside
 * them, a stored fiscal one the year end no longer permits or one an older
 * server refused, keeps Done disabled and is explained before Done, and the
 * picker then opens on its calendar twin (w23-routine/314). Nothing is said
 * while the year end is still being read.
 */
export function budgetIntervalChoice(
  interval: WritableBudgetInterval,
  fiscal: FiscalWriteState,
): {
  options: WritableBudgetInterval[];
  sendable: boolean;
  notWritable: boolean;
  pickerValue: WritableBudgetInterval;
} {
  const options = budgetIntervalOptions(
    fiscal.refused ? undefined : fiscal.yearEnd,
  );
  const sendable = options.includes(interval);
  return {
    options,
    sendable,
    notWritable: !sendable && (fiscal.settled || fiscal.refused),
    pickerValue: sendable ? interval : nearestWritableInterval(interval),
  };
}
