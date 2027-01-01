import { createFileRoute } from "@tanstack/react-router";
import { retainReportConversion } from "@/features/reports/lib/report-conversion";
import LedgerAccountPage from "@/features/reports/account";
import { ReaderPlace } from "@/common/lib/navigation/reader-place";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { accountJournalSearchSchema } from "@/features/reports/account/search";
import { accountLoader } from "@/features/reports/account/loader";
import { AccountNotFound } from "@/features/reports/account/not-found";
import { readerToday } from "@/common/lib/reader-time-zone";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
)({
  component: AccountRoute,
  loader: async (args) => ({
    ...(await accountLoader(args)),
    today: readerToday(),
  }),
  notFoundComponent: AccountNotFound,
  validateSearch: (search) => accountJournalSearchSchema.parse(search),
  search: { middlewares: [retainReportConversion] },
  // A not-found boundary can retain the route's head snapshot. Only a
  // successful existence lookup may emit public account metadata.
  head: (args) =>
    args.loaderData?.accountExists &&
    args.match.status !== "error" &&
    args.match.status !== "notFound"
      ? createLedgerHead(args, "ledgerAccount")
      : { meta: [], links: [] },
});

function AccountRoute() {
  const { today } = Route.useLoaderData();
  return (
    <>
      <ReaderPlace />
      <LedgerAccountPage loadedToday={today} />
    </>
  );
}
