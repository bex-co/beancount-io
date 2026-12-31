import {
  ListLedgersDocument,
  GetLedgerAccountsDocument,
} from "@/graphql/definitions.ts";
import { Authenticated } from "../authenticated.tsx";
import { useQuery } from "@apollo/client/react";
import { useMatches } from "@tanstack/react-router";
import { openAccountsVariables } from "@/common/components/ledger-comboboxes/open-accounts";
import { FIRST_LEDGER_PAGE } from "@/common/hooks/use-all-ledgers";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { memo } from "react";

interface LedgerLayoutBackgroundQueriesProps {
  /**
   * The ledger ID to prefetch accounts for
   */
  ledgerId: string;
}

/**
 * ListLedgersPrefetch Component
 *
 * Prefetches ListLedgers data used by LedgerSwitcher component
 * to improve UX by having data ready when popover is opened.
 *
 * Prefetching happens in the background and errors are silently handled
 * to prevent breaking the UI if prefetching fails.
 */
export function ListLedgersPrefetch() {
  useQuery(ListLedgersDocument, { variables: FIRST_LEDGER_PAGE });
  // This component doesn't render anything
  return null;
}

interface GetLedgerAccountsPrefetchProps {
  /**
   * The ledger ID to prefetch accounts for
   */
  ledgerId: string;
}

/**
 * GetLedgerAccountsPrefetch Component
 *
 * Prefetches every account of the ledger, closed ones too, for the sidebar's
 * account search (`go-to-account.tsx`), which any reader of the ledger has.
 * The reports' account links and the editors' completion share the answer.
 * The account fields of a form do not: see `OpenAccountsPrefetch`.
 *
 * Prefetching happens in the background and errors are silently handled
 * to prevent breaking the UI if prefetching fails.
 *
 * @example
 * ```tsx
 * <GetLedgerAccountsPrefetch ledgerId={ledgerId} />
 * ```
 */
export function GetLedgerAccountsPrefetch({
  ledgerId,
}: GetLedgerAccountsPrefetchProps) {
  useQuery(GetLedgerAccountsDocument, {
    variables: { ledgerId },
  });
  // This component doesn't render anything
  return null;
}

/**
 * The pages where a writer gets an `AccountCombobox` without a `date`. New
 * Entry's fields have one, and read the accounts with their dates instead.
 */
const OPEN_ACCOUNT_FIELD_PAGES = [
  "/ledger/$ledgerOwner/$ledgerName/budget",
  "/ledger/$ledgerOwner/$ledgerName/import",
  "/ledger/$ledgerOwner/$ledgerName/link",
  "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
  "/ledger/$ledgerOwner/$ledgerName/receipt",
] as const;

/**
 * Prefetches the open accounts on the pages above, so that the first account
 * field does not start as a placeholder (w31-routine/716).
 */
function OpenAccountsPrefetch({ ledgerId }: GetLedgerAccountsPrefetchProps) {
  const { canWrite } = useLedgerPermission();
  const hasField = useMatches({
    select: (matches) =>
      OPEN_ACCOUNT_FIELD_PAGES.some((page) => page === matches.at(-1)?.routeId),
  });
  useQuery(GetLedgerAccountsDocument, {
    variables: openAccountsVariables(ledgerId),
    skip: !canWrite || !hasField,
  });
  return null;
}

/**
 * LedgerLayoutBackgroundQueries Component
 *
 * Fires background GraphQL queries to warm the Apollo cache for layout
 * components (LedgerSwitcher and the account search) and the page's account
 * fields, so data is ready when they are opened.
 *
 * Queries run silently — errors are swallowed to avoid breaking the UI.
 *
 * @example
 * ```tsx
 * <LedgerLayoutBackgroundQueries ledgerId={ledgerId} />
 * ```
 */
export const LedgerLayoutBackgroundQueries = memo(
  function LedgerLayoutBackgroundQueries({
    ledgerId,
  }: LedgerLayoutBackgroundQueriesProps) {
    return (
      <>
        <Authenticated>
          <ListLedgersPrefetch />
        </Authenticated>
        <GetLedgerAccountsPrefetch ledgerId={ledgerId} />
        <OpenAccountsPrefetch ledgerId={ledgerId} />
      </>
    );
  },
);
