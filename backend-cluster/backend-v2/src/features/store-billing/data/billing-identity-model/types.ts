import type { InferSelectModel } from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { billingIdentities } from "./schema";

export type BillingIdentity = InferSelectModel<typeof billingIdentities>;

export interface IBillingIdentityModel {
  /** The account's identifiers, created on first use and stable afterwards. */
  findOrCreate(db: DbExecutor, userId: string): Promise<BillingIdentity>;
  /** The account a StoreKit `appAccountToken` names, or null for none. */
  findByAppleToken(
    db: DbExecutor,
    appleAppAccountToken: string,
  ): Promise<BillingIdentity | null>;
  /** The account a Play Billing `obfuscatedAccountId` names, or null for none. */
  findByGoogleAccountId(
    db: DbExecutor,
    googleObfuscatedAccountId: string,
  ): Promise<BillingIdentity | null>;
  /**
   * Forget a deleted account's identifiers, so that a notification carrying
   * one finds no owner and leaves the purchase unclaimed (D9, D10).
   */
  deleteByUserId(db: DbExecutor, userId: string): Promise<void>;
}
