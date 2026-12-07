import { useMemo } from "react";
import { useQuery } from "@apollo/client/react";
import { GetLedgerStatementAccountsDocument } from "@/graphql/definitions";
import type { AccountCloseDates } from "@/features/reports/balance-sheet/utils";

/**
 * The accounts a statement's closed-account filter reads: every account the
 * ledger opens, with its close date (w5/1261). Until they load, the statement
 * is pending like its own read; a failure is the page's failure.
 */
export function useStatementAccounts(ledgerId: string) {
  const { data, loading, error, refetch } = useQuery(
    GetLedgerStatementAccountsDocument,
    { variables: { ledgerId }, fetchPolicy: "cache-first" },
  );
  const directives = data?.getLedgerAccountDirectives;
  const accountCloseDates: AccountCloseDates = useMemo(
    () =>
      new Map(
        (directives ?? []).map(({ account, closedAt }) => [
          account,
          closedAt ?? null,
        ]),
      ),
    [directives],
  );
  return { accountCloseDates, loading, error, refetch };
}
