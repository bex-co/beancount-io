import { createFileRoute } from "@tanstack/react-router";
import LedgerAccountsPage from "@/features/ledger-data/accounts";
import { accountsActionSearchSchema } from "@/common/lib/ledger-action-search";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { readerToday } from "@/common/lib/reader-time-zone";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/accounts",
)({
  loader: () => ({ today: readerToday() }),
  component: AccountsRoute,
  validateSearch: (search) => accountsActionSearchSchema.parse(search),
  head: (args) => createLedgerHead(args, "ledgerAccounts"),
});

function AccountsRoute() {
  const { today } = Route.useLoaderData();
  return <LedgerAccountsPage loadedToday={today} />;
}
