import { useMatch } from "@tanstack/react-router";
import { NEW_TRANSACTION_ACTION_SEARCH } from "@/common/lib/ledger-action-search";

export function useNewEntrySearch(ledgerOwner: string, ledgerName: string) {
  const journalSearch = useMatch({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
    shouldThrow: false,
    select: ({ params, search }) =>
      params.ledgerOwner === ledgerOwner && params.ledgerName === ledgerName
        ? search
        : undefined,
  });

  // Account journals also have an offset, scoped to their own entries.
  return { ...journalSearch, ...NEW_TRANSACTION_ACTION_SEARCH };
}
