/**
 * The six store products that sell a Beancount plan (ADR 001 D1), in the
 * pricing page's order. Each maps to a tier and a cycle and nothing more:
 * prices come from the store, never from here or from Stripe.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
export type PaidTier = "PREMIUM" | "GROWTH" | "ORGANIZATION";
export type PlanCycle = "month" | "year";

export interface StorePlan {
  tier: PaidTier;
  interval: PlanCycle;
  /** The App Store product. */
  appStoreId: string;
  /** The Google Play subscription, one per tier... */
  playId: string;
  /** ...and its base plan, one per cycle. */
  playBasePlan: string;
}

const plan = (tier: PaidTier, interval: PlanCycle): StorePlan => {
  const name = tier.toLowerCase();
  const cycle = interval === "month" ? "monthly" : "yearly";
  return {
    tier,
    interval,
    appStoreId: `io.beancount.${name}.${cycle}`,
    playId: name,
    playBasePlan: cycle,
  };
};

export const STORE_PLANS: readonly StorePlan[] = [
  plan("PREMIUM", "month"),
  plan("PREMIUM", "year"),
  plan("GROWTH", "month"),
  plan("GROWTH", "year"),
  plan("ORGANIZATION", "month"),
  plan("ORGANIZATION", "year"),
];

export const APP_STORE_PRODUCT_IDS = STORE_PLANS.map((p) => p.appStoreId);

export const PLAY_SUBSCRIPTION_IDS = [
  ...new Set(STORE_PLANS.map((p) => p.playId)),
];

/** The Android app, as Google Play identifies it (`app.json`). */
export const PLAY_PACKAGE = "io.beancount.android";
