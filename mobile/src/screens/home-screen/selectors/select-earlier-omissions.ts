import {
  notInTotalNotes,
  notInTotalOf,
  type Translate,
} from "../../../common/balance-display";
import { partSeparator } from "../../../common/number-locale";
import {
  filterBalanceSeriesByRange,
  filterSeriesByRange,
  selectedPeriodLabel,
  type DateBalancePoint,
  type SeriesPoint,
  type TimeRange,
} from "../../../common/series-util";

/** What a curve's earlier figures leave out that its latest one does not. */
export type EarlierOmissions = {
  /** The latest such month, named: "MAR 2026 · Not in total: 9,000.00 EUR". */
  rest: string;
  /** Each plotted point's own note, for the month under the finger. */
  points: (string | undefined)[];
};

/**
 * The status line says what the latest total leaves out. Euros exchanged for
 * dollars in April are in April's total and were outside March's, so the curve
 * and the change under the figure read the whole exchange as a gain, with
 * nothing on the card about euros any more (w31-routine/788). This names them
 * at the months that held them.
 *
 * Undefined while every drawn month, and the opening balance the change is
 * measured from, leaves out no commodity the latest total does not: the status
 * line then already says it. `points` are the ledger's own, and a dormant
 * month reads the point before it, as the curve does.
 */
export function selectEarlierOmissions({
  points,
  series,
  range,
  currency,
  t,
  locale,
}: {
  points: readonly DateBalancePoint[] | null | undefined;
  /** The whole curve, as the chart is given it before the range. */
  series: SeriesPoint[];
  range: TimeRange;
  currency: string;
  t: Translate;
  locale: string;
}): EarlierOmissions | undefined {
  const plotted = filterBalanceSeriesByRange(series, range);
  const latest = plotted[plotted.length - 1];
  if (!points || !latest) return undefined;
  const leftOutIn = (month: string) => {
    let balance: DateBalancePoint["balance"] | undefined;
    for (const point of points) {
      if (point.date.slice(0, 7) > month) break;
      balance = point.balance;
    }
    return notInTotalOf(balance, currency);
  };
  const monthOf = (point: SeriesPoint) => point.date.slice(0, 7);

  const stillOut = new Set(
    leftOutIn(monthOf(latest)).map((holding) => holding.currency),
  );
  // From the opening balance on, which the change row measures from
  // (`balanceSeriesBaseline`): the month before the window.
  const opening = series.length - filterSeriesByRange(series, range).length - 1;
  const before = series
    .slice(Math.max(0, opening))
    .map(monthOf)
    .filter((month) =>
      leftOutIn(month).some((holding) => !stillOut.has(holding.currency)),
    )
    .pop();
  if (before === undefined) return undefined;

  const noteFor = (month: string): string | undefined =>
    notInTotalNotes(leftOutIn(month), t)[0];
  const label = selectedPeriodLabel(t(before.slice(5, 7)), before, locale);
  return {
    rest: `${label}${partSeparator(locale)}${noteFor(before)}`,
    points: plotted.map((point) => noteFor(monthOf(point))),
  };
}
