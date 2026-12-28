import { createFileRoute } from "@tanstack/react-router";
import { retainReportConversion } from "@/features/reports/lib/report-conversion";
import LedgerBalanceSheetPage from "@/features/reports/balance-sheet";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";
import { reportIntervalLoaderDeps } from "@/common/lib/navigation/report-interval";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { balanceSheetLoader } from "@/features/reports/balance-sheet/loader";
import { viewSearchSchema } from "@/features/reports/balance-sheet/search";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
)({
  component: BalanceSheetRoute,
  validateSearch: (search) => viewSearchSchema.parse(search),
  search: { middlewares: [retainReportConversion] },
  loaderDeps: ({ search }) => reportIntervalLoaderDeps(search),
  loader: balanceSheetLoader,
  head: (args) => createLedgerHead(args, "ledgerBalanceSheet"),
});

function BalanceSheetRoute() {
  const { today } = Route.useLoaderData();
  return (
    <StatementBranchChoices>
      <LedgerBalanceSheetPage loadedToday={today} />
    </StatementBranchChoices>
  );
}
