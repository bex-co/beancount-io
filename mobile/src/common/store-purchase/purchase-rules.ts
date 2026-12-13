/**
 * How the apps buy and change plans through the stores (ADR 001 D6, D7, D9),
 * as plain data so every rule is unit-tested without a store or a server.
 * `store-purchases.ts` runs them through `expo-iap`'s purchase flow, which
 * finishes a transaction only after the backend's verdict allows it.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
import type {
  PurchaseConfirmation,
  PurchaseFlowStatus,
  RequestPurchaseProps,
  SubscriptionReplacementModeAndroid,
} from "expo-iap";
import {
  type ConfirmStorePurchaseInput,
  StoreProvider,
} from "../../generated-graphql/types";
import { graphQLErrorExtensions } from "../graphql-error-codes";
import {
  type PlanCycle,
  type StorePlan,
  type StorePlatform,
  TIER_RANK,
} from "./store-catalog";

/**
 * The evidence the backend verifies for a purchase: the App Store's signed
 * transaction (its JWS) or Google Play's purchase token, both of which
 * `expo-iap` reports as `purchaseToken`. The client never sends a tier, an
 * expiry or a price (D7).
 */
export function confirmInput(purchase: {
  store: string;
  productId: string;
  purchaseToken?: string | null;
}): ConfirmStorePurchaseInput {
  const token = purchase.purchaseToken;
  if (!token) {
    throw new Error(`Purchase of ${purchase.productId} carries no evidence`);
  }
  if (purchase.store === "apple") {
    return { provider: StoreProvider.AppStore, signedTransaction: token };
  }
  if (purchase.store === "google") {
    return { provider: StoreProvider.GooglePlay, purchaseToken: token };
  }
  throw new Error(
    `Purchase of ${purchase.productId} is from ${purchase.store}`,
  );
}

/**
 * The backend's verdict on a purchase it accepted. Only a purchase that gives
 * the account its plan now lets the app finish it as granted. One that has
 * ended for good (expired, refunded) is settled: the App Store's copy is
 * finished so it stops replaying at every launch. Anything else (a payment
 * Play has not taken, an account hold) waits, and the app confirms it again
 * on a later launch.
 */
export function confirmationOf(purchase: {
  grantsPlan: boolean;
  status: string;
}): PurchaseConfirmation {
  if (purchase.grantsPlan) return { status: "entitled", alreadyGranted: false };
  if (purchase.status === "EXPIRED" || purchase.status === "REVOKED") {
    return { status: "invalid", reason: purchase.status };
  }
  return { status: "verified" };
}

/** A refusal the backend settled for good, and whose account owns the purchase. */
export interface Refusal {
  confirmation: PurchaseConfirmation;
  /** The owning account's masked email, for a purchase owned elsewhere (D9). */
  ownerEmail: string | null;
}

/**
 * The verdict a `confirmStorePurchase` failure carries, or null when it says
 * nothing about the purchase (offline, a server error, a server older than
 * the mutation): the purchase then stays unfinished and is confirmed again on
 * a later launch.
 *
 * - Another Beancount account owns it (D9): that account has the plan, so
 *   the store's transaction may finish; nothing moves to this account.
 * - The store's evidence is not a Beancount plan, or its signature does not
 *   verify: settled, so an App Store transaction stops replaying.
 */
export function refusalOf(error: unknown): Refusal | null {
  for (const extensions of graphQLErrorExtensions(error)) {
    if (
      extensions.code === "CONFLICT" &&
      extensions.reason === "PURCHASE_OWNED_ELSEWHERE"
    ) {
      return {
        confirmation: { status: "ownership_conflict", alreadyGranted: true },
        ownerEmail:
          typeof extensions.ownerEmail === "string"
            ? extensions.ownerEmail
            : null,
      };
    }
    if (extensions.code === "BAD_USER_INPUT") {
      return { confirmation: { status: "invalid" }, ownerEmail: null };
    }
  }
  return null;
}

/**
 * The backend's half of `expo-iap`'s purchase flow: sends the purchase's
 * evidence to `confirmStorePurchase` (`confirm`) and turns the answer into the
 * verdict that decides whether the flow finishes the transaction. A failure
 * that settles nothing rejects, so the flow leaves the transaction unfinished
 * for a later launch. A purchase another account owns records its masked
 * email in `owners`, by purchase id.
 */
export function backendConfirmation(
  confirm: (
    input: ConfirmStorePurchaseInput,
  ) => Promise<{ grantsPlan: boolean; status: string }>,
  owners: Map<string, string | null>,
) {
  return async (purchase: {
    id: string;
    store: string;
    productId: string;
    purchaseToken?: string | null;
  }): Promise<PurchaseConfirmation> => {
    try {
      return confirmationOf(await confirm(confirmInput(purchase)));
    } catch (error) {
      const refusal = refusalOf(error);
      if (!refusal) throw error;
      owners.set(purchase.id, refusal.ownerEmail);
      return refusal.confirmation;
    }
  };
}

/**
 * A plan's place in the one order every store change follows (D6): by tier,
 * then yearly above monthly, as the App Store subscription group ranks them.
 */
function planLevel(tier: string, interval: string): number {
  return (TIER_RANK[tier] ?? 0) * 2 + (interval === "year" ? 1 : 0);
}

/** The store plan a subscriber of this app's store is on, from `billing.store`. */
export interface CurrentStorePlan {
  productId: string;
  tier: string;
  interval: PlanCycle;
}

/**
 * How Google Play replaces a subscription for a plan change (D6). A cycle
 * change within one tier switches base plans of the one subscription, where
 * Play refuses every mode but `without-proration` and `charge-full-price`:
 * the tier stays, and the new cycle's price is charged at the next renewal
 * date, in both directions. Between tiers, a gain applies at once, prorated
 * in price when the billing period stays and in time when it changes; a loss
 * waits for the end of the paid period.
 */
export function replacementMode(
  current: CurrentStorePlan,
  target: StorePlan,
): SubscriptionReplacementModeAndroid {
  if (target.playId === current.productId) return "without-proration";
  if (
    planLevel(target.tier, target.interval) <=
    planLevel(current.tier, current.interval)
  ) {
    return "deferred";
  }
  return target.interval === current.interval
    ? "charge-prorated-price"
    : "with-time-proration";
}

/** The identifiers that make a store purchase name this account (D4). */
export interface PurchaseIdentity {
  appleAppAccountToken: string;
  googleObfuscatedAccountId: string;
}

/** The Google Play subscription a plan change replaces. */
export interface PlayReplacement {
  purchaseToken: string;
  productId: string;
  mode: SubscriptionReplacementModeAndroid;
}

/**
 * The store request that buys a plan (D7). On iOS StoreKit applies a change
 * within the one subscription group itself, so a change is a purchase of the
 * new product. On Android the base plan's offer is bought, and a change names
 * the subscription it replaces and how.
 */
export function purchaseRequest({
  platform,
  plan,
  identity,
  offerToken,
  replacing,
}: {
  platform: StorePlatform;
  plan: StorePlan;
  identity: PurchaseIdentity;
  offerToken: string | null;
  replacing: PlayReplacement | null;
}): RequestPurchaseProps {
  if (platform === "ios") {
    return {
      type: "subs",
      request: {
        apple: {
          sku: plan.appStoreId,
          appAccountToken: identity.appleAppAccountToken,
        },
      },
    };
  }
  if (!offerToken) {
    throw new Error(
      `Google Play returned no offer for ${plan.playId} ${plan.playBasePlan}`,
    );
  }
  return {
    type: "subs",
    request: {
      google: {
        skus: [plan.playId],
        subscriptionOffers: [{ sku: plan.playId, offerToken }],
        obfuscatedAccountId: identity.googleObfuscatedAccountId,
        ...(replacing && {
          purchaseToken: replacing.purchaseToken,
          subscriptionProductReplacementParams: {
            oldProductId: replacing.productId,
            replacementMode: replacing.mode,
          },
        }),
      },
    },
  };
}

/**
 * The Google Play purchase of the subscription the account is billed for, as
 * this device's Play account holds it; undefined when another Google account
 * bought it, and so only that account can change it.
 */
export function heldPlayPurchase<
  P extends {
    store: string;
    productId: string;
    purchaseState: string;
    purchaseToken?: string | null;
  },
>(purchases: readonly P[], productId: string): P | undefined {
  return purchases.find(
    (purchase) =>
      purchase.store === "google" &&
      purchase.productId === productId &&
      purchase.purchaseState === "purchased" &&
      Boolean(purchase.purchaseToken),
  );
}

/**
 * The purchase a store request returned for the product it asked for. Play
 * reports every purchase its update carries, so the one for the product comes
 * first; a deferred change reports the subscription it changes, and so does
 * StoreKit for a change it schedules for the next renewal.
 */
export function requestedPurchase<P extends { productId: string }>(
  result: P | P[] | null | undefined,
  productId: string,
): P | undefined {
  const purchases: P[] = Array.isArray(result)
    ? result
    : result
      ? [result]
      : [];
  return (
    purchases.find((purchase) => purchase.productId === productId) ??
    purchases[0]
  );
}

/** What the plan sheet tells the user after a purchase: a translation key. */
export interface PurchaseNotice {
  key: string;
  type: "success" | "error" | "text";
  params?: Record<string, string>;
  /** The purchase waits on the store: Ask to Buy, or a payment not yet taken. */
  waiting?: boolean;
}

const WAITING: PurchaseNotice = {
  key: "planPurchaseWaiting",
  type: "text",
  waiting: true,
};

/**
 * The notice for a purchase the flow ran through the backend (D7, D9, D15).
 * A purchase that waits on the store grants nothing yet and says so.
 */
export function purchaseNotice(
  status: PurchaseFlowStatus,
  ownerEmail: string | null = null,
): PurchaseNotice {
  switch (status.status) {
    case "entitled":
      return status.changePending
        ? { key: "planChangeScheduled", type: "text" }
        : { key: "planPurchaseDone", type: "success" };
    case "store_pending":
    case "verified":
    case "linked":
      return WAITING;
    case "ownership_conflict":
      return ownerEmail
        ? {
            key: "planPurchaseOwnedElsewhere",
            type: "error",
            params: { email: ownerEmail },
          }
        : { key: "planPurchaseOwnedElsewhereUnnamed", type: "error" };
    case "invalid":
    case "test_account_restricted":
      return { key: "planPurchaseInvalid", type: "error" };
    case "verification_delayed":
    case "failed":
      return { key: "planPurchaseNotConfirmed", type: "error" };
  }
}

/**
 * The notice for an App Store change Apple scheduled for the next renewal
 * (D6), from the backend's verdict on the transaction of the plan that runs
 * until then: null when the backend could not be asked. The plan stays until
 * the renewal, so "Your plan is active." would read as nothing changing.
 */
export function changeAtRenewalNotice(
  confirmation: PurchaseConfirmation | null,
  ownerEmail: string | null = null,
): PurchaseNotice {
  if (!confirmation || confirmation.status === "entitled") {
    return { key: "planChangeAtRenewal", type: "text" };
  }
  return purchaseNotice(confirmation, ownerEmail);
}

/**
 * The notice for a store request that ended before a purchase arrived, from
 * the store's error code; null when the user cancelled, which needs none.
 * Ask to Buy ends the request with `deferred-payment`: the purchase waits for
 * approval and arrives later through the store's listener.
 */
export function requestFailureNotice(
  code: string | null,
): PurchaseNotice | null {
  switch (code) {
    case "user-cancelled":
      return null;
    case "deferred-payment":
    case "pending":
      return WAITING;
    default:
      return { key: "planPurchaseFailed", type: "error" };
  }
}

const RESTORE_FAILED: PurchaseNotice = {
  key: "planRestoreFailed",
  type: "error",
};

/**
 * What Restore Purchases says (D9), from the outcome of re-sending each of the
 * store's current purchases to the backend. A restored plan comes first, then
 * another account's purchase, which names that account; an ended or invalid
 * purchase restores nothing.
 */
export function restoreNotice(
  outcomes: readonly { purchase: { id: string }; status: PurchaseFlowStatus }[],
  owners: ReadonlyMap<string, string | null>,
): PurchaseNotice {
  const first = (...statuses: PurchaseFlowStatus["status"][]) =>
    outcomes.find(({ status }) => statuses.includes(status.status));
  const restored = first("entitled");
  if (restored) return purchaseNotice(restored.status);
  const conflict = first("ownership_conflict");
  if (conflict) {
    return purchaseNotice(
      conflict.status,
      owners.get(conflict.purchase.id) ?? null,
    );
  }
  if (first("store_pending", "verified", "linked")) return WAITING;
  if (first("failed", "verification_delayed")) return RESTORE_FAILED;
  return { key: "planRestoreNothing", type: "text" };
}

/** What a Restore that failed before reaching the backend says, if anything. */
export function restoreFailureNotice(
  code: string | null,
): PurchaseNotice | null {
  return code === "user-cancelled" ? null : RESTORE_FAILED;
}

/** A store or backend failure's code, never its message. */
export function failureCode(error: unknown): string | null {
  const code =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown }).code
      : undefined;
  return typeof code === "string" ? code : null;
}
