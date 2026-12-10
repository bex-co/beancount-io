import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import { nanoidBase58 } from "@/shared/nanoid-base58";
import { billingIdentities } from "./schema";
import type { BillingIdentity, IBillingIdentityModel } from "./types";

/** Google allows up to 64 characters; this keeps the value well inside that. */
const GOOGLE_ACCOUNT_ID_LENGTH = 32;

/** The column is a UUID, which Postgres refuses to compare with anything else. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BillingIdentityPostgresModel implements IBillingIdentityModel {
  async findOrCreate(db: DbExecutor, userId: string): Promise<BillingIdentity> {
    const existing = await this.find(db, userId);
    if (existing) return existing;

    const [created] = await db
      .insert(billingIdentities)
      .values({
        userId,
        appleAppAccountToken: randomUUID(),
        googleObfuscatedAccountId: nanoidBase58(GOOGLE_ACCOUNT_ID_LENGTH),
      })
      .onConflictDoNothing({ target: billingIdentities.userId })
      .returning();
    // A concurrent first use won the insert, so its row is the identity.
    return created ?? this.find(db, userId);
  }

  async findByAppleToken(
    db: DbExecutor,
    appleAppAccountToken: string,
  ): Promise<BillingIdentity | null> {
    if (!UUID.test(appleAppAccountToken)) return null;
    const [identity] = await db
      .select()
      .from(billingIdentities)
      .where(eq(billingIdentities.appleAppAccountToken, appleAppAccountToken))
      .limit(1);
    return identity ?? null;
  }

  async findByGoogleAccountId(
    db: DbExecutor,
    googleObfuscatedAccountId: string,
  ): Promise<BillingIdentity | null> {
    const [identity] = await db
      .select()
      .from(billingIdentities)
      .where(
        eq(
          billingIdentities.googleObfuscatedAccountId,
          googleObfuscatedAccountId,
        ),
      )
      .limit(1);
    return identity ?? null;
  }

  async deleteByUserId(db: DbExecutor, userId: string): Promise<void> {
    await db
      .delete(billingIdentities)
      .where(eq(billingIdentities.userId, userId));
  }

  private async find(db: DbExecutor, userId: string) {
    const [identity] = await db
      .select()
      .from(billingIdentities)
      .where(eq(billingIdentities.userId, userId))
      .limit(1);
    return identity;
  }
}
