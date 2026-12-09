import type { RouteLoader } from "@/common/types/route-loader";
import {
  loaderReportInterval,
  type ReportLoaderDeps,
} from "@/common/lib/navigation/report-interval";
import {
  GetLedgerIncomeStatementDocument,
  GetLedgerStatementAccountsDocument,
} from "@/graphql/definitions";
import { loaderReportConversion } from "../lib/report-conversion";
import { whileOnPage } from "@/features/reports/lib/loader-abort";

export const incomeStatementLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/income-statement",
  void,
  ReportLoaderDeps
> = async ({ params, context, deps, abortController: { signal } }) => {
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  const [interval, conversion] = await whileOnPage(signal, () =>
    Promise.all([
      loaderReportInterval(context.client, ledgerId, deps.interval),
      loaderReportConversion(context.client, ledgerId, deps.conversion),
    ]),
  );
  await whileOnPage(signal, () =>
    Promise.allSettled([
      context.client.query({
        query: GetLedgerIncomeStatementDocument,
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
    ]),
  );
};
