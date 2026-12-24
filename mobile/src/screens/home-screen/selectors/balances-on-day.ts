import type {
  BalanceSheetBasisQuery,
  BalanceSheetOnDayQuery,
  BalanceSheetQuery,
} from "@/generated-graphql/graphql";
import type { DateBalancePoint } from "../../../common/series-util";
import type { SheetSeries } from "./select-balance-sheet-series";

/**
 * Home's series end on the server's date, and the phone's can be a day either
 * side of it. This month's point counts entries through today (w21/1014), and
 * the server's today is the UTC date: on an evening in Los Angeles it already
 * held tomorrow's rent, and on a morning in Shanghai it left out that day's
 * entries, while Accounts, which sends the phone's date, read the right figure
 * (w23-routine/480). On those hours Home reads the one day `today` as well and
 * puts its balance where this month's point was. A window of one day ends on
 * that day whatever the server's date is, on servers older than this too, and
 * on the first and last day of a month alike.
 */

/** The server's date: the ledger service runs in UTC. */
export function serverDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

type Sheet = Record<SheetSeries, DateBalancePoint[]>;

/**
 * This month's point of each series replaced by the balance on `today`. A
 * series with no point this month has nothing dated in it, so its last balance
 * still holds and `carryBalanceToToday` carries it.
 */
function endOnDay<T extends Sheet>(sheet: T, onDay: Sheet, today: string): T {
  const month = today.slice(0, 7);
  const end = (series: SheetSeries) => {
    const point = onDay[series].find(({ date }) => date === today);
    return point === undefined
      ? sheet[series]
      : sheet[series].map((other) =>
          other.date.slice(0, 7) === month ? point : other,
        );
  };
  return {
    ...sheet,
    netWorthData: end("netWorthData"),
    assetsData: end("assetsData"),
    liabilitiesData: end("liabilitiesData"),
  };
}

/** The market series, ending on `today`. */
export function marketOnDay(
  data: BalanceSheetQuery,
  onDay: BalanceSheetOnDayQuery,
  today: string,
): BalanceSheetQuery {
  return {
    ...data,
    getLedgerBalanceSheet: endOnDay(
      data.getLedgerBalanceSheet,
      onDay.market,
      today,
    ),
  };
}

/** The same series at cost and in units, ending on `today`. */
export function basisOnDay(
  data: BalanceSheetBasisQuery,
  onDay: BalanceSheetOnDayQuery,
  today: string,
): BalanceSheetBasisQuery {
  return {
    ...data,
    cost: endOnDay(data.cost, onDay.cost, today),
    units: endOnDay(data.units, onDay.units, today),
    byCost: endOnDay(data.byCost, onDay.byCost, today),
  };
}
