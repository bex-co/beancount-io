import type { SubscriptionStatusQuery } from "@/generated-graphql/graphql";
import { BillingSource } from "../../generated-graphql/types";

const PLAN_KEYS: Readonly<Record<string, string>> = {
  FREE: "planFree",
  PREMIUM: "planPremium",
  GROWTH: "planGrowth",
  ORGANIZATION: "planOrganization",
  ENTERPRISE: "planEnterprise",
};

export const planKey = (tier: string | null | undefined) =>
  (tier && PLAN_KEYS[tier]) ?? PLAN_KEYS.FREE;

const cycleKey = (interval: string | null | undefined) => {
  if (interval === "year") return "planYearly";
  return interval === "month" ? "planMonthly" : null;
};

export type PlanPlatform = "ios" | "android";

export interface PlanCardStatus {
  key: string;
  /**
   * As the API sends it; the screen formats it for the locale. Null for a
   * line that names no date.
   */
  date: unknown;
  /** The plan a scheduled change moves to, as a translation key. */
  planKey?: string;
  /** That plan's cycle, as a translation key, when the change names it. */
  cycleKey?: string;
}

/**
 * What the plan card says (ADR 001 D14). Every line is plain text: the apps
 * carry no link, button, or instruction to buy or manage outside the store.
 */
export interface PlanCard {
  planKey: string;
  cycleKey: string | null;
  status: PlanCardStatus | null;
  sourceKey: string | null;
  /** Set when another platform's device manages this plan. */
  managedOnKey: string | null;
}

/**
 * What a status line's `{{plan}}` reads: "Premium", or "Premium · Monthly" when
 * a Stripe change names its cycle, as the Web's Billing tab does.
 */
export function statusPlan(
  status: PlanCardStatus,
  t: (key: string) => string,
): string | undefined {
  if (!status.planKey) return undefined;
  return [status.planKey, status.cycleKey]
    .flatMap((key) => (key ? [t(key)] : []))
    .join(" · ");
}

type OlderStatusData = SubscriptionStatusQuery["subscriptionStatus"];
type StorePlan = NonNullable<OlderStatusData["billing"]["store"]>;
/**
 * Only `PlanScreen` selects the plan a Stripe change moves to (w23-routine/324);
 * the older documents leave it out.
 */
type StripePlan = OlderStatusData["subscriptions"][number] & {
  scheduledChange?: { tier?: string | null; interval?: string | null } | null;
};
type StatusData = Omit<OlderStatusData, "subscriptions"> & {
  subscriptions: StripePlan[];
};

function storeStatus(store: StorePlan): PlanCardStatus | null {
  const date = store.accessEndsAt;
  if (!date) return null;
  if (!store.willRenew) return { key: "planEndsOn", date };
  if (!store.scheduledChange) return { key: "planRenewsOn", date };
  return {
    key: "planChangesToOn",
    date,
    planKey: planKey(store.scheduledChange.tier),
  };
}

function stripeStatus(plan: StripePlan): PlanCardStatus | null {
  // Stripe is retrying a failed renewal, so no renewal or end date holds yet.
  // The Web's failed-renewal banner says where to fix it; the apps only state
  // it (ADR 001 D15).
  if (plan.status === "past_due") {
    return { key: "planPaymentFailed", date: null };
  }
  if (plan.cancelAt) return { key: "planEndsOn", date: plan.cancelAt };
  if (plan.cancelAtPeriodEnd) {
    return { key: "planEndsOn", date: plan.currentPeriodEnd };
  }
  if (plan.scheduledChange) {
    const { effectiveAt, tier, interval } = plan.scheduledChange;
    // An older server, or a price outside the catalog, names no plan.
    const target = tier ? PLAN_KEYS[tier] : undefined;
    if (!target) return { key: "planChangesOn", date: effectiveAt };
    return {
      key: "planChangesToOn",
      date: effectiveAt,
      planKey: target,
      cycleKey: cycleKey(interval) ?? undefined,
    };
  }
  return { key: "planRenewsOn", date: plan.currentPeriodEnd };
}

/**
 * The Stripe subscription that holds the plan. The list is the account's whole
 * history, newest first, so a canceled one can come before it.
 */
function holdingPlan(subscriptions: StripePlan[]): StripePlan | undefined {
  return (
    subscriptions.find((plan) => plan.status === "active") ??
    subscriptions.find(
      (plan) => plan.status === "past_due" || plan.status === "trialing",
    )
  );
}

function storeCard(
  tier: string,
  store: StorePlan,
  platform: PlanPlatform,
): PlanCard {
  const onAppStore = store.provider === BillingSource.AppStore;
  const home: PlanPlatform = onAppStore ? "ios" : "android";
  return {
    planKey: planKey(store.tier ?? tier),
    cycleKey: cycleKey(store.interval),
    status: storeStatus(store),
    sourceKey: onAppStore ? "planBilledByAppStore" : "planBilledByGooglePlay",
    managedOnKey:
      platform === home
        ? null
        : onAppStore
          ? "planManagedOnIos"
          : "planManagedOnAndroid",
  };
}

export function planCard(
  tier: string,
  data: StatusData,
  platform: PlanPlatform,
): PlanCard {
  const { source, store } = data.billing;
  const billedByStore =
    source === BillingSource.AppStore || source === BillingSource.GooglePlay;
  if (billedByStore && store) return storeCard(tier, store, platform);

  const plain = {
    planKey: planKey(tier),
    cycleKey: null,
    status: null,
    sourceKey: null,
    managedOnKey: null,
  };
  // Enterprise is arranged by hand, so it has nothing here to describe.
  if (source !== BillingSource.Stripe || tier === "ENTERPRISE") return plain;

  const stripe = holdingPlan(data.subscriptions);
  return {
    ...plain,
    cycleKey: cycleKey(stripe?.items[0]?.price.interval),
    status: stripe ? stripeStatus(stripe) : null,
    sourceKey: "planBilledByStripe",
  };
}
