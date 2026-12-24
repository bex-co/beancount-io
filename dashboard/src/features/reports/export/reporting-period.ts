import {
  addDays,
  isCoverableDate,
  parseConcreteTimeFilter,
  toISODate,
  utcDate,
} from "@/common/lib/fava-options/time-filter";
import type { StatementKind } from "./model";
import type { ChartInterval } from "@/common/types/chart";
import {
  END_OF_YEAR,
  fiscalPeriodStart,
  isFiscalInterval,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";

export interface StatementReportingPeriod {
  startDate: string | null;
  endDate: string | null;
  asOfDate: string | null;
  isExplicit: boolean;
  selection: string;
}

function validReportDates(reportDates: readonly string[]): string[] {
  return [
    ...new Set(
      reportDates.filter((value) => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        return Boolean(
          match &&
          utcDate(Number(match[1]), Number(match[2]), Number(match[3])),
        );
      }),
    ),
  ].sort();
}

/** The first day of the interval that holds `reportDate`. */
export function intervalStart(
  reportDate: string,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): string | null {
  const [year, month, day] = reportDate.split("-").map(Number);
  const value = utcDate(year, month, day);
  if (!value || !interval) return null;

  if (isFiscalInterval(interval)) {
    const start = fiscalPeriodStart(
      { year, month, day },
      interval,
      fiscalYearEnd,
    );
    const first = utcDate(start.year, start.month, start.day);
    return first ? toISODate(first) : null;
  }
  if (interval === "yearly") return toISODate(utcDate(year, 1, 1)!);
  if (interval === "quarterly") {
    return toISODate(utcDate(year, Math.floor((month - 1) / 3) * 3 + 1, 1)!);
  }
  if (interval === "monthly") return toISODate(utcDate(year, month, 1)!);
  if (interval === "weekly") {
    const mondayOffset = (value.getUTCDay() + 6) % 7;
    return toISODate(addDays(value, -mondayOffset));
  }
  return reportDate;
}

/** A shortened bucket stops before the next interval starts. */
export function isPartialPeriodEnd(
  date: string,
  interval: ChartInterval,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): boolean {
  if (interval === "daily") return false;
  const [year, month, day] = date.split("-").map(Number);
  const end = utcDate(year, month, day);
  if (!end) return false;
  const next = addDays(end, 1);
  if (!isCoverableDate(next)) return false;
  const nextDay = toISODate(next);
  return intervalStart(nextDay, interval, fiscalYearEnd) !== nextDay;
}

/**
 * The date a statement without an explicit time selection runs through.
 *
 * Report dates are chart buckets: unfiltered, the last one ends with the
 * period holding the newest entry, so it can fall after the day the statement
 * is generated and it moves whenever the chart interval changes. An unfiltered
 * statement already includes every entry, so date it on its generation day —
 * unless its last bucket starts after that day, which proves the ledger holds
 * future-dated entries the date must still cover.
 */
function implicitThroughDate(
  latestDate: string | null,
  generatedOn: string | null,
  interval: ChartInterval | undefined,
  fiscalYearEnd: FiscalYearEnd,
): string | null {
  if (latestDate === null || generatedOn === null) return latestDate;
  const latestBucketStart =
    intervalStart(latestDate, interval, fiscalYearEnd) ?? latestDate;
  return latestBucketStart > generatedOn ? latestDate : generatedOn;
}

export function resolveReportingPeriod({
  kind,
  timeFilter,
  reportDates,
  generatedOn,
  fiscalYearEnd,
  interval,
}: {
  kind: StatementKind;
  timeFilter: string;
  reportDates: readonly string[];
  /** Local calendar day (`YYYY-MM-DD`) the statement is generated on. */
  generatedOn: string | null;
  fiscalYearEnd?: FiscalYearEnd;
  interval?: ChartInterval;
}): StatementReportingPeriod {
  const selection = timeFilter.trim();
  const fye = fiscalYearEnd ?? END_OF_YEAR;
  const explicit = parseConcreteTimeFilter(selection, fye);
  const validDates = validReportDates(reportDates);
  const throughDate = implicitThroughDate(
    validDates.at(-1) ?? null,
    generatedOn,
    interval,
    fye,
  );

  /**
   * A selection the concrete parser cannot resolve — a relative token such as
   * `year-1`, or a partial-period expression — is not the same as no selection
   * at all. The backend resolved it and filtered the numbers accordingly, so
   * falling through to the generation day would date a 2025 statement as
   * covering activity through today. Leave the bounds unknown and keep the raw
   * selection; the unavailable-date and internal-draft notices already say so
   * truthfully. The genuinely unfiltered path below is unchanged.
   */
  if (selection !== "" && explicit === null) {
    return {
      startDate: null,
      endDate: null,
      asOfDate: null,
      isExplicit: false,
      selection,
    };
  }

  if (kind === "balance_sheet") {
    return {
      startDate: null,
      endDate: null,
      asOfDate: explicit?.endDate ?? throughDate,
      isExplicit: explicit !== null,
      selection,
    };
  }

  /**
   * Report dates are chart buckets, and the API sends only each bucket's end,
   * so the first one says which period the first entry falls in, not the day
   * it is dated: the start it gave moved with the chart interval, up to a year
   * early (w5/1290). With no selection the statement starts with the ledger's
   * first entry, which the page's data cannot date, so leave it unknown.
   */
  return {
    startDate: explicit?.startDate ?? null,
    endDate: explicit?.endDate ?? throughDate,
    asOfDate: null,
    isExplicit: explicit !== null,
    selection,
  };
}
