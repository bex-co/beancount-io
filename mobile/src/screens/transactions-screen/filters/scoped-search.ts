import { toWordsSearchFilter } from "../utils/plain-search-filter";

/**
 * The Transactions search text, kept with the ledger it was typed in. The tab
 * stays mounted across a ledger switch, so a search typed on one ledger went
 * on narrowing the next one's journal, often to "No transactions match"
 * (w21/114), the way w3-routine/115 found the filters doing.
 */
export type ScopedSearch = {
  ledgerId: string;
  text: string;
  /** `transactionSearchResetVar` when it was typed (w21/786). */
  reset?: number;
  /**
   * The text is one exact mark, a tag or link chip's, sent as it is rather
   * than as typed search (w23-routine/385).
   */
  exact?: true;
};

/** The search the box shows on `ledgerId`, as `searchForLedger` picks it. */
function shownSearch(
  typed: ScopedSearch | null,
  ledgerId: string,
  reset: number,
  opened: ScopedSearch | null,
): ScopedSearch | null {
  const current = (search: ScopedSearch | null): search is ScopedSearch =>
    search !== null &&
    search.ledgerId === ledgerId &&
    (search.reset ?? 0) === reset;
  if (current(typed)) return typed;
  return current(opened) ? opened : null;
}

/**
 * The search for `ledgerId`: its own text, or none after a switch, or after
 * a journal link replaced the filters (`reset`, w21/786).
 *
 * `typed` is what was typed in the box, `null` until something is. `opened`
 * is a search set from outside the tab, such as a tag or link chip's
 * (w23-routine/347): it shows on its own ledger from the reset it came with
 * until something is typed after it.
 */
export function searchForLedger(
  typed: ScopedSearch | null,
  ledgerId: string,
  reset = 0,
  opened: ScopedSearch | null = null,
): string {
  return shownSearch(typed, ledgerId, reset, opened)?.text ?? "";
}

/**
 * The filter for the search `searchForLedger` shows. A chip's search names
 * one mark, so it is sent bare, which the ledger compares exactly, case and
 * all, as the dashboard's mark link does: as typed search, its prefix, case
 * and text alternatives (w21/400, w21/640) listed `#trip-2026` and `#Trip`
 * entries under `#trip` (w23-routine/385). Anything typed after it is typed
 * search again.
 */
export function searchFilterForLedger(
  typed: ScopedSearch | null,
  ledgerId: string,
  reset = 0,
  opened: ScopedSearch | null = null,
): string | undefined {
  const shown = shownSearch(typed, ledgerId, reset, opened);
  const text = shown?.text.trim() ?? "";
  if (shown?.exact) return text || undefined;
  return toWordsSearchFilter(text);
}
