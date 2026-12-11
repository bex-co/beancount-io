/**
 * The six plans the stores sell (ADR 001 D1), in the pricing page's order:
 * all six on the App Store, five on Google Play. Each maps to a tier and a
 * cycle and nothing more: prices come from the store, never from here or from
 * Stripe.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
export type StorePlatform = "ios" | "android";
export type PaidTier = "PREMIUM" | "GROWTH" | "ORGANIZATION";
export type PlanCycle = "month" | "year";

/** The paid tiers in ascending order, which every plan change follows (D6). */
export const TIER_RANK: Readonly<Record<string, number>> = {
  PREMIUM: 1,
  GROWTH: 2,
  ORGANIZATION: 3,
};

/** The billing source each app sells through: its home store. */
export const HOME_STORE: Record<StorePlatform, "APP_STORE" | "GOOGLE_PLAY"> = {
  ios: "APP_STORE",
  android: "GOOGLE_PLAY",
};

export interface StorePlan {
  tier: PaidTier;
  interval: PlanCycle;
  /** The App Store product. */
  appStoreId: string;
  /** The Google Play subscription, one per tier... */
  playId: string;
  /** ...and its base plan, one per cycle, or null where Play does not sell it. */
  playBasePlan: string | null;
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
  // Above Play's $999.99 ceiling, so the Android app does not sell it (D1).
  { ...plan("ORGANIZATION", "year"), playBasePlan: null },
];

export const APP_STORE_PRODUCT_IDS = STORE_PLANS.map((p) => p.appStoreId);

export const PLAY_SUBSCRIPTION_IDS = [
  ...new Set(STORE_PLANS.map((p) => p.playId)),
];

/** The Android app, as Google Play identifies it (`app.json`). */
export const PLAY_PACKAGE = "io.beancount.android";
