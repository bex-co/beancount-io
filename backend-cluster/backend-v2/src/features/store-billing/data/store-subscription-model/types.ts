import type { InferSelectModel } from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { storeSubscriptions } from "./schema";

export enum StoreProvider {
  APP_STORE = "APP_STORE",
  GOOGLE_PLAY = "GOOGLE_PLAY",
}

/** App Review and license testers buy with sandbox evidence (ADR 001 D8). */
export enum StoreEnvironment {
  PRODUCTION = "PRODUCTION",
  SANDBOX = "SANDBOX",
}

export enum StoreSubscriptionStatus {
  ACTIVE = "ACTIVE",
  GRACE = "GRACE",
  PENDING = "PENDING",
  ON_HOLD = "ON_HOLD",
  EXPIRED = "EXPIRED",
  REVOKED = "REVOKED",
  UNKNOWN = "UNKNOWN",
}

/** A subscription in these states will never bill again. */
export const FINISHED_STATUSES: readonly StoreSubscriptionStatus[] = [
  StoreSubscriptionStatus.EXPIRED,
  StoreSubscriptionStatus.REVOKED,
];

/** A Google Play purchase in these states waits to be acknowledged, or will once paid. */
export const ACKNOWLEDGEABLE_STATUSES: readonly StoreSubscriptionStatus[] = [
  StoreSubscriptionStatus.ACTIVE,
  StoreSubscriptionStatus.GRACE,
  StoreSubscriptionStatus.ON_HOLD,
  StoreSubscriptionStatus.PENDING,
];

export type StoreSubscription = InferSelectModel<typeof storeSubscriptions>;

export type UpsertStoreSubscriptionInput = Omit<
  StoreSubscription,
  "id" | "createdAt" | "updatedAt"
>;

/** What names one store purchase: unique per provider and environment (D4, D8). */
export type StorePurchaseKey = Pick<
  StoreSubscription,
  "provider" | "environment" | "externalId"
>;

/**
 * Which stored purchases a reconciliation run re-reads (ADR 001 D12). A
 * purchase another one replaced is final and never due.
 *
 * - `due`, hourly: rows written since `changedSince`, rows whose access ends
 *   between `endsFrom` and `endsTo`, and Google Play purchases not yet
 *   acknowledged.
 * - `active`, daily: every row that is neither expired nor revoked.
 * - `account`, for support: every row of one account.
 */
export type ReconciliationScope =
  | { kind: "due"; changedSince: Date; endsFrom: Date; endsTo: Date }
  | { kind: "active" }
  | { kind: "account"; userId: string };

export interface IStoreSubscriptionModel {
  /**
   * Store the verified state of one purchase and return the row as it now
   * stands, which is not the input when the store already holds newer state
   * or the purchase belongs to another account. Writing never moves an owned
   * purchase to a different account, and never clears a replacement or an
   * acknowledgement already recorded.
   */
  upsert(
    db: DbExecutor,
    input: UpsertStoreSubscriptionInput,
  ): Promise<StoreSubscription>;
  findByUserId(db: DbExecutor, userId: string): Promise<StoreSubscription[]>;
  /**
   * One page of the rows in `scope`, in `id` order after `afterId`, so a run
   * pages through them while it rewrites them.
   */
  findForReconciliation(
    db: DbExecutor,
    scope: ReconciliationScope,
    page: { afterId: string | null; limit: number },
  ): Promise<StoreSubscription[]>;
  /**
   * Record that the store confirmed the stored state at `at`. Nothing else
   * changes, `updated_at` included, so a confirmed row is not due again.
   */
  markVerified(db: DbExecutor, key: StorePurchaseKey, at: Date): Promise<void>;
  find(
    db: DbExecutor,
    key: StorePurchaseKey,
  ): Promise<StoreSubscription | null>;
  /**
   * Give an unclaimed purchase to `userId` (D9). Returns null, and changes
   * nothing, when the purchase is missing or another account already has it.
   */
  claim(
    db: DbExecutor,
    key: StorePurchaseKey,
    userId: string,
  ): Promise<StoreSubscription | null>;
  /**
   * Record that the purchase `replacedById` superseded this one through a
   * Google linked purchase token (D6). The first replacement stands.
   */
  markReplaced(
    db: DbExecutor,
    key: StorePurchaseKey,
    replacedById: string,
  ): Promise<void>;
  /**
   * Record when the backend acknowledged a Google Play purchase (D7). An
   * earlier acknowledgement stands. Returns the row as it now stands.
   */
  markAcknowledged(
    db: DbExecutor,
    key: StorePurchaseKey,
    at: Date,
  ): Promise<StoreSubscription | null>;
  /**
   * Release every purchase an account owns, for its deletion (D10). The rows
   * stay for audit, grant nothing, and the next account that presents a
   * purchase can claim it (D9).
   */
  releaseByUserId(db: DbExecutor, userId: string): Promise<void>;
}
