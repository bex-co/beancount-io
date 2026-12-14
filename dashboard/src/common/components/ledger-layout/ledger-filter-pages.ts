import {
  LEDGER_FILTER_FIELDS as ALL_FIELDS,
  type LedgerFilterField,
} from "@/common/providers/ledger-search-params-provider/context";

const NO_FIELDS: readonly LedgerFilterField[] = [];

/**
 * Ledger pages whose content the shared time/account/filter scope changes,
 * with the filters that change it.
 */
const FILTERED_PAGES: ReadonlyMap<string, readonly LedgerFilterField[]> =
  new Map([
    ["journal", ALL_FIELDS],
    ["income-statement", ALL_FIELDS],
    ["balance-sheet", ALL_FIELDS],
    ["trial-balance", ALL_FIELDS],
    ["events", ALL_FIELDS],
    ["documents", ALL_FIELDS],
    ["statistics", ALL_FIELDS],
    ["cash-flow", ALL_FIELDS],
    // A price history narrows by date only: as in Fava, the account and
    // advanced filters leave prices alone, so they are not offered there.
    ["commodities", ["time"]],
  ]);

/**
 * The report filters the page under `/ledger/$owner/$name` takes, none when
 * it takes none. Matched on whole ledger-relative segments, so an owner,
 * ledger, folder or file name such as `journal.txt` never qualifies a Files
 * page (w4/1102).
 */
export function ledgerFilterFields(
  pathname: string,
): readonly LedgerFilterField[] {
  // Case-insensitive, as the router's own matching is: "/LEDGER/alice/books/
  // JOURNAL" is on the journal page too (#345).
  const match = /^\/ledger\/[^/]+\/[^/]+(\/.*)?$/i.exec(pathname);
  if (!match) return NO_FIELDS;
  const [page, ...rest] = (match[1] ?? "").split("/").filter(Boolean);
  const foldedPage = page?.toLowerCase();
  if (foldedPage === undefined) return ALL_FIELDS;
  if (foldedPage === "account")
    return rest.length === 1 ? ALL_FIELDS : NO_FIELDS;
  return (rest.length === 0 && FILTERED_PAGES.get(foldedPage)) || NO_FIELDS;
}
