/**
 * Google Play subscriptions as `purchases.subscriptionsv2.get` returns them.
 *
 * The base fixture is a real response, redacted: a license tester bought
 * Premium monthly in the Android app on Play's internal testing track, then
 * upgraded to Growth monthly, and production read the Growth purchase after
 * acknowledging it (w7/m4). It names the Premium purchase it replaced in
 * `linkedPurchaseToken`, and its line item names that plan in
 * `itemReplacement`. Its purchase tokens, order IDs, account ID, etag and
 * times are dummies: the account ID is the one `inMemoryStoreBilling` gives
 * `usr_alice`, and the times are a start and the five-minute renewal a
 * license tester's monthly plan gets.
 * Every other state is this purchase as Google's lifecycle changes it.
 */
import type { GooglePlaySubscription } from "../google-play-api";
import testPurchase from "./fixtures/google-play-test-purchase.json";

type LineItem = NonNullable<GooglePlaySubscription["lineItems"]>[number];

/** The token Play Billing gave the app for the fixture's purchase. */
export const PLAY_TOKEN = "fixture-play-token.growth-monthly.0002";

/** The token of the Premium purchase the fixture's purchase replaced (D6). */
export const REPLACED_PLAY_TOKEN = testPurchase.linkedPurchaseToken;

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
  /** False for a purchase nobody acknowledged yet; acknowledged as recorded. */
  acknowledged?: boolean;
  /** The Play Billing account ID; null for a purchase that carried none. */
  accountId?: string | null;
  /** Present for a license tester's purchase; null for a real one. */
  testPurchase?: object | null;
  /** The purchase this one replaced; null for a first purchase. */
  linkedPurchaseToken?: string | null;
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
  if (options.acknowledged !== undefined) {
    subscription.acknowledgementState = options.acknowledged
      ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
      : "ACKNOWLEDGEMENT_STATE_PENDING";
  }
  if (options.accountId === null)
    delete subscription.externalAccountIdentifiers;
  else if (options.accountId) {
    subscription.externalAccountIdentifiers = {
      obfuscatedExternalAccountId: options.accountId,
    };
  }
  if (options.testPurchase === null) delete subscription.testPurchase;
  if (options.linkedPurchaseToken !== undefined) {
    // `itemReplacement` describes the recorded replacement only.
    delete item.itemReplacement;
    if (options.linkedPurchaseToken === null) {
      delete subscription.linkedPurchaseToken;
    } else {
      subscription.linkedPurchaseToken = options.linkedPurchaseToken;
    }
  }
  if (options.outOfAppPurchaseContext) {
    subscription.outOfAppPurchaseContext = options.outOfAppPurchaseContext;
  }
  if (subscription.subscriptionState === "SUBSCRIPTION_STATE_PENDING") {
    // Google sets no start time until the signup payment arrives, and a
    // purchase cannot be acknowledged before it.
    delete subscription.startTime;
    subscription.acknowledgementState = "ACKNOWLEDGEMENT_STATE_PENDING";
  }
  return subscription;
}

/**
 * The Premium monthly purchase the fixture's purchase replaced, as Google
 * reports such a purchase when the app confirms it: a first purchase, not
 * yet acknowledged.
 */
export function theReplacedPlaySubscription(
  options: PlayFixtureOptions = {},
): GooglePlaySubscription {
  const { productId, basePlanId } = testPurchase.lineItems[0].itemReplacement;
  return aPlaySubscription({
    productId,
    basePlanId,
    linkedPurchaseToken: null,
    acknowledged: false,
    ...options,
  });
}

/** A minute or an hour after the fixture purchase. */
export const minutesAfterPurchase = (minutes: number) =>
  new Date(PLAY_PURCHASED_AT.getTime() + minutes * 60_000);
