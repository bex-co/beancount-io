import {
  addDays,
  addMonths,
  addQuarters,
  addWeeks,
  addYears,
  isValid,
} from "date-fns";
import {
  calendarToIsoDate,
  isoDateToCalendar,
} from "@/common/components/ui/date-picker-utils";
import { formatDateAxis } from "@/common/lib/chart/chart";
import { parseConcreteTimeFilter } from "@/features/reports/export/reporting-period";
import {
  END_OF_YEAR,
  fiscalYearStart,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import type { ChartInterval } from "@/common/types/chart";

/**
 * A relative word with its optional offset. The offset takes one to three
 * digits, as the ledger service's grammar does: `month-2` is two months ago,
 * while `month-2027` is this month through 2027.
 */
const WORD = String.raw`(fiscal_quarter|fiscal_year|quarter|month|week|year|day)(?:\s*([+-])\s*(\d{1,3})(?!\d))?`;
/** The word in parentheses (`(month-1)`) or bare (`month-1`). */
const RELATIVE_WORD = new RegExp(String.raw`\(\s*${WORD}\s*\)|${WORD}`, "gi");

/** How far each word steps, and the period label its day is named by. */
const WORDS: Record<
  string,
  { step: (date: Date, amount: number) => Date; interval: ChartInterval }
> = {
  day: { step: addDays, interval: "daily" },
  week: { step: addWeeks, interval: "weekly" },
  month: { step: addMonths, interval: "monthly" },
  quarter: { step: addQuarters, interval: "quarterly" },
  year: { step: addYears, interval: "yearly" },
  fiscal_year: { step: addYears, interval: "fiscal_year" },
  fiscal_quarter: { step: addQuarters, interval: "fiscal_quarter" },
};

/**
 * Replace a Time filter's relative words (`day`, `week`, `month`, `quarter`,
 * `year`, `fiscal_year`, `fiscal_quarter`, each with an optional `+N` or `-N`,
 * in parentheses or not) with the period each names on `today`, as the ledger
 * service reads them: `day-30 - day` becomes `2026-11-01 - 2026-12-01`, and
 * `(month)-10` becomes `2026-12-10`. The result is for
 * `parseConcreteTimeFilter`; a word that names nothing is left in place, so
 * that parse refuses it as before.
 */
export function resolveRelativeTimeFilter(
  timeFilter: string,
  today: string,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string {
  const day = isoDateToCalendar(today);
  if (!isValid(day)) return timeFilter;
  // Fiscal quarters exist only for a year that starts on the first of a
  // month, as on the server.
  const hasFiscalQuarters = fiscalYearStart(fiscalYearEnd).day === 1;
  return timeFilter.replace(
    RELATIVE_WORD,
    (text, ...groups: Array<string | undefined>) => {
      const [word, sign, digits] = groups[0]
        ? groups.slice(0, 3)
        : groups.slice(3, 6);
      const name = word!.toLowerCase();
      if (name === "fiscal_quarter" && !hasFiscalQuarters) return text;
      const offset = digits ? Number(digits) * (sign === "-" ? -1 : 1) : 0;
      const { step, interval } = WORDS[name]!;
      return formatDateAxis(
        calendarToIsoDate(step(day, offset)),
        interval,
        fiscalYearEnd,
      );
    },
  );
}

/**
 * The dates a Time filter covers, read as the server reads it: `FY…` by the
 * ledger's `fiscal-year-end` (w5/1280), and relative words on the server's
 * day, the UTC date (w5/1322). Null when it names no concrete range.
 */
export function readTimeFilter(
  timeFilter: string,
  fiscalYearEnd: FiscalYearEnd | undefined,
  now = new Date(),
): { startDate: string; endDate: string } | null {
  return parseConcreteTimeFilter(
    resolveRelativeTimeFilter(
      timeFilter,
      now.toISOString().slice(0, 10),
      fiscalYearEnd,
    ),
    fiscalYearEnd,
  );
}
