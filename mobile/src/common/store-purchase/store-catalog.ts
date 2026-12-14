/**
 * The five plans both apps sell (ADR 001 D1), in the pricing page's order.
 * Each maps to a tier and a cycle and nothing more: prices come from the
 * store, never from here or from Stripe.
 *
 * Organization yearly is sold only on beancount.io. Its App Store product
 * stays in the subscription group unpriced, and the app never asks StoreKit
 * for it, so pricing it in App Store Connect puts nothing on sale here.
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
];

export const APP_STORE_PRODUCT_IDS = STORE_PLANS.map((p) => p.appStoreId);

export const PLAY_SUBSCRIPTION_IDS = [
  ...new Set(STORE_PLANS.map((p) => p.playId)),
];

/** The Android app, as Google Play identifies it (`app.json`). */
export const PLAY_PACKAGE = "io.beancount.android";
