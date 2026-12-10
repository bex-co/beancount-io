import type { GooglePlaySubscription } from "../client/google-play-api";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
  type UpsertStoreSubscriptionInput,
} from "../data/store-subscription-model";
import { storePlan } from "./store-catalog";
import { RENEWING_STATUSES } from "./store-subscription-grant";

/** Google's `subscriptionState`, as `purchases.subscriptionsv2` reports it. */
const PlayState = {
  PENDING: "SUBSCRIPTION_STATE_PENDING",
  ACTIVE: "SUBSCRIPTION_STATE_ACTIVE",
  PAUSED: "SUBSCRIPTION_STATE_PAUSED",
  IN_GRACE_PERIOD: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
  ON_HOLD: "SUBSCRIPTION_STATE_ON_HOLD",
  CANCELED: "SUBSCRIPTION_STATE_CANCELED",
  EXPIRED: "SUBSCRIPTION_STATE_EXPIRED",
  PENDING_PURCHASE_CANCELED: "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED",
} as const;

export const ACKNOWLEDGEMENT_PENDING = "ACKNOWLEDGEMENT_STATE_PENDING";
const ACKNOWLEDGED = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";

const PLAY_STATES: Readonly<Record<string, StoreSubscriptionStatus>> = {
  // Awaiting the signup payment: nothing is granted yet (D7).
  [PlayState.PENDING]: StoreSubscriptionStatus.PENDING,
  [PlayState.ACTIVE]: StoreSubscriptionStatus.ACTIVE,
  [PlayState.IN_GRACE_PERIOD]: StoreSubscriptionStatus.GRACE,
  // Account hold, and a pause, which is off but maps to hold if one appears
  // anyway (D9): both stop access until Google collects the payment.
  [PlayState.ON_HOLD]: StoreSubscriptionStatus.ON_HOLD,
  [PlayState.PAUSED]: StoreSubscriptionStatus.ON_HOLD,
  // Renewal is off, and access lasts until the line item expires.
  [PlayState.CANCELED]: StoreSubscriptionStatus.ACTIVE,
  [PlayState.EXPIRED]: StoreSubscriptionStatus.EXPIRED,
  // A pending purchase that never completed granted nothing.
  [PlayState.PENDING_PURCHASE_CANCELED]: StoreSubscriptionStatus.EXPIRED,
};

/** What Google says about one subscription, read with its purchase token. */
export interface GooglePlayReading {
  purchaseToken: string;
  subscription: GooglePlaySubscription;
  /**
   * When Google took the subscription back before it expired (D11), from
   * `confirmedRevocation` or as already stored. Null otherwise.
   */
  revokedAt: Date | null;
}

/** A Google Play subscription row before it is given an owner. */
export type GooglePlayState = Omit<UpsertStoreSubscriptionInput, "userId">;

type LineItem = NonNullable<GooglePlaySubscription["lineItems"]>[number];

const date = (time: string | null | undefined) =>
  time ? new Date(time) : null;

/**
 * The line item that sells a Beancount plan: the catalog's subscription and
 * base plan, the one lasting longest when there are several.
 */
function planItem(subscription: GooglePlaySubscription) {
  let chosen: {
    item: LineItem;
    plan: NonNullable<ReturnType<typeof storePlan>>;
  } | null = null;
  for (const item of subscription.lineItems ?? []) {
    if (!item.productId) continue;
    const plan = storePlan(
      StoreProvider.GOOGLE_PLAY,
      item.productId,
      item.offerDetails?.basePlanId ?? null,
    );
    if (!plan) continue;
    const ends = date(item.expiryTime)?.getTime() ?? 0;
    if (!chosen || ends > (date(chosen.item.expiryTime)?.getTime() ?? 0)) {
      chosen = { item, plan };
    }
  }
  return chosen;
}

/** A license tester's purchase is test evidence, kept apart (D8). */
export const playEnvironment = (subscription: GooglePlaySubscription) =>
  subscription.testPurchase
    ? StoreEnvironment.SANDBOX
    : StoreEnvironment.PRODUCTION;

/**
 * The purchase a completed one replaced through Play Billing's replacement
 * (D6), or null. A pending purchase, or one whose payment never came, has
 * replaced nothing yet: the old subscription is still the one that counts.
 */
export function replacedToken(
  subscription: GooglePlaySubscription,
): string | null {
  const { linkedPurchaseToken, subscriptionState } = subscription;
  if (
    subscriptionState === PlayState.PENDING ||
    subscriptionState === PlayState.PENDING_PURCHASE_CANCELED
  ) {
    return null;
  }
  return linkedPurchaseToken || null;
}

/** Google's states in which an auto-renewing plan can still bill. */
const BILLABLE_STATES: ReadonlySet<string> = new Set([
  PlayState.ACTIVE,
  PlayState.IN_GRACE_PERIOD,
  PlayState.ON_HOLD,
  PlayState.PAUSED,
]);

/** Whether Google will bill the subscription again unless it is cancelled. */
export const stillRenews = (subscription: GooglePlaySubscription) =>
  BILLABLE_STATES.has(subscription.subscriptionState ?? "") &&
  (subscription.lineItems ?? []).some(
    (item) => item.autoRenewingPlan?.autoRenewEnabled === true,
  );

/**
 * When a revocation or voided purchase that Google reported at `reportedAt`
 * took the subscription back (D11), or null when the re-read shows Google
 * still grants it, as after a refund of one renewal that kept the plan. A
 * notification alone never revokes anything.
 */
export function confirmedRevocation(
  subscription: GooglePlaySubscription,
  reportedAt: Date,
  now: Date,
): Date | null {
  if (subscription.subscriptionState !== PlayState.EXPIRED) return null;
  return reportedAt < now ? reportedAt : now;
}

/**
 * The normalized row for a Google Play subscription (ADR 001 D4, D7, D9,
 * D11), or null for a purchase that sells no Beancount plan.
 *
 * Google's re-read is the only source: a pending purchase grants nothing,
 * account hold and a pause stop access, a cancelled subscription keeps it
 * until it expires, and a revocation the re-read confirmed ends it at its
 * time and for good.
 */
export function googlePlayState(
  reading: GooglePlayReading,
  now: Date,
): GooglePlayState | null {
  const { subscription, purchaseToken, revokedAt } = reading;
  const chosen = planItem(subscription);
  if (!chosen) return null;
  const { item, plan } = chosen;
  const providerStatus = subscription.subscriptionState ?? "UNSPECIFIED";
  const expiresAt = date(item.expiryTime);

  let status = PLAY_STATES[providerStatus] ?? StoreSubscriptionStatus.UNKNOWN;
  if (
    status === StoreSubscriptionStatus.ACTIVE &&
    (expiresAt === null || now >= expiresAt)
  ) {
    status = StoreSubscriptionStatus.EXPIRED;
  }
  if (revokedAt) status = StoreSubscriptionStatus.REVOKED;

  const willRenew =
    RENEWING_STATUSES.has(status) &&
    item.autoRenewingPlan?.autoRenewEnabled === true;
  const nextProduct = item.deferredItemReplacement?.productId;

  return {
    provider: StoreProvider.GOOGLE_PLAY,
    environment: playEnvironment(subscription),
    externalId: purchaseToken,
    replacedById: null,
    productId: item.productId as string,
    basePlanId: item.offerDetails?.basePlanId ?? null,
    tier: plan.tier,
    cycle: plan.interval,
    providerStatus,
    status,
    accessEndsAt:
      revokedAt ??
      (status === StoreSubscriptionStatus.PENDING ? null : expiresAt),
    willRenew,
    pendingProductId:
      willRenew && nextProduct && nextProduct !== item.productId
        ? nextProduct
        : null,
    // When Google already counts it acknowledged; the model keeps the first.
    acknowledgedAt:
      subscription.acknowledgementState === ACKNOWLEDGED ? now : null,
    revokedAt,
    // Each read is Google's current word, so a later read is newer state.
    providerUpdatedAt: now,
    lastVerifiedAt: now,
  };
}
