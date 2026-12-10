import { createFileRoute } from "@tanstack/react-router";
import { retainReportConversion } from "@/features/reports/lib/report-conversion";
import LedgerTrialBalancePage from "@/features/reports/trial-balance";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";
import { ledgerFilterLoaderDeps } from "@/common/lib/ledger-search-params";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { trialBalanceLoader } from "@/features/reports/trial-balance/loader";
import { viewSearchSchema } from "@/features/reports/trial-balance/search";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/trial-balance",
)({
  component: () => (
    <StatementBranchChoices>
      <LedgerTrialBalancePage />
    </StatementBranchChoices>
  ),
  validateSearch: (search) => viewSearchSchema.parse(search),
  search: { middlewares: [retainReportConversion] },
  loaderDeps: ({ search }) => ({
    ...ledgerFilterLoaderDeps(search),
    conversion: search.conversion,
  }),
  loader: trialBalanceLoader,
  head: (args) => createLedgerHead(args, "ledgerTrialBalance"),
});
