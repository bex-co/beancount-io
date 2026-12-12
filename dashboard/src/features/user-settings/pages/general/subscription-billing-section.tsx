import { Crown } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { Badge } from "@/common/components/ui/badge";
import type { GetSubscriptionStatusQuery } from "@/graphql/definitions";
import { tierInfoByKey } from "@/common/lib/subscription/tier-config";
import type { Translate } from "./plan-change-format";
import { planForPrice } from "./stripe-config";
import { isPendingCancellation } from "./subscription-state";
import { useBillingDateFormat, useMoneyFormat } from "./use-money-format";

type BillingSubscription =
  GetSubscriptionStatusQuery["subscriptionStatus"]["subscriptions"][number];

/** Stripe's subscription statuses, as the billing badge names them. */
const STATUS_LABEL_KEYS: Record<string, string> = {
  active: "userSettings.subscriptionStatus.active",
  trialing: "userSettings.subscriptionStatus.trialing",
  past_due: "userSettings.subscriptionStatus.past_due",
  unpaid: "userSettings.subscriptionStatus.unpaid",
  incomplete: "userSettings.subscriptionStatus.incomplete",
  incomplete_expired: "userSettings.subscriptionStatus.incomplete_expired",
  canceled: "userSettings.subscriptionStatus.canceled",
  paused: "userSettings.subscriptionStatus.paused",
};

const BILLING_ACTION_CLASS =
  "max-sm:h-auto max-sm:min-h-8 max-sm:whitespace-normal max-sm:py-1 max-sm:text-center";

export function BillingSection({
  subscriptions,
  t,
  portalLoading,
  cancelLoading,
  onManageBilling,
  onCancelClick,
  showsPendingEnd = false,
}: {
  subscriptions: BillingSubscription[];
  t: Translate;
  portalLoading: boolean;
  cancelLoading: boolean;
  onManageBilling: (clientId: string) => void;
  onCancelClick: (
    subscription: BillingSubscription,
    opener: HTMLButtonElement,
  ) => void;
  /**
   * No Scheduled panel shows a pending cancellation's end, because a store
   * renews the plan over it (ADR 001 D15): the row names its end itself.
   */
  showsPendingEnd?: boolean;
}) {
  const formatMoney = useMoneyFormat();
  const formatDate = useBillingDateFormat();
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-foreground">
        {t("userSettings.billing")}
      </h3>
      {subscriptions.map((subscription) => {
        const price = subscription.items[0]?.price;
        // The plan in the reader's language, as the plan card names it; a
        // price this app does not sell keeps Stripe's product name.
        const plan = price ? planForPrice(price.id) : null;
        const product = plan
          ? t(tierInfoByKey(plan.tier).labelKey)
          : subscription.items[0]?.product?.name ||
            t("userSettings.unknownPlan");
        // A canceled row has no next charge, so it shows the price it had.
        const charge = subscription.nextChargeAmount ?? price?.amount ?? 0;
        const amount = `${formatMoney(charge, price?.currency)}${t(
          price?.interval === "year"
            ? "userSettings.perYear"
            : "userSettings.perMonth",
        )}`;
        const endDate = subscription.currentPeriodEnd
          ? formatDate(subscription.currentPeriodEnd)
          : "";
        const isCanceled =
          isPendingCancellation(subscription) || !!subscription.canceledAt;
        const pendingEnd =
          showsPendingEnd &&
          subscription.status !== "canceled" &&
          isPendingCancellation(subscription)
            ? (subscription.cancelAt ?? subscription.currentPeriodEnd)
            : null;

        const statusVariant =
          subscription.status === "active"
            ? "outline"
            : subscription.status === "past_due" ||
                subscription.status === "unpaid"
              ? "secondary"
              : "destructive";
        const statusClass =
          subscription.status === "active"
            ? "border-green-500 text-green-700 dark:text-green-400"
            : subscription.status === "past_due" ||
                subscription.status === "unpaid"
              ? "border-yellow-500 text-yellow-700 dark:text-yellow-400"
              : "";

        return (
          <div key={subscription.id} className="space-y-4">
            <div className="flex items-start justify-between gap-4 max-sm:flex-col">
              <div className="space-y-1 flex-1 max-sm:w-full">
                <p className="text-sm font-medium flex items-center gap-2">
                  <Crown className="h-4 w-4 shrink-0 text-yellow-500" />
                  {product}
                </p>
                <p className="text-sm text-muted-foreground">{amount}</p>
                <Badge
                  variant={statusVariant}
                  className={`text-xs ${statusClass}`}
                >
                  {/* A status Stripe adds later still shows, untranslated. */}
                  {STATUS_LABEL_KEYS[subscription.status]
                    ? t(STATUS_LABEL_KEYS[subscription.status])
                    : subscription.status}
                </Badge>
              </div>
              <div className="flex flex-col gap-2 shrink-0 max-sm:w-full">
                <Button
                  variant="outline"
                  size="sm"
                  className={BILLING_ACTION_CLASS}
                  onClick={() => onManageBilling(subscription.clientId)}
                  disabled={portalLoading}
                >
                  {portalLoading
                    ? t("userSettings.opening")
                    : t("userSettings.manageBilling")}
                </Button>
                {!isCanceled && (
                  <Button
                    variant="outline"
                    size="sm"
                    className={`text-destructive hover:text-destructive ${BILLING_ACTION_CLASS}`}
                    onClick={(event) =>
                      onCancelClick(subscription, event.currentTarget)
                    }
                    disabled={cancelLoading}
                  >
                    {t("userSettings.cancelSubscription")}
                  </Button>
                )}
              </div>
            </div>
            {/* A pending cancellation is shown, with Resume, in the
                Scheduled panel, unless a store renews the plan over it. */}
            {pendingEnd && (
              <p className="text-xs text-muted-foreground">
                {t("userSettings.planEndsOn", { date: formatDate(pendingEnd) })}
              </p>
            )}
            {!isCanceled && subscription.currentPeriodEnd && (
              <p className="text-xs text-muted-foreground">
                {t(
                  // A deferred start waits out a store plan (ADR 001 D15).
                  subscription.status === "trialing"
                    ? "userSettings.startsOn"
                    : "userSettings.renewsOn",
                )}{" "}
                <strong>{endDate}</strong>
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
