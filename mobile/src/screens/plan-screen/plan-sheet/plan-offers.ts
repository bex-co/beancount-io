/**
 * What the plan sheet offers and shows (ADR 001 D14), as plain data so every
 * rule is unit-tested without a store or a server.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
import {
  HOME_STORE,
  type PaidTier,
  type PlanCycle,
  STORE_PLANS,
  type StorePlan,
  type StorePlatform,
  TIER_RANK,
} from "../../../common/store-purchase/store-catalog";
import type { CurrentStorePlan } from "../../../common/store-purchase/purchase-rules";

/** The parts of `subscriptionStatus.billing` the offers depend on. */
export interface OfferBilling {
  stripeRenews: boolean;
  store: {
    provider: string;
    productId: string;
    tier: string | null;
    interval: string | null;
    willRenew: boolean;
    /** As the API sends it: when the store's paid period ends. */
    accessEndsAt?: unknown;
  } | null;
}

/** The parts of `billing` that decide which plans this app may sell. */
interface OfferedBilling {
  stripeRenews: boolean;
  store: Pick<
    NonNullable<OfferBilling["store"]>,
    "provider" | "tier" | "interval" | "willRenew"
  > | null;
}

/** A Stripe subscription from `subscriptionStatus.subscriptions`. */
export interface OfferSubscription {
  status: string;
  cancelAt?: unknown;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: unknown;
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
  billing: OfferedBilling;
  switchOn: boolean;
}): StorePlan[] {
  if (!switchOn || tier === "ENTERPRISE" || billing.stripeRenews) return [];
  const { store } = billing;
  if (store?.provider === HOME_STORE[platform]) {
    const rank = store.tier ? TIER_RANK[store.tier] : undefined;
    // A product outside the catalog has no known place to change from.
    if (!rank) return [];
    return STORE_PLANS.filter(
      (plan) =>
        TIER_RANK[plan.tier] > rank ||
        (plan.tier === store.tier && plan.interval !== store.interval),
    );
  }
  if (store?.willRenew) return [];
  return [...STORE_PLANS];
}

/**
 * Whose plan set a refused limit (ADR 001 D13): the requester's own, for a
 * new ledger and the AI allowance, or the ledger owner's, for its entries.
 */
export type LimitOwner = "REQUESTER" | "LEDGER_OWNER";

/** Whether `username` owns the ledger `owner/name`. */
export function ownsLedger(
  ledgerId: string | null | undefined,
  username: string | null | undefined,
): boolean {
  if (!ledgerId || !username) return false;
  const slash = ledgerId.indexOf("/");
  return slash > 0 && ledgerId.slice(0, slash) === username;
}

/**
 * Whether a refused limit gets the action that opens the plan sheet: only
 * when a purchase in this app would lift it (D14 rule 4). The sheet has to
 * offer a tier above the account's, which it does not while the switch is
 * off, on Enterprise, or while another source renews; another cycle of the
 * same tier lifts nothing. A ledger owner's limit is lifted only by the
 * owner's plan, and the refusal cannot say who asked, so the ledger's
 * `owner/name` is compared with the signed-in username: a collaborator, or
 * an account whose name is not known, is offered nothing.
 */
export function limitOfferShown({
  limitOwner,
  ledgerId,
  username,
  platform,
  tier,
  billing,
  switchOn,
}: {
  limitOwner: LimitOwner;
  ledgerId?: string | null;
  username?: string | null;
  platform: StorePlatform;
  tier: string;
  billing: OfferedBilling;
  switchOn: boolean;
}): boolean {
  if (limitOwner === "LEDGER_OWNER" && !ownsLedger(ledgerId, username)) {
    return false;
  }
  const rank = tier === "FREE" ? 0 : TIER_RANK[tier];
  // A tier outside the ladder has no known plan above it.
  if (rank === undefined) return false;
  return offeredPlans({ platform, tier, billing, switchOn }).some(
    (plan) => TIER_RANK[plan.tier] > rank,
  );
}

/** An API date as milliseconds, or null when it is missing or unreadable. */
function instant(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * The day the account's current plan still runs until when it comes from
 * another source with renewal off, as an ISO instant; null when there is no
 * such plan (D15.4). The App Store and Google Play charge at purchase and
 * Beancount cannot defer that, so a purchase here overlaps it, and the sheet
 * warns first. Such a plan is a Stripe subscription that holds the plan
 * (active, or retrying a payment) and is set to end, or the other app's
 * store plan that will not renew; one already over overlaps nothing. With
 * both, the later end is the one that stays.
 */
export function overlapEndDate({
  platform,
  billing,
  subscriptions,
  now,
}: {
  platform: StorePlatform;
  billing: OfferBilling;
  subscriptions: readonly OfferSubscription[];
  now: Date;
}): string | null {
  const ends: (number | null)[] = subscriptions
    .filter(({ status }) => status === "active" || status === "past_due")
    .map((subscription) =>
      instant(
        subscription.cancelAt ??
          (subscription.cancelAtPeriodEnd
            ? subscription.currentPeriodEnd
            : null),
      ),
    );
  const { store } = billing;
  if (store && store.provider !== HOME_STORE[platform] && !store.willRenew) {
    ends.push(instant(store.accessEndsAt));
  }
  const later = ends.filter(
    (end): end is number => end !== null && end > now.getTime(),
  );
  return later.length ? new Date(Math.max(...later)).toISOString() : null;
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
  /** Each ledger's size limit in KB; absent where the server does not say. */
  maxRepoSizeKb?: number;
}

/** A tier's ledger size limit, from the `PlanSizeLimits` document. */
interface TierSizeLimit {
  tier: string;
  maxRepoSizeKb: number;
}

/**
 * The tiers' quotas with their ledger size limits (w7/m10). The sizes come
 * from their own document, which a server older than the limit rejects; then,
 * or while they are unknown, the quotas stay as they are, and the sheet shows
 * no size row.
 */
export function withSizeLimits(
  quotas: readonly TierQuota[],
  sizes: readonly TierSizeLimit[] | null | undefined,
): TierQuota[] {
  return quotas.map((quota) => {
    const size = sizes?.find(({ tier }) => tier === quota.tier);
    return size ? { ...quota, maxRepoSizeKb: size.maxRepoSizeKb } : quota;
  });
}

interface QuotaRow {
  labelKey: string;
  /** -1 for unlimited. */
  limit: number;
  /** A count, or a size in KB the sheet writes as MB or GB. */
  kind: "count" | "size";
}

/** The pricing page's rows: a translation key and a limit. */
export function quotaRows(quota: TierQuota | undefined): QuotaRow[] {
  if (!quota) return [];
  const count = (labelKey: string, limit: number): QuotaRow => ({
    labelKey,
    limit,
    kind: "count",
  });
  return [
    count("planRowLedgers", quota.maxLedgers),
    count("planRowCollaborators", quota.maxCollaboratorsPerLedger),
    count("planRowEntries", quota.maxDirectives),
    ...(quota.maxRepoSizeKb === undefined
      ? []
      : [
          {
            labelKey: "planRowLedgerSize",
            limit: quota.maxRepoSizeKb,
            kind: "size" as const,
          },
        ]),
    count("planRowAiTokens", quota.aiCfoTokensMax),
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
