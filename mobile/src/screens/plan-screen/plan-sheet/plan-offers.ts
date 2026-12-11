/**
 * What the plan sheet offers and shows (ADR 001 D14), as plain data so every
 * rule is unit-tested without a store or a server.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
import {
  type PaidTier,
  type PlanCycle,
  STORE_PLANS,
  type StorePlan,
  type StorePlatform,
} from "../../../common/store-purchase/store-catalog";
import type { CurrentStorePlan } from "../../../common/store-purchase/purchase-rules";

/** The billing source each app sells through: its home store. */
const HOME_STORE: Record<StorePlatform, string> = {
  ios: "APP_STORE",
  android: "GOOGLE_PLAY",
};

const RANK: Record<string, number> = { PREMIUM: 1, GROWTH: 2, ORGANIZATION: 3 };

/** The parts of `subscriptionStatus.billing` the offers depend on. */
export interface OfferBilling {
  stripeRenews: boolean;
  store: {
    provider: string;
    productId: string;
    tier: string | null;
    interval: string | null;
    willRenew: boolean;
  } | null;
}

/**
 * Whether the server lets this app sell now: its store's switch in the public
 * configuration (`appStorePurchase`, `googlePlayPurchase`). A server that
 * does not report the switch is older than it, and sells nothing.
 */
export function purchaseSwitchOn(
  flags: unknown,
  platform: StorePlatform,
): boolean {
  const key = platform === "ios" ? "appStorePurchase" : "googlePlayPurchase";
  return (
    typeof flags === "object" &&
    flags !== null &&
    (flags as Record<string, unknown>)[key] === true
  );
}

/**
 * The plans this app may sell the account (D5, D14):
 *
 * - nothing while the switch is off, on Enterprise, or while Stripe renews;
 * - to a subscriber of this app's store, the higher tiers and the current
 *   tier's other cycle, which the store applies as a plan change (D6);
 * - nothing while the other app's store renews;
 * - otherwise every plan.
 */
export function offeredPlans({
  platform,
  tier,
  billing,
  switchOn,
}: {
  platform: StorePlatform;
  tier: string;
  billing: OfferBilling;
  switchOn: boolean;
}): StorePlan[] {
  if (!switchOn || tier === "ENTERPRISE" || billing.stripeRenews) return [];
  const { store } = billing;
  if (store?.provider === HOME_STORE[platform]) {
    const rank = store.tier ? RANK[store.tier] : undefined;
    // A product outside the catalog has no known place to change from.
    if (!rank) return [];
    return STORE_PLANS.filter(
      (plan) =>
        RANK[plan.tier] > rank ||
        (plan.tier === store.tier && plan.interval !== store.interval),
    );
  }
  if (store?.willRenew) return [];
  return [...STORE_PLANS];
}

/** A product as `expo-iap` returns it, reduced to what the sheet reads. */
export interface StoreProductLike {
  id: string;
  displayPrice: string;
  subscriptionOffers?:
    | {
        basePlanIdAndroid?: string | null;
        offerTokenAndroid?: string | null;
        displayPrice: string;
        pricingPhasesAndroid?: {
          pricingPhaseList: { formattedPrice: string }[];
        } | null;
      }[]
    | null;
}

/** A plan's base-plan offer on Google Play, or undefined where Play has none. */
function playOffer(plan: StorePlan, products: readonly StoreProductLike[]) {
  // Not sold on Play; without this, null would match an offer with no base plan.
  if (plan.playBasePlan === null) return undefined;
  return products
    .find((p) => p.id === plan.playId)
    ?.subscriptionOffers?.find(
      (candidate) => candidate.basePlanIdAndroid === plan.playBasePlan,
    );
}

/**
 * The price the store shows for a plan, as the store formatted it, or null
 * when the store did not return the plan (an unpriced product, say) or does
 * not sell it. On Android a base plan's last pricing phase is its recurring
 * price, whatever offer phases come before it.
 */
export function storePrice(
  plan: StorePlan,
  products: readonly StoreProductLike[],
  platform: StorePlatform,
): string | null {
  if (platform === "ios") {
    return products.find((p) => p.id === plan.appStoreId)?.displayPrice ?? null;
  }
  const offer = playOffer(plan, products);
  if (!offer) return null;
  const phases = offer.pricingPhasesAndroid?.pricingPhaseList ?? [];
  return phases[phases.length - 1]?.formattedPrice ?? offer.displayPrice;
}

export interface PlanOffer {
  plan: StorePlan;
  price: string;
  /**
   * The token Play Billing buys the base plan with (ADR 001 D7); null on the
   * App Store, which needs none.
   */
  offerToken: string | null;
}

export interface TierOffers {
  tier: PaidTier;
  offers: PlanOffer[];
}

/**
 * The offered plans the store priced, grouped by tier in the pricing page's
 * order. A plan without a store price is never offered: the app shows only
 * prices the store returns (D1).
 */
export function pricedOffers(
  plans: readonly StorePlan[],
  products: readonly StoreProductLike[],
  platform: StorePlatform,
): TierOffers[] {
  const groups: TierOffers[] = [];
  for (const plan of plans) {
    const price = storePrice(plan, products, platform);
    if (!price) continue;
    const offerToken =
      platform === "android"
        ? (playOffer(plan, products)?.offerTokenAndroid ?? null)
        : null;
    const offer = { plan, price, offerToken };
    const group = groups.find((g) => g.tier === plan.tier);
    if (group) group.offers.push(offer);
    else groups.push({ tier: plan.tier, offers: [offer] });
  }
  return groups;
}

export interface TierQuota {
  tier: string;
  maxLedgers: number;
  maxCollaboratorsPerLedger: number;
  maxDirectives: number;
  aiCfoTokensMax: number;
}

/** The pricing page's rows: a translation key and a limit, -1 for unlimited. */
export function quotaRows(
  quota: TierQuota | undefined,
): { labelKey: string; limit: number }[] {
  if (!quota) return [];
  return [
    { labelKey: "planRowLedgers", limit: quota.maxLedgers },
    {
      labelKey: "planRowCollaborators",
      limit: quota.maxCollaboratorsPerLedger,
    },
    { labelKey: "planRowEntries", limit: quota.maxDirectives },
    { labelKey: "planRowAiTokens", limit: quota.aiCfoTokensMax },
  ];
}

export const priceKey = (interval: PlanCycle) =>
  interval === "month" ? "planPricePerMonth" : "planPricePerYear";

/**
 * What a subscriber of this app's store can do with their subscription from
 * the sheet: open the store's management (StoreKit's sheet, Play's page for
 * the product) and, on iOS, request a refund through StoreKit's sheet. A plan
 * billed anywhere else is managed there, so the sheet offers neither.
 */
export function storeActions(
  platform: StorePlatform,
  billing: OfferBilling,
): { manageProductId: string | null; refundProductId: string | null } {
  const { store } = billing;
  const home = store?.provider === HOME_STORE[platform] ? store : null;
  return {
    manageProductId: home?.productId ?? null,
    refundProductId: platform === "ios" ? (home?.productId ?? null) : null,
  };
}

/**
 * The plan this app's store bills the account for, which a purchase changes
 * from (D6); null when the account buys its first plan here. A product
 * outside the catalog has no plan to change from, and the sheet offers none.
 */
export function currentHomePlan(
  platform: StorePlatform,
  billing: OfferBilling,
): CurrentStorePlan | null {
  const { store } = billing;
  if (store?.provider !== HOME_STORE[platform] || !store.tier) return null;
  if (store.interval !== "month" && store.interval !== "year") return null;
  return {
    productId: store.productId,
    tier: store.tier,
    interval: store.interval,
  };
}
