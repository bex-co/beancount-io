import type { IModels } from "@/foundation/models/types";
import type { User } from "@/features/auth/data/user-model/types";
import {
  AuthorizationService,
  type IAuthorizationService,
} from "@/server/api/authorization";
import type {
  BillingIdentity,
  IBillingIdentityModel,
} from "../../data/billing-identity-model";
import type {
  IStoreBillingEventModel,
  StoreBillingEvent,
} from "../../data/store-billing-event-model";
import {
  ACKNOWLEDGEABLE_STATUSES,
  FINISHED_STATUSES,
  type IStoreSubscriptionModel,
  type ReconciliationScope,
  type StorePurchaseKey,
  StoreProvider,
  type StoreSubscription,
} from "../../data/store-subscription-model";
import {
  type AppStoreAccess,
  type GooglePlayAccess,
  StoreBillingService,
  type StripePlansReader,
} from "../store-billing-service";

type StoreBillingModels = ConstructorParameters<typeof StoreBillingService>[0];

/**
 * The store billing tables in memory, with the semantics the Postgres models
 * have (and `store-billing-tables.integration.test.ts` proves): one row per
 * purchase, an owner, a replacement or an acknowledgement never undone, older
 * state never written over newer state, and one inbox entry per notification.
 */
export function inMemoryStoreBilling(
  emails: Readonly<Record<string, string>> = {},
) {
  const rows: StoreSubscription[] = [];
  const identities: BillingIdentity[] = [];
  const events: StoreBillingEvent[] = [];
  let created = 0;

  const same = (row: StoreSubscription, key: StorePurchaseKey) =>
    row.provider === key.provider &&
    row.environment === key.environment &&
    row.externalId === key.externalId;

  const inScope = (row: StoreSubscription, scope: ReconciliationScope) => {
    if (scope.kind === "account") return row.userId === scope.userId;
    if (scope.kind === "active") return !FINISHED_STATUSES.includes(row.status);
    const ends = row.accessEndsAt;
    return (
      row.updatedAt >= scope.changedSince ||
      (ends !== null && ends >= scope.endsFrom && ends <= scope.endsTo) ||
      (row.provider === StoreProvider.GOOGLE_PLAY &&
        row.acknowledgedAt === null &&
        ACKNOWLEDGEABLE_STATUSES.includes(row.status))
    );
  };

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
          replacedById: current.replacedById ?? input.replacedById,
          acknowledgedAt: current.acknowledgedAt ?? input.acknowledgedAt,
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
    async findForReconciliation(_db, scope, { afterId, limit }) {
      return rows
        .filter(
          (row) =>
            row.replacedById === null &&
            inScope(row, scope) &&
            (afterId === null || row.id > afterId),
        )
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async markVerified(_db, key, at) {
      const row = rows.find((each) => same(each, key));
      if (row) row.lastVerifiedAt = at;
    },
    async claim(_db, key, userId) {
      const row = rows.find((each) => same(each, key) && each.userId === null);
      if (!row) return null;
      row.userId = userId;
      return { ...row };
    },
    async markReplaced(_db, key, replacedById) {
      const row = rows.find((each) => same(each, key));
      if (row && row.replacedById === null && row.id !== replacedById) {
        row.replacedById = replacedById;
      }
    },
    async markAcknowledged(_db, key, at) {
      const row = rows.find((each) => same(each, key));
      if (!row) return null;
      row.acknowledgedAt ??= at;
      return { ...row };
    },
    async releaseByUserId(_db, userId) {
      for (const row of rows) if (row.userId === userId) row.userId = null;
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
    async findByGoogleAccountId(_db, accountId) {
      return (
        identities.find(
          (each) => each.googleObfuscatedAccountId === accountId,
        ) ?? null
      );
    },
    async deleteByUserId(_db, userId) {
      const index = identities.findIndex((each) => each.userId === userId);
      if (index >= 0) identities.splice(index, 1);
    },
  };

  const storeBillingEvent: IStoreBillingEventModel = {
    async record(_db, input) {
      const existing = events.find(
        (each) =>
          each.provider === input.provider &&
          each.environment === input.environment &&
          each.externalEventId === input.externalEventId,
      );
      if (existing) return { event: { ...existing }, isNew: false };
      const event: StoreBillingEvent = {
        id: `sbev_${events.length + 1}`,
        provider: input.provider,
        environment: input.environment,
        externalEventId: input.externalEventId,
        payload: input.payload ?? null,
        receivedAt: new Date(0),
        processedAt: null,
        attempts: 0,
        lastError: null,
      };
      events.push(event);
      return { event: { ...event }, isNew: true };
    },
    async markProcessed(_db, id) {
      const event = events.find((each) => each.id === id);
      if (!event) return;
      Object.assign(event, {
        processedAt: new Date(0),
        attempts: event.attempts + 1,
        lastError: null,
      });
    },
    async markFailed(_db, id, error) {
      const event = events.find((each) => each.id === id);
      if (!event) return;
      Object.assign(event, { attempts: event.attempts + 1, lastError: error });
    },
    async deleteReceivedBefore(_db, cutoff) {
      const kept = events.filter((each) => each.receivedAt >= cutoff);
      const removed = events.length - kept.length;
      events.splice(0, events.length, ...kept);
      return removed;
    },
  };

  const user = {
    async getById(_db: unknown, id: string) {
      return emails[id] ? ({ id, email: emails[id] } as User) : null;
    },
  } as unknown as IModels["user"];

  return {
    models: { storeSubscription, billingIdentity, storeBillingEvent, user },
    rows,
    identities,
    events,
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

/**
 * A `StoreBillingService` over `models`, at a fixed time, with a PDP that
 * lets each account manage only its own billing.
 */
export function storeBillingService(
  models: StoreBillingModels,
  options: {
    appStore?: AppStoreAccess;
    googlePlay?: GooglePlayAccess | null;
    now: Date | (() => Date);
    authorization?: Pick<IAuthorizationService, "authorizeOrThrow">;
    stripePlans?: StripePlansReader;
  },
): StoreBillingService {
  const { now } = options;
  return new StoreBillingService(
    models,
    {} as never,
    options.authorization ??
      new AuthorizationService({
        check: async ({ user, object }) => user === object,
      }),
    {
      appStore: options.appStore ?? {
        verifier: {} as AppStoreAccess["verifier"],
        reader: null,
      },
      googlePlay: options.googlePlay ?? null,
    },
    typeof now === "function" ? now : () => now,
    options.stripePlans ?? null,
  );
}
