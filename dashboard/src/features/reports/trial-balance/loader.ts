import type { RouteLoader } from "@/common/types/route-loader";
import type { LedgerSearchParams } from "@/common/providers/ledger-search-params-provider/context";
import {
  GetLedgerStatementAccountsDocument,
  GetLedgerTrialBalanceDocument,
} from "@/graphql/definitions";
import { loaderReportConversion } from "../lib/report-conversion";
import { whileOnPage } from "@/features/reports/lib/loader-abort";

export const trialBalanceLoader: RouteLoader<
  "/ledger/$ledgerOwner/$ledgerName/trial-balance",
  void,
  LedgerSearchParams & { conversion?: string }
> = async ({ params, context, deps, abortController: { signal } }) => {
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  const conversion = await whileOnPage(signal, () =>
    loaderReportConversion(context.client, ledgerId, deps.conversion),
  );
  const conversions =
    conversion === "at_cost" ? [conversion] : [conversion, "at_cost"];
  await whileOnPage(signal, () =>
    Promise.allSettled([
      ...conversions.map((conversion) =>
        context.client.query({
          query: GetLedgerTrialBalanceDocument,
          variables: {
            ledgerId,
            account: deps.account,
            filter: deps.filter,
            time: deps.time,
            conversion,
          },
        }),
      ),
      context.client.query({
        query: GetLedgerStatementAccountsDocument,
        variables: { ledgerId },
      }),
    ]),
  );
};
