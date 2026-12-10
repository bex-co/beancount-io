import type { IModels } from "@/foundation/models/types";
import type { User } from "@/features/auth/data/user-model/types";
import type { IBillingIdentityModel } from "../../data/billing-identity-model";
import type {
  IStoreSubscriptionModel,
  StorePurchaseKey,
  StoreSubscription,
} from "../../data/store-subscription-model";

type BillingIdentity = Awaited<
  ReturnType<IBillingIdentityModel["findOrCreate"]>
>;

/**
 * The store billing tables in memory, with the semantics the Postgres models
 * have (and `store-billing-tables.integration.test.ts` proves): one row per
 * purchase, an owner never replaced, and older state never written over
 * newer state.
 */
export function inMemoryStoreBilling(
  emails: Readonly<Record<string, string>> = {},
) {
  const rows: StoreSubscription[] = [];
  const identities: BillingIdentity[] = [];
  let created = 0;

  const same = (row: StoreSubscription, key: StorePurchaseKey) =>
    row.provider === key.provider &&
    row.environment === key.environment &&
    row.externalId === key.externalId;

  const storeSubscription: IStoreSubscriptionModel = {
    async upsert(_db, input) {
      const current = rows.find((row) => same(row, input));
      if (!current) {
        created += 1;
        const row = {
          ...input,
          id: `ssub_${created}`,
          createdAt: input.lastVerifiedAt,
          updatedAt: input.lastVerifiedAt,
        };
        rows.push(row);
        return { ...row };
      }
      if (current.providerUpdatedAt <= input.providerUpdatedAt) {
        Object.assign(current, {
          ...input,
          userId: current.userId ?? input.userId,
          updatedAt: input.lastVerifiedAt,
        });
      }
      return { ...current };
    },
    async findByUserId(_db, userId) {
      return rows
        .filter((row) => row.userId === userId)
        .map((row) => ({
          ...row,
        }));
    },
    async find(_db, key) {
      const row = rows.find((each) => same(each, key));
      return row ? { ...row } : null;
    },
    async claim(_db, key, userId) {
      const row = rows.find((each) => same(each, key) && each.userId === null);
      if (!row) return null;
      row.userId = userId;
      return { ...row };
    },
  };

  const billingIdentity: IBillingIdentityModel = {
    async findOrCreate(_db, userId) {
      const existing = identities.find((each) => each.userId === userId);
      if (existing) return existing;
      const identity = {
        userId,
        appleAppAccountToken: `00000000-0000-4000-8000-${String(identities.length + 100).padStart(12, "0")}`,
        googleObfuscatedAccountId: `google-${userId}`,
        createdAt: new Date(0),
      };
      identities.push(identity);
      return identity;
    },
    async findByAppleToken(_db, token) {
      return (
        identities.find((each) => each.appleAppAccountToken === token) ?? null
      );
    },
  };

  const user = {
    async getById(_db: unknown, id: string) {
      return emails[id] ? ({ id, email: emails[id] } as User) : null;
    },
  } as unknown as IModels["user"];

  return {
    models: { storeSubscription, billingIdentity, user },
    rows,
    identities,
    /** Give `userId` the StoreKit token a purchase will carry. */
    identify(userId: string, appleAppAccountToken: string) {
      identities.push({
        userId,
        appleAppAccountToken,
        googleObfuscatedAccountId: `google-${userId}`,
        createdAt: new Date(0),
      });
    },
  };
}
