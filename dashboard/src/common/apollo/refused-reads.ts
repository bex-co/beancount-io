import type { ApolloClient } from "@apollo/client";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";

/**
 * Queries that only run when the user presses a button, and whose answer goes
 * to that press. Repeated unasked, it would go nowhere, and an AI answer counts
 * against the month's allowance.
 */
const ASKED_FOR = new Set([
  "GetLedgerPlaintextJournal",
  "SuggestPlaidAccountMapping",
  "SuggestPlaidTransactionCategories",
  "SuggestTransactionCategories",
]);

const unwatched = new Set<() => void>();

/**
 * Calls `read` with {@link repeatRefusedReads}, for a read that Apollo does
 * not watch. Returns what ends that.
 */
export function onRefusedReadsRepeat(read: () => void) {
  unwatched.add(read);
  return () => void unwatched.delete(read);
}

/**
 * Reads again what the page on screen was refused because the session had
 * ended, and nothing else. A read that fails now is reported by its own view.
 */
export function repeatRefusedReads(client: ApolloClient) {
  for (const query of client.getObservableQueries()) {
    if (
      isUnauthenticatedError(query.getCurrentResult().error) &&
      !ASKED_FOR.has(query.queryName ?? "")
    ) {
      void query.refetch().catch(() => undefined);
    }
  }
  for (const read of unwatched) read();
}
