import { logger } from "@/shared/logger";
import {
  billingDuplicatesTotal,
  billingRefundsTotal,
  billingSwitchOverlapsTotal,
  storeBillingUnknownProductsTotal,
  storeBillingVerificationFailuresTotal,
} from "@/metrics/metrics-definitions";
import type { AppStoreTransaction } from "../client/app-store-verifier";
import type { GooglePlaySubscription } from "../client/google-play-api";
import {
  StoreEnvironment,
  type StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
} from "../data/store-subscription-model";
import { replacedToken } from "./google-play-state";
import type { BillingSource, StripePlanCounts } from "./plan-billing";
import { grantedTier, renewsFromStore } from "./store-subscription-grant";

// How store billing counts what it sees (ADR 001, Reliability and
// Operations). The metrics themselves are in `@/metrics/metrics-definitions`.

const metricsLogger = logger.child({ module: "store-billing" });

/** Where a purchase or notification was being handled, for the metrics. */
export type Stage = "purchase" | "notification" | "reconciliation";

/** A store purchase just stored, as the purchase metrics need it. */
export interface NewPurchase {
  /**
   * `app` when bought in the Beancount app, which always attaches the
   * account (D7); `store` when bought in the store's own settings.
   */
  surface: "app" | "store";
  /** It replaced another purchase: a Google Play plan change, not a sale. */
  replacesAnother: boolean;
}

export const appStorePurchase = (
  transaction: AppStoreTransaction,
): NewPurchase => ({
  surface: transaction.appAccountToken ? "app" : "store",
  replacesAnother: false,
});

export const playPurchase = (
  subscription: GooglePlaySubscription,
): NewPurchase => ({
  surface: subscription.externalAccountIdentifiers?.obfuscatedExternalAccountId
    ? "app"
    : "store",
  replacesAnother: replacedToken(subscription) !== null,
});

/** The product a Google Play purchase names, for a log line. */
export const playProductId = (subscription: GooglePlaySubscription) =>
  subscription.lineItems?.[0]?.productId ?? null;

/**
 * A product outside the catalog grants nothing (D4): it is counted, and
 * logged as an error so it raises an alert.
 */
export function countUnknownProduct(
  provider: StoreProvider,
  stage: Stage,
  productId: string | null | undefined,
): void {
  storeBillingUnknownProductsTotal.inc({ provider, stage });
  metricsLogger.error("Store purchase names a product outside the catalog", {
    provider,
    stage,
    productId: productId ?? null,
  });
}

export function countVerificationFailure(
  provider: StoreProvider,
  stage: Exclude<Stage, "reconciliation">,
  unavailable: boolean,
): void {
  storeBillingVerificationFailuresTotal.inc({
    provider,
    stage,
    reason: unavailable ? "unavailable" : "rejected",
  });
}

/** A production purchase refunded or revoked, once (D11). */
export function countRefund(
  before: StoreSubscription | null,
  after: StoreSubscription,
): void {
  if (
    after.environment === StoreEnvironment.PRODUCTION &&
    after.status === StoreSubscriptionStatus.REVOKED &&
    before?.status !== StoreSubscriptionStatus.REVOKED
  ) {
    billingRefundsTotal.inc({ source: after.provider });
  }
}

/** An account's billing sources beside a new purchase. */
interface OtherSources {
  renewing: Set<BillingSource>;
  /** Plans that no longer renew but still run. */
  running: Set<BillingSource>;
}

/**
 * The account's other sources: its production store plans but the
 * purchase `excludeId`, and its Stripe plans when known.
 */
export function otherSources(
  stores: StoreSubscription[],
  stripe: StripePlanCounts | null,
  now: Date,
  excludeId?: string,
): OtherSources {
  const others: OtherSources = { renewing: new Set(), running: new Set() };
  for (const row of stores) {
    if (
      row.id === excludeId ||
      row.environment !== StoreEnvironment.PRODUCTION
    ) {
      continue;
    }
    if (renewsFromStore(row)) others.renewing.add(row.provider);
    else if (grantedTier(row, now) !== null) others.running.add(row.provider);
  }
  if (stripe && stripe.renewing > 0) others.renewing.add("STRIPE");
  else if (stripe && stripe.held > 0) others.running.add("STRIPE");
  return others;
}

/**
 * A new purchase beside another source: a duplicate while that one renews
 * (D5), a switch overlap while its plan, no longer renewing, still runs.
 */
export function countOverlaps(
  provider: BillingSource,
  others: OtherSources,
): void {
  for (const other of others.renewing) {
    billingDuplicatesTotal.inc({ provider, other });
  }
  for (const from of others.running) {
    if (!others.renewing.has(from)) {
      billingSwitchOverlapsTotal.inc({ from, to: provider });
    }
  }
}
