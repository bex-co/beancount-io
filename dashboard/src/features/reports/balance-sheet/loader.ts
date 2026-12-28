import type { RouteLoader } from "@/common/types/route-loader";
import {
  loaderReportInterval,
  type ReportLoaderDeps,
} from "@/common/lib/navigation/report-interval";
import {
  GetLedgerBalanceSheetDocument,
  GetLedgerBalanceSheetOnDayDocument,
  GetLedgerStatementAccountsDocument,
} from "@/graphql/definitions";
import { loaderReportConversion } from "../lib/report-conversion";
import { whileOnPage } from "@/features/reports/lib/loader-abort";
import { dayApart } from "@/features/reports/lib/reader-day";
import { readerToday } from "@/common/lib/reader-time-zone";

export const balanceSheetLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
  { today: string },
  ReportLoaderDeps
> = async ({ params, context, deps, abortController: { signal } }) => {
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  const [interval, conversion] = await whileOnPage(signal, () =>
    Promise.all([
      loaderReportInterval(context.client, ledgerId, deps.interval),
      loaderReportConversion(context.client, ledgerId, deps.conversion),
    ]),
  );
  const today = readerToday();
  const day = dayApart({ today, time: deps.time, interval });
  await whileOnPage(signal, () =>
    Promise.allSettled([
      context.client.query({
        query: GetLedgerBalanceSheetDocument,
        variables: {
          ledgerId,
          account: deps.account,
          filter: deps.filter,
          time: deps.time,
          interval,
          conversion,
        },
      }),
      context.client.query({
        query: GetLedgerStatementAccountsDocument,
        variables: { ledgerId },
      }),
      day &&
        context.client.query({
          query: GetLedgerBalanceSheetOnDayDocument,
          variables: {
            ledgerId,
            account: deps.account,
            filter: deps.filter,
            day,
            conversion,
          },
        }),
    ]),
  );
  return { today };
};
