import type { CacheHelper } from "@/shared/cache";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models/types";
import type { IAccountService } from "@/features/auth/service/account-service";
import type { ILedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import {
  BILLING_CLIENT_ID,
  SUBSCRIPTION_CONFIG,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import type { IStripeService } from "@/features/stripe/service/stripe-service";
import type { ClientSubscription } from "@/features/stripe/service/subscription-plan";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  type PlayFixtureOptions,
  PLAY_TOKEN,
} from "@/features/store-billing/client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "@/features/store-billing/data/store-subscription-model";
import { fakeGooglePlay } from "@/features/store-billing/service/__tests__/google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "@/features/store-billing/service/__tests__/in-memory-store-billing";
import { NotFoundError } from "@/shared/errors";
import { getUserDetailResponseSchema } from "../../api/get-user-detail-handler";
import {
  reconcileStoreBillingRequestSchema,
  reconcileStoreBillingResponseSchema,
} from "../../api/reconcile-store-billing-handler";
import { AdminService } from "../admin-service";

/*
 * Support's view of an account's billing (ADR 001 Reliability and
 * Operations): every source and normalized store row, and a reconciliation
 * that can correct a store plan but never grant one. The store billing
 * service is the real one, over the in-memory tables and a fake Google Play.
 */

const DAY = 24 * 60 * 60 * 1000;
const PURCHASED = minutesAfterPurchase(0);
const at = (offset: number) => new Date(PURCHASED.getTime() + offset);

/** A real first purchase of Growth monthly, bought in the Android app. */
const bought = (options: PlayFixtureOptions = {}) =>
  aPlaySubscription({
    testPurchase: null,
    linkedPurchaseToken: null,
    expiryTime: at(30 * DAY).toISOString(),
    ...options,
  });

/** A live Stripe subscription to a plan, renewing unless cancelled. */
function aStripePlan(cancelled = false): ClientSubscription {
  const plan = SUBSCRIPTION_CONFIG[BILLING_CLIENT_ID].plans.find(
    (each) => each.type === "subscription" && !each.retired,
  )!;
  const now = Math.floor(PURCHASED.getTime() / 1000);
  return {
    id: "sub_synthetic",
    clientId: BILLING_CLIENT_ID,
    livemode: true,
    status: "active",
    start_date: now,
    cancel_at_period_end: cancelled,
    cancel_at: null,
    canceled_at: null,
    items: {
      data: [
        {
          id: "si_synthetic",
          quantity: 1,
          current_period_start: now,
          current_period_end: now + 30 * 24 * 3600,
          price: {
            id: plan.priceId,
            unit_amount: 999,
            currency: "usd",
            recurring: { interval: "month" },
            product: "prod_synthetic",
          },
        },
      ],
    },
  } as unknown as ClientSubscription;
}

async function setup(purchase: ReturnType<typeof bought> = bought()) {
  const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
  store.identify("usr_alice", "00000000-0000-4000-8000-0000000000a1");
  const google = fakeGooglePlay({ [PLAY_TOKEN]: purchase });
  // Support's view and the store billing service read the same clock.
  jest.setSystemTime(at(2 * 60_000));
  const storeBilling = storeBillingService(store.models, {
    googlePlay: google.access,
    now: () => new Date(),
  });
  await storeBilling.confirmStorePurchase(
    { userId: "usr_alice", method: "session", scopes: new Set() },
    { provider: StoreProvider.GOOGLE_PLAY, purchaseToken: PLAY_TOKEN },
  );

  const stripeSubscriptions: ClientSubscription[] = [];
  const account = (id: string, email: string) => ({
    id,
    email,
    ledger_username: id,
    isBlocked: false,
    avatarUrl: "gravatar.com/avatar/synthetic",
    locale: "en",
  });
  const users: Record<string, ReturnType<typeof account>> = {
    "alice@example.com": account("usr_alice", "alice@example.com"),
    "bob@example.com": account("usr_bob", "bob@example.com"),
  };
  const admin = new AdminService(
    {
      user: {
        getByMail: async (_db: unknown, email: string) => users[email] ?? null,
      } as unknown as IModels["user"],
      signupOtpSession: {} as IModels["signupOtpSession"],
      paidCustomer: {
        findByUserId: async () => [],
      } as unknown as IModels["paidCustomer"],
      emailToken: {} as IModels["emailToken"],
      storeSubscription: store.models.storeSubscription,
    },
    {} as DbExecutor,
    { dashboard: { url: "https://books.example.test" } },
    {} as IAccountService,
    {
      listSubscriptions: async () => stripeSubscriptions,
    } as unknown as IStripeService,
    storeBilling,
    {} as ILedgerWorkflow,
    {} as CacheHelper,
  );
  return {
    store,
    google,
    admin,
    stripeSubscriptions,
    at: (to: Date) => jest.setSystemTime(to),
  };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
});
afterEach(() => jest.useRealTimers());

describe("support's view of an account's billing", () => {
  it("shows each store purchase as last verified, and the source that bills the plan", async () => {
    const { admin } = await setup();

    const detail = await admin.getUserDetail("alice@example.com");

    expect(detail.billing).toEqual({
      source: StoreProvider.GOOGLE_PLAY,
      duplicateBilling: false,
    });
    expect(detail.storeSubscriptions).toEqual([
      expect.objectContaining({
        provider: StoreProvider.GOOGLE_PLAY,
        environment: StoreEnvironment.PRODUCTION,
        productId: "growth",
        basePlanId: "monthly",
        tier: SubscriptionTier.GROWTH,
        interval: "month",
        status: StoreSubscriptionStatus.ACTIVE,
        providerStatus: "SUBSCRIPTION_STATE_ACTIVE",
        accessEndsAt: at(30 * DAY).toISOString(),
        willRenew: true,
        grantsPlan: true,
        renews: true,
      }),
    ]);
    expect(
      getUserDetailResponseSchema.safeParse({ ok: true, ...detail }).success,
    ).toBe(true);
    // The purchase token claims an unclaimed purchase: support never sees it.
    expect(JSON.stringify(detail)).not.toContain(PLAY_TOKEN);
  });

  it("flags duplicate billing when a Stripe plan renews beside the store plan", async () => {
    const { admin, stripeSubscriptions } = await setup();
    stripeSubscriptions.push(aStripePlan());

    const { billing } = await admin.getUserDetail("alice@example.com");

    expect(billing).toEqual({
      source: StoreProvider.GOOGLE_PLAY,
      duplicateBilling: true,
    });
  });

  it("lets support correct a plan a dropped notification left wrong", async () => {
    const { admin, google, at: setNow } = await setup();
    google.purchases[PLAY_TOKEN] = bought({
      expiryTime: at(60 * DAY).toISOString(),
    });
    setNow(at(30 * DAY + 60_000));
    const before = await admin.getUserDetail("alice@example.com");
    expect(before.storeSubscriptions[0].grantsPlan).toBe(false);

    const result = await admin.reconcileStoreBilling("alice@example.com");

    expect(result.reconciliation).toEqual({
      confirmed: 0,
      corrected: 1,
      gone: 0,
      skipped: 0,
      failed: 0,
    });
    expect(result.storeSubscriptions[0]).toMatchObject({
      grantsPlan: true,
      accessEndsAt: at(60 * DAY).toISOString(),
    });
    expect(
      reconcileStoreBillingResponseSchema.safeParse({ ok: true, ...result })
        .success,
    ).toBe(true);
  });

  it("cannot grant: a reconciliation writes only what the store verifies", async () => {
    const { admin, google, store } = await setup();
    // Google says the plan was revoked: support's reconcile ends it.
    google.purchases[PLAY_TOKEN] = bought({
      state: "SUBSCRIPTION_STATE_EXPIRED",
      expiryTime: at(60_000).toISOString(),
    });

    const alice = await admin.reconcileStoreBilling("alice@example.com");
    // An account with no store purchase gets none.
    const bob = await admin.reconcileStoreBilling("bob@example.com");

    expect(alice.storeSubscriptions[0]).toMatchObject({
      status: StoreSubscriptionStatus.EXPIRED,
      grantsPlan: false,
    });
    expect(alice.billing.source).toBe("NONE");
    expect(bob).toEqual({
      reconciliation: {
        confirmed: 0,
        corrected: 0,
        gone: 0,
        skipped: 0,
        failed: 0,
      },
      billing: { source: "NONE", duplicateBilling: false },
      storeSubscriptions: [],
    });
    expect(store.rows).toHaveLength(1);
  });

  it("accepts only the account's email: there is no field to state a plan", () => {
    const email = "alice@example.com";
    expect(
      reconcileStoreBillingRequestSchema.safeParse({ email }).success,
    ).toBe(true);
    for (const field of [
      { tier: SubscriptionTier.ORGANIZATION },
      { status: StoreSubscriptionStatus.ACTIVE },
      { accessEndsAt: "2099-01-01T00:00:00Z" },
      { productId: "organization" },
    ]) {
      expect(
        reconcileStoreBillingRequestSchema.safeParse({ email, ...field })
          .success,
      ).toBe(false);
    }
  });

  it("refuses an email no account has", async () => {
    const { admin } = await setup();

    await expect(
      admin.reconcileStoreBilling("nobody@example.com"),
    ).rejects.toThrow(NotFoundError);
  });
});
