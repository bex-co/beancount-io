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

/** Apple's subscription status, as its API and notifications report it. */
const APPLE_STATUSES: Readonly<Record<number, StoreSubscriptionStatus>> = {
  1: StoreSubscriptionStatus.ACTIVE,
  2: StoreSubscriptionStatus.EXPIRED,
  // Billing retry after the grace period: Apple keeps trying the payment,
  // but the plan's access has stopped.
  3: StoreSubscriptionStatus.ON_HOLD,
  4: StoreSubscriptionStatus.GRACE,
  5: StoreSubscriptionStatus.REVOKED,
};

/** Statuses under which Apple will bill the subscription again. */
const BILLABLE: ReadonlySet<StoreSubscriptionStatus> = new Set([
  StoreSubscriptionStatus.ACTIVE,
  StoreSubscriptionStatus.GRACE,
  StoreSubscriptionStatus.ON_HOLD,
]);

/** What Apple says about one subscription, every part of it verified. */
export interface AppStoreReading {
  environment: StoreEnvironment;
  transaction: AppStoreTransaction;
  renewal: AppStoreRenewalInfo | null;
  /** Apple's status (1 to 5); null when all there is is a transaction. */
  status: number | null;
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
 * The normalized row for an App Store subscription (ADR 001 D4, D11).
 *
 * A product outside the catalog fails closed as UNKNOWN. A refund or
 * revocation ends access at its verified time. Without Apple's status, a lone
 * transaction is active until it expires and is taken to renew, as a new
 * subscription does, until a notification or a re-read says otherwise.
 */
export function appStoreState(
  reading: AppStoreReading,
  now: Date,
): AppStoreState {
  const { environment, transaction, renewal } = reading;
  const productId = transaction.productId ?? "";
  const plan = storePlan(StoreProvider.APP_STORE, productId);
  const expiresAt = date(transaction.expiresDate);
  const revokedAt = date(transaction.revocationDate);
  const status = plan
    ? normalizedStatus(reading, expiresAt, now)
    : StoreSubscriptionStatus.UNKNOWN;

  const willRenew =
    BILLABLE.has(status) && (renewal ? renewal.autoRenewStatus === 1 : true);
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
    externalId: transaction.originalTransactionId ?? "",
    replacedById: null,
    productId,
    basePlanId: null,
    tier: plan?.tier ?? null,
    cycle: plan?.interval ?? null,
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
