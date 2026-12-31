import type { ApolloClient } from "@apollo/client";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import type { GetLedgerQuery } from "@/graphql/definitions";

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

/** A public ledger, read as by a stranger: the answer names no permissions. */
function isStrangersLedger(data: unknown) {
  return (data as GetLedgerQuery | undefined)?.getLedger?.permissions === null;
}

/**
 * Reads again what the page on screen was refused, or was answered as a
 * stranger is, because the session had ended, and nothing else. A read that
 * fails now is reported by its own view.
 */
export function repeatRefusedReads(client: ApolloClient) {
  for (const query of client.getObservableQueries()) {
    const { data, error } = query.getCurrentResult();
    if (
      (isUnauthenticatedError(error) || isStrangersLedger(data)) &&
      !ASKED_FOR.has(query.queryName ?? "")
    ) {
      void query.refetch().catch(() => undefined);
    }
  }
  for (const read of unwatched) read();
}
