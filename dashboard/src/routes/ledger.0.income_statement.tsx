import { createFileRoute, redirect } from "@tanstack/react-router";
import { requireAuth } from "@/common/lib/auth/auth";
import { globalPreferencesSearchSchema } from "@/common/lib/search-params/global-preferences";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { getUserDefaultLedger } from "@/common/lib/utils/ledger-utils";
import ErrorPage from "@/common/root-route/error-page";

const requireLegacyIncomeStatementAuth = requireAuth(
  "/ledger/0/income_statement",
);

export const Route = createFileRoute("/ledger/0/income_statement")({
  // The only page here, with a title of its own.
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: async ({ context, location }) => {
    requireLegacyIncomeStatementAuth({ context, location });
    const search: Record<string, unknown> = globalPreferencesSearchSchema.parse(
      location.search,
    );
    const defaultLedger = await getUserDefaultLedger(context.client);
    if (!defaultLedger) throw redirect({ to: "/ledger", search });

    throw redirect({
      to: "/ledger/$ledgerOwner/$ledgerName",
      params: decodeLedgerId(defaultLedger.id),
      search,
    });
  },
});
