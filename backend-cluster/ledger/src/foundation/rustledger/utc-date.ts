/** UTC date construction that preserves JavaScript's special years 0001–0099. */
export function utcDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
}

/** `date` moved by `days`, as an ISO `YYYY-MM-DD` string (UTC, no TZ drift). */
export function shiftIsoDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map((p) => Number.parseInt(p, 10));
  const dt = utcDate(y, m - 1, d + days);
  const pad = (n: number, w: number): string => String(n).padStart(w, "0");
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1, 2)}-${pad(dt.getUTCDate(), 2)}`;
}
