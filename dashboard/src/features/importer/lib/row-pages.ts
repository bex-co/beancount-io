/**
 * Rows Preview and Configure mount at once. One editable row per transaction
 * crashed the tab on a 20,000-row statement (w5/1532); a page keeps the DOM
 * the same size whatever the file holds, while the counts and the import
 * still cover every row.
 */
export const ROWS_PER_PAGE = 100;

/** The zero-based page that exists for `total` rows, nearest to `page`. */
export function clampPage(page: number, total: number): number {
  const last = Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1);
  return Math.min(Math.max(0, page), last);
}
