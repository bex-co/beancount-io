import { Loader2, AlertCircle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import { AuthUnavailableNotice } from "@/common/components/auth-unavailable-notice";
import { Card, CardContent } from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { usePlaidItems } from "../hooks/use-plaid-accounts";
import type { PlaidItem } from "../types";
import { isPlaidAccessError } from "../utils/is-plaid-access-error";

export function PlaidPage({
  ledgerId,
  children,
}: {
  ledgerId: string;
  children: ReactNode;
}) {
  const { t } = useTranslations();
  const { isAdmin, authStatus } = useLedgerPermission();

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("plaid.pageTitle")}
        description={t("plaid.management.connectionsSubtitle")}
      />
      {authStatus === "unavailable" ? (
        <AuthUnavailableNotice />
      ) : isAdmin ? (
        children
      ) : (
        <PlaidAccessNotice ledgerId={ledgerId} />
      )}
    </LedgerPage>
  );
}

/**
 * What a page shows of the ledger's banks. The loading and the error view
 * stand in only until the list was read once. Reading it again, also in vain,
 * keeps the page, which holds the reader's selections (w31-routine/690).
 */
export function PlaidItemsView({
  ledgerId,
  showsSyncs,
  children,
}: {
  ledgerId: string;
  /** Whether `children` shows how each bank's last sync ended. */
  showsSyncs?: boolean;
  /** `reading`: the list is being read again, and may hold a bank that was
   * connected a moment ago. */
  children: (items: PlaidItem[], reading: boolean) => ReactNode;
}) {
  const { items, hasList, loading, rereading, error, refetch } = usePlaidItems(
    ledgerId,
    { showsSyncs },
  );
  const { failure, retrying, retry } = useQueryRetry(error, refetch, ledgerId);
  // A session that ends later keeps the page, which may hold a draft and asks
  // the reader to sign in again (w31-routine/700).
  const refused =
    failure !== undefined &&
    isPlaidAccessError(failure) &&
    !(hasList && isUnauthenticatedError(failure));
  useRefreshFailedToast(hasList && !refused ? error : undefined, retry, {
    reading: loading && hasList,
  });

  if (refused) return <PlaidAccessNotice ledgerId={ledgerId} />;
  if (hasList) return children(items, rereading);
  // Before the loading view, so that Retry stays in place while it reads.
  if (failure) return <PlaidErrorState onRetry={retry} retrying={retrying} />;
  return <PlaidLoadingState />;
}

function PlaidAccessNotice({ ledgerId }: { ledgerId: string }) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

  return (
    <>
      <Card>
        <CardContent>
          <p role="status" className="text-sm text-muted-foreground">
            {t("plaid.access.adminOnly")}
          </p>
        </CardContent>
      </Card>
      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.smartImport"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/import`,
          },
        ]}
      />
    </>
  );
}

export function PlaidLoadingState() {
  return (
    <Card>
      <CardContent>
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </CardContent>
    </Card>
  );
}

export function PlaidErrorState({
  onRetry,
  retrying = false,
}: {
  onRetry: () => void;
  /** A retry is in flight: Retry is busy and refuses another. */
  retrying?: boolean;
}) {
  const { t } = useTranslations();
  return (
    <Card>
      <CardContent>
        <div className="flex flex-col items-center justify-center py-12 space-y-4">
          <AlertCircle className="h-12 w-12 text-destructive" />
          <h3 className="font-semibold text-lg">
            {t("common.failedToLoadData")}
          </h3>
          <Button onClick={onRetry} loading={retrying}>
            <RefreshCw className="h-4 w-4 mr-2" />
            {t("page.dashboard.retry")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function PlaidNotFoundState() {
  const { t } = useTranslations();
  return (
    <Card>
      <CardContent>
        <div className="flex flex-col items-center justify-center py-12">
          <AlertCircle className="h-12 w-12 text-muted-foreground" />
          <p className="text-muted-foreground mt-4">
            {t("plaid.institutionNotFound")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
