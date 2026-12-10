import { createFileRoute } from "@tanstack/react-router";
import { retainReportConversion } from "@/features/reports/lib/report-conversion";
import LedgerCashFlowPage from "@/features/reports/cash-flow";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";
import { reportIntervalLoaderDeps } from "@/common/lib/navigation/report-interval";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { cashFlowLoader } from "@/features/reports/cash-flow/loader";
import { viewSearchSchema } from "@/features/reports/cash-flow/search";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/cash-flow",
)({
  component: () => (
    <StatementBranchChoices>
      <LedgerCashFlowPage />
    </StatementBranchChoices>
  ),
  validateSearch: (search) => viewSearchSchema.parse(search),
  search: { middlewares: [retainReportConversion] },
  loaderDeps: ({ search }) => reportIntervalLoaderDeps(search),
  head: (args) => createLedgerHead(args, "ledgerCashFlow"),
  loader: cashFlowLoader,
});
