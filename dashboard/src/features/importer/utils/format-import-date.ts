/**
 * Display formatting for the importer's canonical `YYYY-MM-DD` ledger dates.
 */

import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import { parseDate } from "./csv-validator";

/**
 * Render a canonical `YYYY-MM-DD` import date in the user's locale format
 * with the same Gregorian day in every time zone. Keep the original input
 * when it fails validation, including days outside their month.
 */
export function formatImportDateForDisplay(
  isoDate: string,
  locales?: Intl.LocalesArgument,
): string {
  if (!parseDate(isoDate).valid) {
    return isoDate;
  }

  return formatLedgerDate(isoDate, locales, {}) ?? isoDate;
}
