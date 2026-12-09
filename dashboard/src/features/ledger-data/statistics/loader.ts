import type { RouteLoader } from "@/common/types/route-loader";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import {
  GetLedgerAccountLastEntriesDocument,
  GetLedgerEntriesCountPerTypeDocument,
  GetLedgerPostingsPerAccountDocument,
} from "@/graphql/definitions";

/**
 * Statistics' three tables are the page, so the route waits for them.
 *
 * Their heights are the ledger's: one row per account in Postings per Account
 * and Account Last Entries. No loading state can hold that space before the
 * reads return, and each table that replaced its eight-row skeleton pushed
 * the tables below it down the page, by about 290 px on the example ledger
 * (CLS 0.22 at 1440 px, 0.35 at 390 px; w3-routine/694). Read here, a server
 * render draws the loaded tables and a client navigation shows the page once
 * they are ready. The variables are the ones each section's `useQuery` sends,
 * so the sections render from the cache. A failed read is left to its section,
 * which shows its own error and Try Again.
 */
export const statisticsLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/statistics",
  void,
  LedgerSearchParams
> = async ({ params, context, deps, abortController: { signal } }) => {
  // A reader who has already left starts no read.
  if (signal.aborted) return;
  const variables = {
    ledgerId: `${params.ledgerOwner}/${params.ledgerName}`,
    time: deps.time,
    filter: deps.filter,
    account: deps.account,
  };
  await Promise.allSettled([
    context.client.query({
      query: GetLedgerPostingsPerAccountDocument,
      variables,
    }),
    context.client.query({
      query: GetLedgerAccountLastEntriesDocument,
      variables,
    }),
    context.client.query({
      query: GetLedgerEntriesCountPerTypeDocument,
      variables,
    }),
  ]);
};
