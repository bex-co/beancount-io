import { AutoRenewStatus, Status } from "@apple/app-store-server-library";
import type {
  AppStoreRenewalInfo,
  AppStoreTransaction,
} from "../client/app-store-verifier";
import {
  type StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
  type UpsertStoreSubscriptionInput,
} from "../data/store-subscription-model";
import { storePlan } from "./store-catalog";
import { RENEWING_STATUSES } from "./store-subscription-grant";

/** Apple's subscription status, as its API and notifications report it. */
const APPLE_STATUSES: Readonly<Record<number, StoreSubscriptionStatus>> = {
  [Status.ACTIVE]: StoreSubscriptionStatus.ACTIVE,
  [Status.EXPIRED]: StoreSubscriptionStatus.EXPIRED,
  // Billing retry after the grace period: Apple keeps trying the payment,
  // but the plan's access has stopped.
  [Status.BILLING_RETRY]: StoreSubscriptionStatus.ON_HOLD,
  [Status.BILLING_GRACE_PERIOD]: StoreSubscriptionStatus.GRACE,
  [Status.REVOKED]: StoreSubscriptionStatus.REVOKED,
};

/** What Apple says about one subscription, every part of it verified. */
export interface AppStoreReading {
  environment: StoreEnvironment;
  transaction: AppStoreTransaction;
  renewal: AppStoreRenewalInfo | null;
  /** Null when all there is is a transaction. */
  status: Status | null;
}

/** A subscription row before it is given an owner. */
export type AppStoreState = Omit<UpsertStoreSubscriptionInput, "userId">;

const date = (millis: number | undefined) =>
  millis === undefined ? null : new Date(millis);

function normalizedStatus(
  reading: AppStoreReading,
  expiresAt: Date | null,
  now: Date,
): StoreSubscriptionStatus {
  if (reading.transaction.revocationDate !== undefined) {
    return StoreSubscriptionStatus.REVOKED;
  }
  if (reading.status !== null) {
    return APPLE_STATUSES[reading.status] ?? StoreSubscriptionStatus.UNKNOWN;
  }
  return expiresAt !== null && now < expiresAt
    ? StoreSubscriptionStatus.ACTIVE
    : StoreSubscriptionStatus.EXPIRED;
}

/**
 * The normalized row for an App Store subscription (ADR 001 D4, D11), or null
 * for a purchase that sells no Beancount plan.
 *
 * A refund or revocation ends access at its verified time. Without Apple's
 * status, a lone transaction is active until it expires and is taken to
 * renew, as a new subscription does, until a notification or a re-read says
 * otherwise.
 */
export function appStoreState(
  reading: AppStoreReading,
  now: Date,
): AppStoreState | null {
  const { environment, transaction, renewal } = reading;
  const { productId, originalTransactionId } = transaction;
  if (!productId || !originalTransactionId) return null;
  const plan = storePlan(StoreProvider.APP_STORE, productId);
  if (!plan) return null;
  const expiresAt = date(transaction.expiresDate);
  const revokedAt = date(transaction.revocationDate);
  const status = normalizedStatus(reading, expiresAt, now);

  const willRenew =
    RENEWING_STATUSES.has(status) &&
    (!renewal || renewal.autoRenewStatus === AutoRenewStatus.ON);
  const nextProduct = renewal?.autoRenewProductId;
  const accessEndsAt =
    status === StoreSubscriptionStatus.REVOKED
      ? revokedAt
      : status === StoreSubscriptionStatus.GRACE
        ? (date(renewal?.gracePeriodExpiresDate) ?? expiresAt)
        : expiresAt;

  return {
    provider: StoreProvider.APP_STORE,
    environment,
    externalId: originalTransactionId,
    replacedById: null,
    productId,
    basePlanId: null,
    tier: plan.tier,
    cycle: plan.interval,
    providerStatus:
      reading.status === null ? "transaction" : String(reading.status),
    status,
    accessEndsAt,
    willRenew,
    pendingProductId:
      willRenew && nextProduct && nextProduct !== productId
        ? nextProduct
        : null,
    acknowledgedAt: null,
    revokedAt,
    // Apple's signing time orders the readings: an older one never
    // overwrites a newer one.
    providerUpdatedAt: new Date(
      Math.max(transaction.signedDate ?? 0, renewal?.signedDate ?? 0),
    ),
    lastVerifiedAt: now,
  };
}
