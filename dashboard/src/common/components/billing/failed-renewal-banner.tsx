import { Suspense, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@apollo/client/react";
import { X } from "lucide-react";
import { BillingBanner } from "./billing-banner";
import { BillingPageButton } from "./billing-status-banner";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { Button } from "@/common/components/ui/button";
import { useRootContext } from "@/common/hooks/use-root-context";
import { useTranslations } from "@/common/hooks/use-translations";
import type { UserTier } from "@/common/hooks/use-user-limits";
import { rethrowLocallyHandledChunkError } from "@/common/lib/errors/chunk-load-error";
import { lazyComponent } from "@/common/lib/lazy-component";
import { planLabelKey } from "@/common/lib/subscription/tier-config";
import { useHidesBilling } from "@/common/hooks/use-hides-billing";
import { isBilledByStore } from "@/features/user-settings/hooks/use-subscription-status";
import { useBillingDateFormat } from "@/features/user-settings/pages/general/use-money-format";
import { GetSubscriptionStatusDocument } from "@/graphql/definitions";

// Every ledger page has this banner, and only a past-due reader needs the code
// that opens Stripe's portal (w31-routine/761). Should it not arrive, the
// banner keeps its link, so the page need not be reloaded for it.
const { Component: UpdateCardButton } = lazyComponent(
  () => import("./update-card-button").catch(rethrowLocallyHandledChunkError),
  (module) => module.UpdateCardButton,
);

const DISMISSED_KEY = "beancount.billing.failedRenewalDismissed";

function wasDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

const noSubscription = () => () => {};

/**
 * While a renewal is past due, the shell says so on every page (PRFAQ005
 * question 15): which card failed, for which plan, and by when to update it,
 * with the billing portal one click away. A past-due subscription keeps its
 * paid tier, so the profile's tier gates the status query and a Free user
 * never sends it. Dismissing hides it for this browser session. The native
 * app's web view never shows billing.
 */
export function FailedRenewalBanner({
  onBilling = false,
}: {
  /** Billing reads the same and more, so there the banner waits for that. */
  onBilling?: boolean;
}) {
  const { t } = useTranslations();
  const hidesBilling = useHidesBilling();
  const tier = useRootContext().userProfile?.tier as UserTier | undefined;
  // Read storage only after hydration, so the server and client agree.
  const dismissedEarlier = useSyncExternalStore(
    noSubscription,
    wasDismissed,
    () => false,
  );
  const [dismissedNow, setDismissedNow] = useState(false);
  const dismissed = dismissedEarlier || dismissedNow;
  const skip = hidesBilling || dismissed || !tier || tier === "FREE";
  const { data } = useQuery(GetSubscriptionStatusDocument, {
    skip,
    fetchPolicy: onBilling ? "cache-only" : "cache-first",
  });
  /** Drops a redirect to Stripe that is under way. */
  const stay = useRef<() => void>(null);
  const formatDate = useBillingDateFormat();

  const pastDue = data?.subscriptionStatus.subscriptions.find(
    (subscription) =>
      subscription.status === "past_due" && subscription.nextPaymentAttempt,
  );
  if (skip || !pastDue?.nextPaymentAttempt) return null;
  // Stripe's banner only: a store collects its own payments (ADR 001 D15).
  if (isBilledByStore(data?.subscriptionStatus.billing ?? null)) return null;

  const plan = t(planLabelKey(tier));
  const card = pastDue.paymentMethod
    ? `${pastDue.paymentMethod.brand} •••• ${pastDue.paymentMethod.last4}`
    : t("common.failedRenewalYourCard");

  const dismiss = () => {
    stay.current?.();
    try {
      window.sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Without storage the banner returns on the next page, which is safe.
    }
    setDismissedNow(true);
  };

  const billingPage = (
    <BillingPageButton reloadDocument>
      {t("common.failedRenewalUpdate")}
    </BillingPageButton>
  );

  return (
    <BillingBanner
      testId="failed-renewal-banner"
      message={t("common.failedRenewal", {
        card,
        plan,
        date: formatDate(pastDue.nextPaymentAttempt),
      })}
    >
      <ErrorBoundary fallback={billingPage}>
        <Suspense fallback={billingPage}>
          <UpdateCardButton clientId={pastDue.clientId} stayRef={stay} />
        </Suspense>
      </ErrorBoundary>
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7"
        aria-label={t("common.failedRenewalDismiss")}
        onClick={dismiss}
      >
        <X aria-hidden className="h-4 w-4" />
      </Button>
    </BillingBanner>
  );
}
