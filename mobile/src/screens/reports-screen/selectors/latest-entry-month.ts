/**
 * BQL: the date of the ledger's latest posting dated on or before `today`.
 * Postings, not `#entries`, so a price does not count (w21/889) and a transfer
 * does.
 */
export function latestEntryThroughBql(today: string): string {
  return `SELECT date WHERE date <= ${today} ORDER BY date DESC LIMIT 1`;
}

/**
 * The "YYYY-MM" of that statement's one row, or null when it has not landed,
 * found nothing, or returned something other than a date.
 */
export function latestEntryMonth(
  table: { rows?: readonly unknown[] | null } | null | undefined,
): string | null {
  const row = table?.rows?.[0];
  const cell = Array.isArray(row) ? row[0] : undefined;
  return typeof cell === "string" && /^\d{4}-\d{2}-\d{2}/.test(cell)
    ? cell.slice(0, 7)
    : null;
}
