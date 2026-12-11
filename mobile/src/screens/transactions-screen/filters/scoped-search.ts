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
};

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
  const current = (search: ScopedSearch | null): search is ScopedSearch =>
    search !== null &&
    search.ledgerId === ledgerId &&
    (search.reset ?? 0) === reset;
  if (current(typed)) return typed.text;
  return current(opened) ? opened.text : "";
}
