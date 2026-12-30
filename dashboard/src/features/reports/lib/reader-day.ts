import type { ChartInterval } from "@/common/types/chart";
import {
  END_OF_YEAR,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import {
  parseConcreteTimeFilter,
  resolveRelativeTimeFilter,
} from "@/common/lib/fava-options/time-filter";
import { intervalStart } from "../export/reporting-period";

/*
 * A balance series reads through today in the interval that holds it, so an
 * entry dated later this month is not in this month's point (w21/1014). The
 * ledger service's today is the UTC date, and the reader's can be a day either
 * side of it: on an evening in Los Angeles the point already held tomorrow's
 * rent, and on a morning in Shanghai it left out that day's entries
 * (w23-routine/482). In those hours a chart also reads the one day the reader
 * is on and puts its balance where that point was. A window of one day ends on
 * that day whatever the server's date is.
 */

/** The server's date: the ledger service runs in UTC. */
export function serverDay(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The last day this browser's reader was on while the server was on another. */
let lastApart = "";

// One to three digits a field, as Fava's NUMBER refinement reads them, so a
// last day spelled `2026-12-5` names its day here too. The dashes may carry
// spaces, as the server's lexer allows (`2026-12 - 5`).
const NAMES_LAST_DAY = /\d{4}(?:\s*-\s*\d{1,3}){2}\s*$/;

/**
 * `today`, when the reader's charts need the balance of that day read for
 * them; undefined when the series already ends on it.
 */
export function dayApart({
  today,
  time,
  interval,
  fiscalYearEnd,
}: {
  today: string;
  time: string | undefined;
  interval: ChartInterval;
  fiscalYearEnd?: FiscalYearEnd;
}): string | undefined {
  const server = serverDay();
  // At 08:00 in Shanghai the dates meet, but the series in Apollo's cache was
  // read while the server was a day behind, so the day keeps its own read.
  if (today !== server && !import.meta.env.SSR) lastApart = today;
  if (today === server && today !== lastApart) return undefined;
  // A point of one day holds that day alone.
  if (interval === "daily") return undefined;
  if (!time?.trim()) return today;
  // A period such as `2026` is read through the server's today as well. One
  // that names its last day is read through that day.
  const dated = resolveRelativeTimeFilter(time, server, fiscalYearEnd);
  if (NAMES_LAST_DAY.test(dated)) return undefined;
  const range = parseConcreteTimeFilter(dated, fiscalYearEnd);
  return range && range.startDate <= today && today <= range.endDate
    ? today
    : undefined;
}

/**
 * `series` with `balance` as the point of the interval that holds `day`. The
 * point keeps its date, which names its interval. A series that stops before
 * that interval has nothing dated in it, so its last balance still holds.
 */
export function endSeriesOnDay<
  T extends { date: string; balance: Record<string, unknown> },
>(
  series: T[],
  balance: Record<string, unknown> | undefined,
  day: string,
  interval: ChartInterval,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): T[] {
  if (!balance) return series;
  const point = series.find(({ date }) => date >= day);
  const start = point && intervalStart(point.date, interval, fiscalYearEnd);
  if (!start || start > day) return series;
  return series.map((other) =>
    other === point ? { ...point, balance } : other,
  );
}
