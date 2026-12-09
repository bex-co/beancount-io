import { createFileRoute } from "@tanstack/react-router";
import LedgerStatisticsPage from "@/features/ledger-data/statistics";
import { statisticsLoader } from "@/features/ledger-data/statistics/loader";
import { ledgerFilterLoaderDeps } from "@/common/lib/ledger-search-params";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/statistics",
)({
  component: LedgerStatisticsPage,
  loaderDeps: ({ search }) => ledgerFilterLoaderDeps(search),
  loader: statisticsLoader,
  head: (args) => createLedgerHead(args, "ledgerStatistics"),
});
