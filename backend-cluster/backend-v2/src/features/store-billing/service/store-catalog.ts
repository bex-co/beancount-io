/**
 * The store products that sell a Beancount plan (ADR 001 D1).
 *
 * Each store is a merchant of record, so this maps a product to the tier and
 * cycle it grants and nothing more: prices, currencies and offers come from
 * the store at purchase time.
 */

import {
  type BillingInterval,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import { StoreProvider } from "../data/store-subscription-model";

/** The Android app, as Google Play identifies it. */
export const GOOGLE_PLAY_PACKAGE = "io.beancount.android";

/** The iOS app, as the App Store identifies it. */
export const APP_STORE_BUNDLE_ID = "io.beancount.ios";

/** The iOS app's Apple ID, which production App Store data carries. */
export const APP_STORE_APP_APPLE_ID = 1527950512;

/** Each store as a sentence names it. */
export const STORE_NAMES: Record<StoreProvider, string> = {
  [StoreProvider.APP_STORE]: "the App Store",
  [StoreProvider.GOOGLE_PLAY]: "Google Play",
};

export interface StorePlan {
  tier: SubscriptionTier;
  interval: BillingInterval;
}

/**
 * The App Store products the iOS app sells, the same five plans as the
 * Android app (D1). They sit in one subscription group, whose levels (D6) are
 * set in App Store Connect, not here.
 */
const APP_STORE_PRODUCTS: Readonly<Record<string, StorePlan>> = {
  "io.beancount.premium.monthly": {
    tier: SubscriptionTier.PREMIUM,
    interval: "month",
  },
  "io.beancount.premium.yearly": {
    tier: SubscriptionTier.PREMIUM,
    interval: "year",
  },
  "io.beancount.growth.monthly": {
    tier: SubscriptionTier.GROWTH,
    interval: "month",
  },
  "io.beancount.growth.yearly": {
    tier: SubscriptionTier.GROWTH,
    interval: "year",
  },
  "io.beancount.organization.monthly": {
    tier: SubscriptionTier.ORGANIZATION,
    interval: "month",
  },
  /**
   * Not sold: Organization yearly is web-only (D1). The product stays in the
   * group, unpriced, and the app no longer asks StoreKit for it (w7/014). It
   * is still mapped, so a purchase of it, should the App Store ever make one,
   * grants its plan rather than nothing.
   */
  "io.beancount.organization.yearly": {
    tier: SubscriptionTier.ORGANIZATION,
    interval: "year",
  },
};

/**
 * Google Play sells one subscription per tier, with a base plan per billing
 * cycle. Organization has no `yearly` base plan: its Web price is above Play's
 * $999.99 ceiling, so the Android app does not sell it (D1).
 */
const GOOGLE_PLAY_BASE_PLANS: Readonly<
  Record<string, Readonly<Record<string, StorePlan>>>
> = {
  premium: {
    monthly: { tier: SubscriptionTier.PREMIUM, interval: "month" },
    yearly: { tier: SubscriptionTier.PREMIUM, interval: "year" },
  },
  growth: {
    monthly: { tier: SubscriptionTier.GROWTH, interval: "month" },
    yearly: { tier: SubscriptionTier.GROWTH, interval: "year" },
  },
  organization: {
    monthly: { tier: SubscriptionTier.ORGANIZATION, interval: "month" },
  },
};

function lookup<T>(table: Readonly<Record<string, T>>, key: string | null) {
  return key !== null && Object.hasOwn(table, key) ? table[key] : null;
}

/**
 * The plan a store product grants, or null for anything not in the catalog.
 * Null fails closed: the caller records the row as UNKNOWN and grants nothing.
 */
export function storePlan(
  provider: StoreProvider,
  productId: string,
  basePlanId: string | null = null,
): StorePlan | null {
  if (provider === StoreProvider.APP_STORE) {
    // App Store products carry their cycle; a base plan never applies.
    return basePlanId === null ? lookup(APP_STORE_PRODUCTS, productId) : null;
  }
  const basePlans = lookup(GOOGLE_PLAY_BASE_PLANS, productId);
  return basePlans && lookup(basePlans, basePlanId);
}
