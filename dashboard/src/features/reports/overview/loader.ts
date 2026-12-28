import type { RouteLoader } from "@/common/types/route-loader";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import { prefetchOptionalQuery } from "@/common/apollo/prefetch";
import {
  isoDateInTimeZone,
  readReaderTimeZone,
} from "@/common/lib/reader-time-zone";
import {
  GetLedgerAccountMetaDocument,
  GetLedgerDocument,
  GetLedgerFileDocument,
  GetLedgerJournalDocument,
  GetLedgerNetWorthOnDayDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import { overviewQueryDefaults } from "./constants";
import { loadPublicReadme } from "./load-public-readme";
import { recentTransactionsVariables } from "./lib/recent-transactions";
import {
  dataThroughOf,
  financialPositionPeriod,
  openingMonth,
} from "./lib/overview-month";
import { getIntervalDates, toLocalISODate } from "./lib/overview-utils";
import type { InitialLedgerReadme } from "@/common/lib/ledger-readme";
import {
  assertStillOnPage,
  whileOnPage,
} from "@/features/reports/lib/loader-abort";
import { dayApart } from "../lib/reader-day";

export const overviewLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/",
  { readme?: InitialLedgerReadme; today: string },
  LedgerSearchParams & { month?: string }
> = async ({ params, context, deps, abortController }) => {
  const { signal } = abortController;
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  const { account, filter, time, month: requestedMonth } = deps;
  // The day this load reads through. On the server, use the saved reader's
  // timezone when available and fall back to the server's day. The
  // page hydrates with this same day, so it draws what the server drew
  // (w5/1217).
  const now = new Date();
  const timeZone = import.meta.env.SSR ? readReaderTimeZone() : undefined;
  const today =
    (timeZone ? isoDateInTimeZone(now, timeZone) : undefined) ??
    toLocalISODate(now);
  // A reader who has already left gets no read at all, and once they leave
  // no further read starts (w3-routine/680).
  assertStillOnPage(signal);

  // Client navigation keeps optional panels nonblocking. Initial public SSR
  // additionally settles README within a deadline so its authored explanation
  // can be read without JavaScript, using the same first-render snapshot.
  const readme = import.meta.env.SSR
    ? loadPublicReadme(context.client, ledgerId, signal)
    : Promise.resolve(undefined);
  prefetchOptionalQuery(context.client, {
    query: GetLedgerFileDocument,
    variables: { ledgerId, path: "README.md" },
  });
  prefetchOptionalQuery(context.client, {
    query: GetLedgerAccountMetaDocument,
    variables: { ledgerId },
  });

  // Three reads are primary content: the flows at cost, the balances at
  // market value, and the newest transactions. Awaiting the first two means a
  // server render already has the market figures, so nothing is drawn at cost
  // and then replaced; the third lists Recent activity. Where the ledger's
  // data ends picks the month the page opens on, so the ledger's own newest
  // transactions are read too, and awaited, so that month never changes
  // under the reader. The page renders its own error states from these same
  // queries, so a failure here must not become a route error.
  const overview = context.client
    .query({
      query: GetLedgerOverviewDocument,
      variables: {
        ledgerId,
        account,
        filter,
        time,
        interval: overviewQueryDefaults.interval,
        conversion: overviewQueryDefaults.conversion,
      },
    })
    .catch(() => undefined);
  const market = context.client
    .query({
      query: GetLedgerOverviewValuationDocument,
      variables: {
        ledgerId,
        account,
        filter,
        time,
        interval: overviewQueryDefaults.interval,
      },
    })
    .catch(() => undefined);
  // The reader's own day, on the hours it is not the server's.
  const day = dayApart({
    today,
    time,
    interval: overviewQueryDefaults.interval,
  });
  const netWorthOnDay =
    day &&
    context.client
      .query({
        query: GetLedgerNetWorthOnDayDocument,
        variables: { ledgerId, account, filter, day },
      })
      .catch(() => undefined);
  const journal = context.client
    .query({
      query: GetLedgerJournalDocument,
      variables: recentTransactionsVariables({
        ledgerId,
        account,
        filter,
        time,
        today,
      }),
    })
    .catch(() => undefined);
  // Whether the ledger stopped part-way through a month is a fact about the
  // ledger, not the view: a past Time filter, or an account's last posting,
  // ends before its month does on a ledger that runs on (w5/1255). With no
  // filter the read above is this one.
  const ledgerJournal =
    account || filter || time
      ? context.client
          .query({
            query: GetLedgerJournalDocument,
            variables: recentTransactionsVariables({
              ledgerId,
              account: "",
              filter: "",
              time: "",
              today,
            }),
          })
          .catch(() => undefined)
      : journal;
  // Prefetch the scoped balance through the selected month or today's close.
  // These rows are primary content and must be present on the server render.
  const monthBalances = Promise.all([overview, ledgerJournal]).then(
    async ([flows, newest]) => {
      const income = flows?.data?.getLedgerOverview?.incomeIntervalData ?? [];
      const expenses =
        flows?.data?.getLedgerOverview?.expensesIntervalData ?? [];
      if (income.length === 0 && expenses.length === 0) return;
      // Who is reading decides the month as the page does: a public reader
      // opens on the latest month with activity. The parent loader has
      // already asked, so this is its cached answer.
      const ledger = await whileOnPage(signal, () =>
        context.client
          .query({ query: GetLedgerDocument, variables: { ledgerId } })
          .catch(() => undefined),
      );
      const about = ledger?.data?.getLedger;
      const permissions = about?.permissions;
      const dataThrough = dataThroughOf(
        newest?.data?.getLedgerJournal?.data,
        today,
      );
      const dates = getIntervalDates(income, expenses);
      const month = openingMonth({
        income,
        expenses,
        preferActiveMonth:
          about?.private === false &&
          permissions?.push !== true &&
          permissions?.admin !== true,
        hasFilters: Boolean(account || filter || time),
        dataThrough,
        today,
        dates,
        month: requestedMonth,
      });
      const positionPeriod = financialPositionPeriod({
        selectedDate: month,
        latestDate: dates.at(-1),
        dataThrough,
        today,
        time,
        fiscalYearEnd: about?.favaOptions?.fiscalYearEnd,
      });
      if (!positionPeriod || positionPeriod.time === time) return;
      // The variables the page's own month read uses, so it is a cache hit.
      await whileOnPage(signal, () =>
        context.client
          .query({
            query: GetLedgerOverviewValuationDocument,
            variables: {
              ledgerId,
              account,
              filter,
              time: positionPeriod.time,
              interval: overviewQueryDefaults.interval,
            },
          })
          .catch(() => undefined),
      );
    },
  );
  await whileOnPage(signal, () =>
    Promise.all([
      overview,
      market,
      netWorthOnDay,
      journal,
      ledgerJournal,
      monthBalances,
    ]),
  );
  return { readme: await readme, today };
};
