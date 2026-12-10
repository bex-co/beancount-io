import { createFileRoute } from "@tanstack/react-router";
import { retainReportConversion } from "@/features/reports/lib/report-conversion";
import LedgerIncomeStatementPage from "@/features/reports/income-statement";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";
import { reportIntervalLoaderDeps } from "@/common/lib/navigation/report-interval";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { incomeStatementLoader } from "@/features/reports/income-statement/loader";
import { incomeStatementSearchSchema } from "@/features/reports/income-statement/search";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/income-statement",
)({
  component: () => (
    <StatementBranchChoices>
      <LedgerIncomeStatementPage />
    </StatementBranchChoices>
  ),
  validateSearch: (search) => incomeStatementSearchSchema.parse(search),
  search: { middlewares: [retainReportConversion] },
  loaderDeps: ({ search }) => reportIntervalLoaderDeps(search),
  head: (args) => createLedgerHead(args, "ledgerIncomeStatement"),
  loader: incomeStatementLoader,
});
