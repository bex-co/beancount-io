import { useQuery } from "@apollo/client/react";
import { GetLedgerJournalDocument } from "@/graphql/definitions";
import { recentTransactionsVariables } from "../lib/recent-transactions";

export type RecentTransactionsScope = {
  ledgerId: string;
  account: string;
  filter: string;
  time: string;
  today: string;
  /** The day the route loader read the newest transactions through. */
  loadedToday: string | undefined;
};

/**
 * The newest transactions through `today`. The route loader already read them
 * through the day it ran on, `loadedToday`: on a server render, the server's
 * day, which can be a day apart from the reader's. While the read for another
 * day is in flight, the loader's answer stands in, so the page keeps what it
 * showed instead of treating the ledger as having no entries (w5/1217).
 */
export function useRecentTransactions({
  today,
  loadedToday,
  fetchPolicy,
  ...scope
}: RecentTransactionsScope & {
  fetchPolicy: "cache-first" | "cache-and-network";
}) {
  const { data, loading, error, refetch } = useQuery(GetLedgerJournalDocument, {
    variables: recentTransactionsVariables({ ...scope, today }),
    fetchPolicy,
  });
  const loaded = useQuery(GetLedgerJournalDocument, {
    variables: recentTransactionsVariables({
      ...scope,
      today: loadedToday ?? today,
    }),
    fetchPolicy: "cache-only",
    skip: data !== undefined || !loadedToday || loadedToday === today,
  });
  return { data: data ?? loaded.data, loading, error, refetch };
}
