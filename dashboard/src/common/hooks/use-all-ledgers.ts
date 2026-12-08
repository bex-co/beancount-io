import { useCallback, useEffect, useReducer, useState } from "react";
import { useQuery } from "@apollo/client/react";
import {
  ListLedgersDocument,
  type ListLedgersQuery,
} from "@/graphql/definitions";

const PAGE_SIZE = 30;
export const FIRST_LEDGER_PAGE = { page: 1, limit: PAGE_SIZE };

type LedgerList = ListLedgersQuery["listLedgers"];

type Continuation = {
  firstPage: LedgerList;
  data: ListLedgersQuery;
  error?: Error;
};

/** Keep the first page as a watched query so existing catalog refetches
 * refresh subsequent pages too. Later pages keep their own cache keys. */
export function useAllLedgers({
  fetchPolicy = "cache-first",
  skip = false,
}: {
  fetchPolicy?: "cache-first" | "cache-and-network";
  skip?: boolean;
} = {}) {
  const { client, data, loading, error, refetch } = useQuery(
    ListLedgersDocument,
    {
      variables: FIRST_LEDGER_PAGE,
      fetchPolicy,
      skip,
      notifyOnNetworkStatusChange: true,
    },
  );
  const firstPage = skip ? undefined : data?.listLedgers;
  const needsMore = firstPage?.length === PAGE_SIZE;
  const [continuation, setContinuation] = useState<Continuation>();
  const [refresh, refreshContinuation] = useReducer(
    (count: number) => count + 1,
    0,
  );

  const refetchAllLedgers = useCallback(async () => {
    const result = await refetch();
    // A refetch can return the same first page without a rendered loading state.
    refreshContinuation();
    return result;
  }, [refetch]);

  useEffect(() => {
    if (!firstPage || !needsMore || loading || error) return;
    let current = true;

    async function collectPages(initial: LedgerList) {
      const ledgers = new Map(initial.map((ledger) => [ledger.id, ledger]));
      let pageError: Error | undefined;
      try {
        let size = PAGE_SIZE;
        for (let page = 2; size === PAGE_SIZE; page += 1) {
          const result = await client.query({
            query: ListLedgersDocument,
            variables: { page, limit: PAGE_SIZE },
            fetchPolicy: "network-only",
          });
          if (!current) return;
          const next = result.data?.listLedgers;
          if (!next) throw new Error("Missing ledger catalog page");
          size = next.length;
          const previousSize = ledgers.size;
          for (const ledger of next) ledgers.set(ledger.id, ledger);
          if (size === PAGE_SIZE && ledgers.size === previousSize) {
            throw new Error("Ledger catalog pagination did not advance");
          }
        }
      } catch (cause) {
        pageError = cause instanceof Error ? cause : new Error(String(cause));
      }
      if (current) {
        setContinuation({
          firstPage: initial,
          data: { listLedgers: [...ledgers.values()] },
          error: pageError,
        });
      }
    }

    void collectPages(firstPage);
    return () => {
      current = false;
    };
  }, [client, firstPage, needsMore, loading, error, refresh]);

  const nextPages =
    needsMore && continuation?.firstPage === firstPage
      ? continuation
      : undefined;

  return {
    data: skip ? undefined : (nextPages?.data ?? data),
    loading: !skip && (loading || (needsMore && !nextPages && !error)),
    loadingFirstPage: !skip && loading,
    error: error ?? nextPages?.error,
    pageError: nextPages?.error,
    refetch: refetchAllLedgers,
  };
}
