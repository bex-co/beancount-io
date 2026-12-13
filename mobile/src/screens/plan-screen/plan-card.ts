import type { SubscriptionStatusQuery } from "@/generated-graphql/graphql";
import type { StorePlatform } from "@/common/store-purchase/store-catalog";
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

export type PlanPlatform = StorePlatform;

const MANAGED_ON: Readonly<Record<PlanPlatform, string>> = {
  ios: "planManagedOnIos",
  android: "planManagedOnAndroid",
};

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
 * a change names its cycle, as the Web's Billing tab does.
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

/**
 * The plan a scheduled store change moves to, with its cycle, as only
 * `PlanStoreBillingChange` reads it (w7/m9/t014).
 */
export interface StoreChange {
  tier: string;
  interval: string;
}

function storeStatus(
  store: StorePlan,
  change: StoreChange | null,
): PlanCardStatus | null {
  const date = store.accessEndsAt;
  if (!date) return null;
  if (!store.willRenew) return { key: "planEndsOn", date };
  const scheduled = store.scheduledChange;
  if (!scheduled) return { key: "planRenewsOn", date };
  // An App Store cycle change keeps the tier, so only the cycle tells it
  // apart. A server that rejects the change's document names the tier alone.
  const cycle = change?.tier === scheduled.tier && cycleKey(change.interval);
  return {
    key: "planChangesToOn",
    date,
    planKey: planKey(scheduled.tier),
    ...(cycle && { cycleKey: cycle }),
  };
}

/**
 * A Stripe plan bought while a store plan runs out starts when that plan ends
 * (ADR 001 D15), in the Web's words. Without the store's date, Stripe's period
 * end during the wait is the start.
 */
function deferredStart(
  plan: StripePlan,
  store: StorePlan | null | undefined,
): PlanCardStatus {
  if (!store?.accessEndsAt) {
    return { key: "planStartsOn", date: plan.currentPeriodEnd };
  }
  return {
    key:
      store.provider === BillingSource.GooglePlay
        ? "planDeferredStartGooglePlay"
        : "planDeferredStartAppStore",
    date: store.accessEndsAt,
  };
}

function stripeStatus(
  plan: StripePlan,
  store: StorePlan | null | undefined,
): PlanCardStatus | null {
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
  // There are no trials (ADR 001): a trial only holds back a plan's start.
  if (plan.status === "trialing") return deferredStart(plan, store);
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
  change: StoreChange | null,
): PlanCard {
  const onAppStore = store.provider === BillingSource.AppStore;
  const home: PlanPlatform = onAppStore ? "ios" : "android";
  return {
    planKey: planKey(store.tier ?? tier),
    cycleKey: cycleKey(store.interval),
    status: storeStatus(store, change),
    sourceKey: onAppStore ? "planBilledByAppStore" : "planBilledByGooglePlay",
    managedOnKey: platform === home ? null : MANAGED_ON[home],
  };
}

/**
 * The plan alone: the tier the account has, with no source to describe. While
 * two sources bill the account (D5), that tier is the highest either grants,
 * no one source's cycle or dates describe it, and the banner names both.
 */
export const tierOnlyCard = (tier: string): PlanCard => ({
  planKey: planKey(tier),
  cycleKey: null,
  status: null,
  sourceKey: null,
  managedOnKey: null,
});

export function planCard(
  tier: string,
  data: StatusData,
  platform: PlanPlatform,
  storeChange: StoreChange | null = null,
): PlanCard {
  const { source, store } = data.billing;
  const billedByStore =
    source === BillingSource.AppStore || source === BillingSource.GooglePlay;
  if (billedByStore && store) {
    return storeCard(tier, store, platform, storeChange);
  }

  const plain = tierOnlyCard(tier);
  // Enterprise is arranged by hand, so it has nothing here to describe.
  if (source !== BillingSource.Stripe || tier === "ENTERPRISE") return plain;

  const stripe = holdingPlan(data.subscriptions);
  // A plan waiting to start is not the one the account has yet, so its cycle
  // is not this plan's, as on the Web.
  const waiting = stripe?.status === "trialing";
  return {
    ...plain,
    cycleKey: waiting ? null : cycleKey(stripe?.items[0]?.price.interval),
    status: stripe ? stripeStatus(stripe, store) : null,
    sourceKey: "planBilledByStripe",
  };
}
