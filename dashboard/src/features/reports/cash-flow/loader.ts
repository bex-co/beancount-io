import type { RouteLoader } from "@/common/types/route-loader";
import type { RouterContext } from "@/common/types/router-context";
import {
  loaderReportInterval,
  type ReportLoaderDeps,
} from "@/common/lib/navigation/report-interval";
import {
  GetLedgerCashFlowAccountsDocument,
  GetLedgerCashFlowDocument,
  GetLedgerDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import { cashFlowRootVariables, ledgerAccountRoots } from "./lib/account-roots";
import { cashActivityFilter } from "./lib/cash-eligibility";
import {
  pricedTransactionsQuery,
  readPricedJournal,
} from "./lib/priced-transactions";
import { cashAccountMembership, toAccountMetaMap } from "./lib/model";
import { loaderReportConversion } from "../lib/report-conversion";
import { whileOnPage } from "@/features/reports/lib/loader-abort";

async function prefetchPricedJournal(
  client: RouterContext["client"],
  signal: AbortSignal,
  ledgerId: string,
  query: ReturnType<typeof pricedTransactionsQuery>,
) {
  const readPage = async (offset?: number) => {
    const result = await whileOnPage(signal, () =>
      client.query({
        query: GetLedgerJournalDocument,
        variables: {
          ledgerId,
          query: offset === undefined ? query : { ...query, offset },
        },
      }),
    );
    return result.data?.getLedgerJournal;
  };
  const first = await readPage();
  if (first) await readPricedJournal(first, readPage);
}

export const cashFlowLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/cash-flow",
  void,
  ReportLoaderDeps
> = async ({ params, context, deps, abortController: { signal } }) => {
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  // Settled, not awaited-to-throw: a rejection here (e.g. an invalid `filter`
  // search param) would escape to the route ErrorBoundary, which is keyed by
  // pathname only and therefore would not reset when the filter is corrected.
  // The page's own useQuery re-reports the same error through ReportErrorState,
  // which does recover on a search-param change. Matches the sibling report
  // loaders (trial-balance, balance-sheet, income-statement).
  // The interval reads take the ledger's own root names, as the page does;
  // the ledger read is the layout's, normally already cached.
  const [ledger, accounts, interval] = await whileOnPage(signal, () =>
    Promise.all([
      context.client
        .query({ query: GetLedgerDocument, variables: { ledgerId } })
        .catch(() => null),
      // Cash membership, as the page resolves it (w4/m56). Without it the page
      // has no activity read to make, so neither does the loader.
      context.client
        .query({
          query: GetLedgerCashFlowAccountsDocument,
          variables: { ledgerId },
        })
        .catch(() => null),
      loaderReportInterval(context.client, ledgerId, deps.interval),
    ]),
  );
  const directives = accounts?.data?.getLedgerAccountDirectives;
  if (!directives) return;
  const ledgerData = ledger?.data?.getLedger;
  const options = ledgerData?.options;
  const conversion = await whileOnPage(signal, () =>
    loaderReportConversion(
      context.client,
      ledgerId,
      deps.conversion,
      ledgerData ?? null,
    ),
  );
  const activityFilter = cashActivityFilter(
    deps.filter,
    cashAccountMembership(
      toAccountMetaMap(directives),
      ledgerAccountRoots(options),
    ),
  );
  // A reader who left while membership loaded gets no activity read (w3-routine/680).
  await whileOnPage(signal, () =>
    Promise.allSettled([
      context.client.query({
        query: GetLedgerCashFlowDocument,
        variables: {
          ledgerId,
          account: deps.account,
          filter: deps.filter,
          activityFilter,
          time: deps.time,
          interval,
          conversion,
          ...cashFlowRootVariables(options),
        },
      }),
      // At cost the page also reads the period's priced transactions.
      ...(conversion === "at_cost"
        ? [
            prefetchPricedJournal(
              context.client,
              signal,
              ledgerId,
              pricedTransactionsQuery({
                time: deps.time,
                account: deps.account,
                activityFilter,
              }),
            ),
          ]
        : []),
    ]),
  );
};
