/**
 * A receipt date as `YYYY-MM-DD`, or null when it is not one we can read. The
 * parse schema's date is a plain string with the format only in its
 * description (a regex would break the strict response formats), so the model
 * can answer `2026/10/21`, `2026-10-21T14:32:00` or `2026-1-5`; those are
 * normalised, and a day-first or month-first form is dropped as ambiguous
 * (w21/285).
 */
export function normalizeReceiptDate(
  raw: string | null | undefined,
): string | null {
  const match = /^\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(
    raw ?? "",
  );
  if (!match) return null;
  const [year, month, day] = [match[1]!, match[2]!, match[3]!].map(Number) as [
    number,
    number,
    number,
  ];
  // `Date.UTC` maps years 0-99 to 1900-1999, refusing every valid
  // 0001-0099 day; `setUTCFullYear` keeps the year. Year 0000 is not a
  // Beancount date and stays refused.
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  if (
    year < 1 ||
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
}
