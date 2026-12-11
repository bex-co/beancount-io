import type {
  ReconciliationScope,
  StoreSubscription,
  UpsertStoreSubscriptionInput,
} from "../data/store-subscription-model";

// What a reconciliation re-reads, and how it tells a stale row (ADR 001 D12).

/** Who asked for a reconciliation: the hourly or daily job, or support. */
export type ReconciliationRun = "hourly" | "daily" | "support";

/** What a reconciliation did with each row it re-read. */
export interface ReconciliationSummary {
  /** The store said what the row already held. */
  confirmed: number;
  /** The row was rewritten to what the store said. */
  corrected: number;
  /** The store no longer knows the purchase. */
  gone: number;
  /** This server has no credentials to read that store. */
  skipped: number;
  failed: number;
}

export type ReconciliationOutcome = keyof ReconciliationSummary;

export const noReconciliation = (): ReconciliationSummary => ({
  confirmed: 0,
  corrected: 0,
  gone: 0,
  skipped: 0,
  failed: 0,
});

/** How many rows a reconciliation reads at a time. */
export const RECONCILIATION_PAGE = 100;

const HOUR_MS = 60 * 60 * 1000;
/**
 * The hourly run re-reads rows written within this long: an hour since the
 * last run, and another for a run that was missed or overran.
 */
const CHANGED_WINDOW_MS = 2 * HOUR_MS;
/**
 * And rows whose access ends within this long either side of now: a renewal
 * about to happen, or one that should have happened and was not heard of.
 */
const ENDING_WINDOW_MS = 48 * HOUR_MS;

/** The rows a run re-reads at `now`. */
export function scopeOf(
  run: "hourly" | "daily",
  now: Date,
): ReconciliationScope {
  if (run === "daily") return { kind: "active" };
  const at = now.getTime();
  return {
    kind: "due",
    changedSince: new Date(at - CHANGED_WINDOW_MS),
    endsFrom: new Date(at - ENDING_WINDOW_MS),
    endsTo: new Date(at + ENDING_WINDOW_MS),
  };
}

const time = (date: Date | null) => date?.getTime() ?? null;

/**
 * Whether a fresh reading says what the row already holds. Only the read
 * times differ between two readings of an unchanged purchase; an
 * acknowledgement already stored stands.
 */
export function sameState(
  row: StoreSubscription,
  fresh: UpsertStoreSubscriptionInput,
): boolean {
  return (
    row.userId === fresh.userId &&
    row.productId === fresh.productId &&
    row.basePlanId === fresh.basePlanId &&
    row.tier === fresh.tier &&
    row.cycle === fresh.cycle &&
    row.providerStatus === fresh.providerStatus &&
    row.status === fresh.status &&
    time(row.accessEndsAt) === time(fresh.accessEndsAt) &&
    row.willRenew === fresh.willRenew &&
    row.pendingProductId === fresh.pendingProductId &&
    time(row.revokedAt) === time(fresh.revokedAt) &&
    (row.acknowledgedAt !== null || fresh.acknowledgedAt === null)
  );
}
