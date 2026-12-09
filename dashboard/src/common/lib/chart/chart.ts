/**
 * A compact axis tick in the reader's language: `20.000` and `1,5 Mio.` in
 * German, `2万` in Japanese, `۲۰ هزار` in Persian, `20K` in English.
 *
 * By default adjacent ticks stay distinct even on a tight, high-value scale
 * such as Overview's (w5/1177): a double may need 17 significant digits to
 * tell adjacent values apart.
 */
export function compactTickFormatter(
  language: string,
  maximumSignificantDigits = 17,
): (value: number) => string {
  return new Intl.NumberFormat(language, {
    notation: "compact",
    maximumSignificantDigits,
  }).format;
}

/** The digits, decimal separator and minus sign a language writes. */
type Numerals = { digits: string[]; decimal: string; minus: string };

const numeralsByLanguage = new Map<string, Numerals>();

function numeralsOf(language: string): Numerals {
  let numerals = numeralsByLanguage.get(language);
  if (!numerals) {
    const format = new Intl.NumberFormat(language, { useGrouping: false });
    const parts = format.formatToParts(-0.5);
    const integer = parts.findIndex((part) => part.type === "integer");
    numerals = {
      digits: Array.from({ length: 10 }, (_, digit) => format.format(digit)),
      decimal: parts.find((part) => part.type === "decimal")?.value ?? ".",
      // Persian's minus carries a left-to-right mark, as `Intl` writes it.
      minus: parts
        .slice(0, integer)
        .map((part) => part.value)
        .join(""),
    };
    numeralsByLanguage.set(language, numerals);
  }
  return numerals;
}

/**
 * A number as JavaScript writes it (`-0.003`, `300.00`, `2.5e-9`) in a
 * language's digits, decimal separator and minus sign: `0,003` in German,
 * `۲٫۵e−۹` in Persian, unchanged in English. For a tick whose digits the
 * chart has already chosen, where `Intl` would round it again.
 */
export function localizeNumberText(text: string, language: string): string {
  const { digits, decimal, minus } = numeralsOf(language);
  return text.replace(/[0-9.-]/g, (char) =>
    char === "." ? decimal : char === "-" ? minus : digits[Number(char)],
  );
}

/** Keep a tiny value axis above ECharts' 20 decimal places of tick precision. */
export function smallValueAxisScale(largestMagnitude: number): number {
  return largestMagnitude > 0 && largestMagnitude < 1e-18
    ? 10 ** Math.min(308, -Math.floor(Math.log10(largestMagnitude)))
    : 1;
}

import {
  parseISO,
  format,
  getISOWeek,
  getISOWeekYear,
  isValid,
} from "date-fns";
import type { ChartInterval } from "@/common/types/chart";
import { isoDateToCalendar } from "@/common/components/ui/date-picker-utils";
import {
  END_OF_YEAR,
  formatFiscalPeriod,
  isFiscalInterval,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";

/**
 * Format a date string for chart axis display based on interval
 * @param date - Date string to format
 * @param interval - The chart interval (yearly, fiscal_year, quarterly,
 *   fiscal_quarter, monthly, weekly, or daily)
 * @param fiscalYearEnd - The ledger's `fiscal-year-end`, which numbers the
 *   fiscal periods as Fava does
 * @returns Formatted date string appropriate for the interval
 * @example
 * formatDateAxis("2024-03-15", "monthly") // => "2024-03"
 * formatDateAxis("2024-03-15", "yearly") // => "2024"
 * formatDateAxis("2024-03-31", "fiscal_year", { month: 3, day: 31 }) // => "FY2024"
 */
export const formatDateAxis = (
  date: string,
  interval: ChartInterval,
  fiscalYearEnd: FiscalYearEnd = END_OF_YEAR,
): string => {
  // Strip time portion so ISO timestamps are treated as the plain calendar date
  const datePart = date.includes("T") ? date.split("T")[0] : date;
  // A civil day, held in UTC: the local midnight of a day the browser's zone
  // skipped rolls into the next, which labeled Kiritimati's 1994-12-31 point
  // January 1995 (w4/1028). Other date shapes parse as before.
  const civil = isoDateToCalendar(datePart);
  const dateObj = isValid(civil) ? civil : parseISO(datePart);

  if (isFiscalInterval(interval) && isValid(dateObj)) {
    return formatFiscalPeriod(
      {
        year: dateObj.getFullYear(),
        month: dateObj.getMonth() + 1,
        day: dateObj.getDate(),
      },
      interval,
      fiscalYearEnd,
    );
  }
  if (interval === "yearly") {
    return format(dateObj, "yyyy");
  }
  if (interval === "quarterly") {
    return format(dateObj, "yyyy-QQQ");
  }
  if (interval === "monthly") {
    return format(dateObj, "yyyy-MM");
  }
  if (interval === "weekly") {
    const week = getISOWeek(dateObj);
    const isoYear = getISOWeekYear(dateObj);
    return `${isoYear}-W${week.toString().padStart(2, "0")}`;
  }

  // Daily - YYYY-MM-DD
  return format(dateObj, "yyyy-MM-dd");
};
