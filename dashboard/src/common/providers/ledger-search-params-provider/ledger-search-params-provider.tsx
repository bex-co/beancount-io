import { useCallback, useMemo } from "react";
import { useMatch, useNavigate, useSearch } from "@tanstack/react-router";
import {
  LedgerSearchParamsContext,
  type LedgerSearchParams,
} from "./context.ts";
import {
  applyLedgerFilterSearch,
  parseLedgerFilterSearch,
} from "@/common/lib/ledger-search-params/parse";

declare module "@tanstack/react-router" {
  interface HistoryState {
    statementBranchKey?: string;
  }
}

/**
 * Shared ledger filters (account / filter / time) are owned by the router.
 * This provider mirrors validated search into the existing consumer API and
 * writes edits back with replace navigation so Back/Forward stay correct.
 */
export const LedgerSearchParamsProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const rawSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  // Pages that keep a page offset in the URL. Their reset on a filter change
  // has to happen in this navigation, because the pending layout can unmount
  // the page and a reset owned by it would never run.
  const isJournal =
    useMatch({
      from: "/ledger/$ledgerOwner/$ledgerName/journal",
      shouldThrow: false,
      select: () => true,
    }) === true;
  const isAccountJournal =
    useMatch({
      from: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
      shouldThrow: false,
      select: () => true,
    }) === true;
  const isPaginatedList = isJournal || isAccountJournal;

  const searchParams = useMemo(
    () => parseLedgerFilterSearch(rawSearch),
    [rawSearch],
  );

  const setSearchParams = useCallback(
    (patch: Partial<LedgerSearchParams>) => {
      void navigate({
        // Stay on the current matched route; only the shared filters change.
        to: ".",
        search: (prev) => {
          // `prev` is the router's latest intended search, including a still
          // pending navigation. Applying only the edited fields to it keeps a
          // Clear all that has not settled yet cleared (w4/249).
          const before = parseLedgerFilterSearch(prev);
          const updated = applyLedgerFilterSearch(
            prev as Record<string, unknown>,
            { ...before, ...patch },
          );
          const after = parseLedgerFilterSearch(updated);
          if (
            isPaginatedList &&
            (before.account !== after.account ||
              before.filter !== after.filter ||
              before.time !== after.time)
          ) {
            updated.offset = undefined;
          }
          return updated as typeof prev;
        },
        // The pending layout can unmount a statement before it can copy its
        // branch choices to the replacement entry's new router key.
        state: ({ statementBranchKey, __TSR_key }) => ({
          statementBranchKey: statementBranchKey ?? __TSR_key,
        }),
        replace: true,
      });
    },
    [isPaginatedList, navigate],
  );

  const value = useMemo(
    () => ({ searchParams, setSearchParams }),
    [searchParams, setSearchParams],
  );

  return (
    <LedgerSearchParamsContext.Provider value={value}>
      {children}
    </LedgerSearchParamsContext.Provider>
  );
};
