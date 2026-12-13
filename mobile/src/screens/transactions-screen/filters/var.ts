import { makeVar, type ReactiveVar } from "@apollo/client";
import {
  renamedLedgerScope,
  rescopeLedger,
  type LedgerIdMap,
} from "@/common/ledger-owner-rename";
import {
  NO_FILTERS,
  NO_SCOPED_FILTERS,
  ScopedTransactionFilters,
  TransactionFilters,
} from "./types";
import type { ScopedSearch } from "./scoped-search";

/**
 * The transactions tab's active filters, together with the ledger they were
 * applied to.
 *
 * The filter modal (`@/screens/transaction-filters-screen`) edits a draft and
 * writes it here on Apply; the tab subscribes with `useReactiveVar` and folds
 * the result into its query variables. Living outside the tab means the
 * selection survives the tab unmounting, and both screens can reach it without
 * threading route params.
 *
 * The ledger id travels with the filters because an account filter is only
 * meaningful inside the ledger it was picked in: the seven places that write
 * `ledgerVar` do not (and should not have to) clear this var, and the tab can be
 * unmounted while the ledger changes. Readers therefore resolve filters through
 * `selectFiltersForLedger`, which yields `NO_FILTERS` on a mismatch — so no
 * query can ever pair one ledger's id with another ledger's account.
 */
export const transactionFiltersVar =
  makeVar<ScopedTransactionFilters>(NO_SCOPED_FILTERS);

/**
 * A search set from outside the tab, with its ledger and the reset it came
 * with, such as a tag or link chip's (w23-routine/347). The search box is the
 * tab's own state, so nothing else could fill it; the tab shows this search
 * until something is typed after it (`searchForLedger`).
 */
export const transactionSearchVar = makeVar<ScopedSearch | null>(null);

/**
 * Back to no filters and no search, for sign-out: the vars live in memory,
 * keyed by ledger but not by account, so the next sign-in opened Transactions
 * narrowed by the last session's filters (w21/115).
 */
export function resetTransactionFilters(): void {
  transactionFiltersVar(NO_SCOPED_FILTERS);
  transactionSearchVar(null);
}

/**
 * How many times filters were set from outside the tab. The search text is
 * the tab's own state, so a journal link replaced the filters and kept the
 * search, and the linked account and month could read "No transactions
 * match" (w21/786); a search typed before the latest count is dropped.
 */
export const transactionSearchResetVar = makeVar(0);

/**
 * Replace the filters with ones chosen outside the filter modal, such as a
 * journal app link's (w21/344), owned by the ledger they were meant for. The
 * search box empties with them.
 */
export function setTransactionFiltersForLedger(
  ledgerId: string,
  filters: TransactionFilters,
): void {
  transactionFiltersVar({ ledgerId, filters });
  transactionSearchResetVar(transactionSearchResetVar() + 1);
}

/**
 * Open the search on `text` for `ledgerId`, with the filters cleared, so the
 * list is exactly what the search finds: a tag or link chip's `#tag` or
 * `^link` (w23-routine/347), matched as that one mark until something is
 * typed after it (`exact`, w23-routine/385). Whatever was typed before is
 * dropped, as a journal link drops it (w21/786). An example passes its own
 * vars, so a guest's search never reaches a signed-in tab.
 */
export function setTransactionSearchForLedger(
  ledgerId: string,
  text: string,
  vars: {
    transactionFilters: ReactiveVar<ScopedTransactionFilters>;
    transactionSearch: ReactiveVar<ScopedSearch | null>;
  } = {
    transactionFilters: transactionFiltersVar,
    transactionSearch: transactionSearchVar,
  },
): void {
  vars.transactionFilters({ ledgerId, filters: NO_FILTERS });
  const reset = transactionSearchResetVar() + 1;
  vars.transactionSearch({ ledgerId, text, reset, exact: true });
  transactionSearchResetVar(reset);
}

/**
 * Keep the filters on their ledger when the account's username changes: left
 * on the old id, readers dropped them and the full journal showed with no
 * message (w21/644).
 */
export function renameTransactionFiltersOwner(
  oldOwner: string,
  newOwner: string,
): void {
  transactionFiltersVar(
    renamedLedgerScope(transactionFiltersVar(), oldOwner, newOwner),
  );
}

/** Keep the filters on a ledger renamed on the web (w21/801). */
export function moveTransactionFilters(map: LedgerIdMap): void {
  transactionFiltersVar(rescopeLedger(transactionFiltersVar(), map));
}
