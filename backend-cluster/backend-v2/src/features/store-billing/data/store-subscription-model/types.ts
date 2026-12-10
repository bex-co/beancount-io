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

export interface IStoreSubscriptionModel {
  /**
   * Store the verified state of one purchase and return the row as it now
   * stands, which is not the input when the store already holds newer state
   * or the purchase belongs to another account. Writing never moves an owned
   * purchase to a different account.
   */
  upsert(
    db: DbExecutor,
    input: UpsertStoreSubscriptionInput,
  ): Promise<StoreSubscription>;
  findByUserId(db: DbExecutor, userId: string): Promise<StoreSubscription[]>;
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
   * Release every purchase an account owns, for its deletion (D10). The rows
   * stay for audit, grant nothing, and the next account that presents a
   * purchase can claim it (D9).
   */
  releaseByUserId(db: DbExecutor, userId: string): Promise<void>;
}
