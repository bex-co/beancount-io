import { closedOnBy, type CloseDates } from "./account-close-dates";
import { formatLedgerDateShort } from "./date-format";

/**
 * "Closed · Sep 1, 2026" for an account closed on or before `today`, else null.
 * A closed account that still held money read as a live account on its
 * Accounts row and its own page, while New Transaction no longer offered it
 * (w23-routine/345); the dashboard marks the same state "Closed" with its date.
 * Null too while the close dates are unread or failed, so neither screen waits
 * for them.
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */
export function closedAccountMark(
  account: string,
  today: string,
  closeDates: CloseDates,
  t: (key: string, params: { date: string }) => string,
  locale: string,
): string | null {
  const closedOn = closedOnBy(account, today, closeDates);
  return closedOn === undefined
    ? null
    : t("accountClosedOn", { date: formatLedgerDateShort(closedOn, locale) });
}
