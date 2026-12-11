import {
  and,
  asc,
  between,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";
import { storeSubscriptions } from "./schema";
import {
  ACKNOWLEDGEABLE_STATUSES,
  FINISHED_STATUSES,
  type IStoreSubscriptionModel,
  type ReconciliationScope,
  type StorePurchaseKey,
  StoreProvider,
  type StoreSubscription,
  type UpsertStoreSubscriptionInput,
} from "./types";

function inScope(scope: ReconciliationScope) {
  const table = storeSubscriptions;
  if (scope.kind === "account") return eq(table.userId, scope.userId);
  if (scope.kind === "active") {
    return notInArray(table.status, [...FINISHED_STATUSES]);
  }
  return or(
    gte(table.updatedAt, scope.changedSince),
    between(table.accessEndsAt, scope.endsFrom, scope.endsTo),
    and(
      eq(table.provider, StoreProvider.GOOGLE_PLAY),
      isNull(table.acknowledgedAt),
      inArray(table.status, ACKNOWLEDGEABLE_STATUSES),
    ),
  );
}

const fromInsert = (column: { name: string }) =>
  sql.raw(`excluded."${column.name}"`);

const purchase = (key: StorePurchaseKey) =>
  and(
    eq(storeSubscriptions.provider, key.provider),
    eq(storeSubscriptions.environment, key.environment),
    eq(storeSubscriptions.externalId, key.externalId),
  );

export class StoreSubscriptionPostgresModel implements IStoreSubscriptionModel {
  async upsert(
    db: DbExecutor,
    input: UpsertStoreSubscriptionInput,
  ): Promise<StoreSubscription> {
    const table = storeSubscriptions;
    const [written] = await db
      .insert(table)
      .values({ ...input, id: prefixedNanoidBase58("ssub_") })
      .onConflictDoUpdate({
        target: [table.provider, table.environment, table.externalId],
        set: {
          userId: sql`coalesce(${table.userId}, ${fromInsert(table.userId)})`,
          // A Google replacement is final, and so is an acknowledgement.
          replacedById: sql`coalesce(${table.replacedById}, ${fromInsert(table.replacedById)})`,
          productId: fromInsert(table.productId),
          basePlanId: fromInsert(table.basePlanId),
          tier: fromInsert(table.tier),
          cycle: fromInsert(table.cycle),
          providerStatus: fromInsert(table.providerStatus),
          status: fromInsert(table.status),
          accessEndsAt: fromInsert(table.accessEndsAt),
          willRenew: fromInsert(table.willRenew),
          pendingProductId: fromInsert(table.pendingProductId),
          acknowledgedAt: sql`coalesce(${table.acknowledgedAt}, ${fromInsert(table.acknowledgedAt)})`,
          revokedAt: fromInsert(table.revokedAt),
          providerUpdatedAt: fromInsert(table.providerUpdatedAt),
          lastVerifiedAt: fromInsert(table.lastVerifiedAt),
          updatedAt: sql`now()`,
        },
        // An older event loses to the state already stored.
        setWhere: sql`${table.providerUpdatedAt} <= ${fromInsert(table.providerUpdatedAt)}`,
      })
      .returning();
    if (written) return written;

    // The purchase exists: the write lost to newer state already stored.
    const [current] = await db
      .select()
      .from(table)
      .where(purchase(input))
      .limit(1);
    return current;
  }

  async find(
    db: DbExecutor,
    key: StorePurchaseKey,
  ): Promise<StoreSubscription | null> {
    const [row] = await db
      .select()
      .from(storeSubscriptions)
      .where(purchase(key))
      .limit(1);
    return row ?? null;
  }

  async claim(
    db: DbExecutor,
    key: StorePurchaseKey,
    userId: string,
  ): Promise<StoreSubscription | null> {
    const [claimed] = await db
      .update(storeSubscriptions)
      .set({ userId, updatedAt: sql`now()` })
      .where(and(purchase(key), isNull(storeSubscriptions.userId)))
      .returning();
    return claimed ?? null;
  }

  async markReplaced(
    db: DbExecutor,
    key: StorePurchaseKey,
    replacedById: string,
  ): Promise<void> {
    await db
      .update(storeSubscriptions)
      .set({ replacedById, updatedAt: sql`now()` })
      .where(
        and(
          purchase(key),
          isNull(storeSubscriptions.replacedById),
          ne(storeSubscriptions.id, replacedById),
        ),
      );
  }

  async markAcknowledged(
    db: DbExecutor,
    key: StorePurchaseKey,
    at: Date,
  ): Promise<StoreSubscription | null> {
    const [acknowledged] = await db
      .update(storeSubscriptions)
      .set({ acknowledgedAt: at, updatedAt: sql`now()` })
      .where(and(purchase(key), isNull(storeSubscriptions.acknowledgedAt)))
      .returning();
    // Already acknowledged: the first time stands.
    return acknowledged ?? this.find(db, key);
  }

  async releaseByUserId(db: DbExecutor, userId: string): Promise<void> {
    await db
      .update(storeSubscriptions)
      .set({ userId: null, updatedAt: sql`now()` })
      .where(eq(storeSubscriptions.userId, userId));
  }

  async findByUserId(
    db: DbExecutor,
    userId: string,
  ): Promise<StoreSubscription[]> {
    return db
      .select()
      .from(storeSubscriptions)
      .where(eq(storeSubscriptions.userId, userId))
      .orderBy(asc(storeSubscriptions.createdAt), asc(storeSubscriptions.id));
  }

  async findForReconciliation(
    db: DbExecutor,
    scope: ReconciliationScope,
    page: { afterId: string | null; limit: number },
  ): Promise<StoreSubscription[]> {
    const table = storeSubscriptions;
    return db
      .select()
      .from(table)
      .where(
        and(
          isNull(table.replacedById),
          inScope(scope),
          page.afterId === null ? undefined : gt(table.id, page.afterId),
        ),
      )
      .orderBy(asc(table.id))
      .limit(page.limit);
  }

  async markVerified(
    db: DbExecutor,
    key: StorePurchaseKey,
    at: Date,
  ): Promise<void> {
    await db
      .update(storeSubscriptions)
      .set({ lastVerifiedAt: at })
      .where(purchase(key));
  }
}
