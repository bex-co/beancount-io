/**
 * Google Play subscriptions as `purchases.subscriptionsv2.get` returns them.
 *
 * The base fixture is a license tester's Premium monthly purchase in the shape
 * Google documents (developer.android.com/google/play/billing/lifecycle/
 * subscriptions), with the five-minute renewal license testers get. It is
 * built from that documentation, not recorded: no real test purchase exists
 * until the Android purchase flow ships (w7/m8). Its account ID is the one
 * `inMemoryStoreBilling` gives `usr_alice`; the order ID and etag are dummies.
 * Every other state is this purchase as Google's lifecycle changes it.
 */
import type { GooglePlaySubscription } from "../google-play-api";
import testPurchase from "./fixtures/google-play-test-purchase.json";

type LineItem = NonNullable<GooglePlaySubscription["lineItems"]>[number];

/** The token Play Billing gave the app for the fixture's purchase. */
export const PLAY_TOKEN = "fixture-play-token.premium-monthly.0001";

/** When the fixture was bought, and when its first renewal falls due. */
const PLAY_PURCHASED_AT = new Date(testPurchase.startTime);
export const PLAY_RENEWS_AT = new Date(testPurchase.lineItems[0].expiryTime);

export interface PlayFixtureOptions {
  /** Google's `subscriptionState`; ACTIVE by default. */
  state?: string;
  productId?: string;
  basePlanId?: string;
  expiryTime?: string;
  /** Renewal turned off: Google's CANCELED state. */
  cancelled?: boolean;
  acknowledged?: boolean;
  /** The Play Billing account ID; null for a purchase that carried none. */
  accountId?: string | null;
  /** Present for a license tester's purchase; null for a real one. */
  testPurchase?: object | null;
  linkedPurchaseToken?: string;
  /** A deferred plan change to this subscription at the next renewal. */
  deferredProductId?: string;
  outOfAppPurchaseContext?: GooglePlaySubscription["outOfAppPurchaseContext"];
}

/** The fixture purchase, as Google would report it in another state. */
export function aPlaySubscription(
  options: PlayFixtureOptions = {},
): GooglePlaySubscription {
  const base = structuredClone(testPurchase) as GooglePlaySubscription;
  const item = base.lineItems?.[0] as LineItem;
  if (options.productId) item.productId = options.productId;
  if (options.basePlanId)
    item.offerDetails = { basePlanId: options.basePlanId };
  if (options.expiryTime) item.expiryTime = options.expiryTime;
  if (options.cancelled) {
    item.autoRenewingPlan = {
      ...item.autoRenewingPlan,
      autoRenewEnabled: false,
    };
  }
  if (options.deferredProductId) {
    item.deferredItemReplacement = { productId: options.deferredProductId };
  }

  const subscription: GooglePlaySubscription = {
    ...base,
    subscriptionState:
      options.state ??
      (options.cancelled
        ? "SUBSCRIPTION_STATE_CANCELED"
        : base.subscriptionState),
  };
  if (options.acknowledged) {
    subscription.acknowledgementState = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
  }
  if (options.accountId === null)
    delete subscription.externalAccountIdentifiers;
  else if (options.accountId) {
    subscription.externalAccountIdentifiers = {
      obfuscatedExternalAccountId: options.accountId,
    };
  }
  if (options.testPurchase === null) delete subscription.testPurchase;
  if (options.linkedPurchaseToken) {
    subscription.linkedPurchaseToken = options.linkedPurchaseToken;
  }
  if (options.outOfAppPurchaseContext) {
    subscription.outOfAppPurchaseContext = options.outOfAppPurchaseContext;
  }
  if (subscription.subscriptionState === "SUBSCRIPTION_STATE_PENDING") {
    // Google sets no start time until the signup payment arrives.
    delete subscription.startTime;
  }
  return subscription;
}

/** A minute or an hour after the fixture purchase. */
export const minutesAfterPurchase = (minutes: number) =>
  new Date(PLAY_PURCHASED_AT.getTime() + minutes * 60_000);
