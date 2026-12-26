import { useMemo } from "react";
import { useQuery } from "@apollo/client/react";
import { GetLedgerStatementAccountsDocument } from "@/graphql/definitions";
import type { AccountCloseDates } from "@/features/reports/balance-sheet/utils";
import { isPendingReportRead } from "./select-settled-report-data";

/** The close each account ends with; null when one of its opens has none (w23-routine/542). */
export function closeDatesOf(
  opens: readonly { account: string; closedAt?: string | null }[],
): AccountCloseDates {
  const dates = new Map<string, string | null>();
  for (const { account, closedAt } of opens) {
    const known = dates.get(account);
    if (!closedAt) dates.set(account, null);
    else if (known === undefined || (known !== null && closedAt > known)) {
      dates.set(account, closedAt);
    }
  }
  return dates;
}

/**
 * The accounts a statement's closed-account filter reads: every account the
 * ledger opens, with its close date (w5/1261). Until they load, the statement
 * is pending like its own read; a failure is the page's failure.
 */
export function useStatementAccounts(ledgerId: string) {
  const accounts = useQuery(GetLedgerStatementAccountsDocument, {
    variables: { ledgerId },
    fetchPolicy: "cache-first",
  });
  const { data, error, refetch } = accounts;
  const directives = data?.getLedgerAccountDirectives;
  const accountCloseDates: AccountCloseDates = useMemo(
    () => closeDatesOf(directives ?? []),
    [directives],
  );
  return {
    accountCloseDates,
    pending: isPendingReportRead(accounts),
    error,
    refetch,
  };
}
