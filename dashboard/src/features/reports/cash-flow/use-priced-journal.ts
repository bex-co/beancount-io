import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@apollo/client/react";
import { GetLedgerJournalDocument } from "@/graphql/definitions";
import { isPendingReportRead } from "../lib/select-settled-report-data";
import { whileOnPage } from "../lib/loader-abort";
import {
  pricedTransactionsQuery,
  readPricedJournal,
  type PricedJournalPage,
} from "./lib/priced-transactions";

type Variables = {
  ledgerId: string;
  query: ReturnType<typeof pricedTransactionsQuery>;
};

type Continuation = {
  variables: Variables;
  after: PricedJournalPage;
  rows?: PricedJournalPage["data"];
  error?: Error;
};

/** Keep the first page watched so an entry write refreshes the priced read. */
export function usePricedJournal({
  ledgerId,
  time,
  account,
  activityFilter,
  skip,
}: Parameters<typeof pricedTransactionsQuery>[0] & {
  ledgerId: string;
  skip: boolean;
}) {
  const variables = useMemo(
    () => ({
      ledgerId,
      query: pricedTransactionsQuery({ time, account, activityFilter }),
    }),
    [ledgerId, time, account, activityFilter],
  );
  const first = useQuery(GetLedgerJournalDocument, {
    variables,
    skip,
    fetchPolicy: "cache-first",
    notifyOnNetworkStatusChange: true,
  });
  const { client, loading, error: firstError, refetch: refetchFirst } = first;
  const firstPage = skip ? undefined : first.data?.getLedgerJournal;
  const [continuation, setContinuation] = useState<Continuation>();
  const [wasLoading, setWasLoading] = useState(loading);
  // A refetch can return an identical first page even when a later page changed.
  if (wasLoading !== loading) {
    setWasLoading(loading);
    if (loading) setContinuation(undefined);
  }
  const scope = useRef<Variables>(undefined);
  const lastScope = useRef<Variables>(undefined);
  const request = useRef<{
    variables: Variables;
    after: PricedJournalPage;
    controller: AbortController;
    result: Promise<void>;
  }>(undefined);

  const readRest = useCallback(
    (after: PricedJournalPage, fetchPolicy: "cache-first" | "network-only") => {
      const active = request.current;
      if (
        active?.variables === variables &&
        active.after === after &&
        !active.controller.signal.aborted
      ) {
        return active.result;
      }
      active?.controller.abort();
      const controller = new AbortController();
      const { signal } = controller;
      const result = readPricedJournal(after, async (offset) => {
        const page = await whileOnPage(signal, () =>
          client.query({
            query: GetLedgerJournalDocument,
            variables: { ...variables, query: { ...variables.query, offset } },
            fetchPolicy,
          }),
        );
        return page.data?.getLedgerJournal;
      }).then(
        (rows) => {
          if (!signal.aborted) setContinuation({ variables, after, rows });
        },
        (cause: unknown) => {
          if (signal.aborted) return;
          const error =
            cause instanceof Error ? cause : new Error(String(cause));
          setContinuation({ variables, after, error });
          throw error;
        },
      );
      request.current = { variables, after, controller, result };
      return result;
    },
    [client, variables],
  );

  useEffect(() => {
    scope.current = skip ? undefined : variables;
    return () => {
      scope.current = undefined;
      request.current?.controller.abort();
    };
  }, [variables, skip]);
  useEffect(() => {
    if (loading) request.current?.controller.abort();
    if (loading || firstError || !firstPage) return;
    // Reuse route-loader pages on entry and read fresh pages on an active refetch.
    const fetchPolicy =
      lastScope.current === variables ? "network-only" : "cache-first";
    lastScope.current = variables;
    if (firstPage.data.length < firstPage.total) {
      void readRest(firstPage, fetchPolicy).catch(() => {});
    }
  }, [firstPage, firstError, loading, variables, readRest]);

  const needsMore = !!firstPage && firstPage.data.length < firstPage.total;
  const rest =
    continuation?.variables === variables && continuation.after === firstPage
      ? continuation
      : undefined;
  const error = skip ? undefined : (firstError ?? rest?.error);
  return {
    /** All the rows once this has settled: until then, or when it failed, the
     * first page alone may be here. */
    data: rest?.rows ?? firstPage?.data,
    error,
    loading: !skip && !error && (loading || (needsMore && !rest?.rows)),
    pending:
      !skip &&
      !error &&
      (isPendingReportRead(first) || (needsMore && (loading || !rest?.rows))),
    refetch: async () => {
      request.current?.controller.abort();
      const refreshed = (await refetchFirst()).data?.getLedgerJournal;
      if (
        scope.current === variables &&
        refreshed &&
        refreshed.data.length < refreshed.total
      ) {
        await readRest(refreshed, "network-only");
      }
    },
  };
}
