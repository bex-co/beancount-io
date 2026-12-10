import {
  getCookie,
  setCookie,
} from "@/common/hooks/use-cookie-storage-state/cookie";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";

const TIME_ZONE_COOKIE = "tz";
const YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

export function readReaderTimeZone(): string | undefined {
  try {
    return getCookie(TIME_ZONE_COOKIE);
  } catch {
    return undefined;
  }
}

/** Save the browser's timezone for the next server render. */
export function rememberReaderTimeZone(): void {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone && readReaderTimeZone() !== timeZone) {
      setCookie(TIME_ZONE_COOKIE, timeZone, {
        path: "/",
        "max-age": String(YEAR_IN_SECONDS),
        sameSite: "lax",
      });
    }
  } catch {
    // Cookie access is optional for rendering the reader's day.
  }
}

/** An instant's calendar date in a timezone accepted by Intl. */
export function isoDateInTimeZone(
  instant: Date,
  timeZone: string,
): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      calendar: "iso8601",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(instant);
    const year = parts.find(({ type }) => type === "year")?.value;
    const month = parts.find(({ type }) => type === "month")?.value;
    const day = parts.find(({ type }) => type === "day")?.value;
    return year && month && day
      ? `${year.padStart(4, "0")}-${month}-${day}`
      : undefined;
  } catch {
    return undefined;
  }
}

/** The calendar day a route can use on the server and serialize for hydration. */
export function readerToday(): string {
  const timeZone = import.meta.env.SSR ? readReaderTimeZone() : undefined;
  return (
    (timeZone ? isoDateInTimeZone(new Date(), timeZone) : undefined) ??
    todayIsoDate()
  );
}
