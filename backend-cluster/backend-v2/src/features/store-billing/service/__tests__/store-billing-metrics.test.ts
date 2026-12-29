import { register } from "prom-client";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import {
  billingDuplicatesTotal,
  billingPurchasesTotal,
  billingRefundsTotal,
  billingSwitchOverlapsTotal,
  storeBillingEventsTotal,
  storeBillingNotificationLagSeconds,
  storeBillingUnknownProductsTotal,
  storeBillingVerificationFailuresTotal,
} from "@/metrics/metrics-definitions";
import {
  aNotification,
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import {
  GooglePlayError,
  type GooglePlaySubscription,
} from "../../client/google-play-api";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  type PlayFixtureOptions,
  PLAY_TOKEN,
  REPLACED_PLAY_TOKEN,
  theReplacedPlaySubscription,
} from "../../client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import type { StripePlanCounts } from "../plan-billing";
import type { StripePlansReader } from "../store-billing-service";
import {
  aPush,
  aSubscriptionNotification,
  aVoidedNotification,
  fakeGooglePlay,
  GENUINE_PUSH,
} from "./google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";
import { counted, observed } from "@/metrics/__tests__/metric-values";
import { aStoreSubscription } from "./test-fixtures";

/*
 * The store billing metrics ADR 001 names (Reliability and Operations), each
 * counted where its event happens. Sandbox and license-tester purchases (D8)
 * are counted apart and never as sales.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SUBSCRIPTION_PURCHASED = 4;

const alice: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};

beforeEach(() => register.resetMetrics());

const NO_STRIPE: StripePlanCounts = { held: 0, renewing: 0 };

describe("Google Play", () => {
  const NOW = minutesAfterPurchase(2);
  /** A real first purchase of Growth monthly, bought in the app. */
  const realPurchase = (options: PlayFixtureOptions = {}) =>
    aPlaySubscription({
      testPurchase: null,
      linkedPurchaseToken: null,
      expiryTime: new Date(NOW.getTime() + 30 * DAY).toISOString(),
      ...options,
    });

  function setup(
    purchases: Record<string, GooglePlaySubscription>,
    stripePlans: StripePlansReader = async () => NO_STRIPE,
  ) {
    const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
    store.identify("usr_alice", "00000000-0000-4000-8000-0000000000a1");
    const google = fakeGooglePlay(purchases);
    let now = NOW;
    const service = storeBillingService(store.models, {
      googlePlay: google.access,
      now: () => now,
      stripePlans,
    });
    const confirm = (purchaseToken = PLAY_TOKEN) =>
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.GOOGLE_PLAY,
        purchaseToken,
      });
    const deliver = (
      notification: object,
      messageId: string,
      authorization = GENUINE_PUSH,
    ) =>
      service.handleGooglePlayNotification({
        authorization,
        body: aPush(notification, messageId),
      });
    return {
      store,
      google,
      confirm,
      deliver,
      at(to: Date) {
        now = to;
      },
    };
  }

  it("counts a new purchase made in the app once, by plan, and not its restore", async () => {
    const { confirm } = setup({ [PLAY_TOKEN]: realPurchase() });

    await confirm();
    await confirm();

    expect(await counted(billingPurchasesTotal)).toBe(1);
    expect(
      await counted(billingPurchasesTotal, {
        surface: "app",
        provider: StoreProvider.GOOGLE_PLAY,
        tier: SubscriptionTier.GROWTH,
        interval: "month",
      }),
    ).toBe(1);
    expect(
      await counted(storeBillingEventsTotal, {
        environment: StoreEnvironment.PRODUCTION,
        kind: "confirmation",
      }),
    ).toBe(2);
  });

  it("counts a purchase made in Play's own settings, which a notification brings, on the store surface", async () => {
    const { deliver } = setup({
      [PLAY_TOKEN]: realPurchase({
        accountId: null,
        outOfAppPurchaseContext: { expiredPurchaseToken: "an-old-token" },
      }),
    });

    await deliver(
      aSubscriptionNotification(
        SUBSCRIPTION_PURCHASED,
        PLAY_TOKEN,
        NOW.getTime(),
      ),
      "m-1",
    );

    expect(await counted(billingPurchasesTotal, { surface: "store" })).toBe(1);
    expect(await counted(billingPurchasesTotal, { surface: "app" })).toBe(0);
  });

  it("counts a license tester's purchase as sandbox, never as a sale", async () => {
    const { confirm } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ linkedPurchaseToken: null }),
    });

    await confirm();

    expect(await counted(billingPurchasesTotal)).toBe(0);
    expect(
      await counted(storeBillingEventsTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        environment: StoreEnvironment.SANDBOX,
        kind: "purchase",
      }),
    ).toBe(1);
    expect(
      await counted(storeBillingEventsTotal, {
        environment: StoreEnvironment.PRODUCTION,
      }),
    ).toBe(0);
  });

  it("does not count a plan change, which replaces a purchase, as a new one", async () => {
    const { confirm } = setup({
      [REPLACED_PLAY_TOKEN]: theReplacedPlaySubscription({
        testPurchase: null,
      }),
      [PLAY_TOKEN]: aPlaySubscription({ testPurchase: null }),
    });

    await confirm(REPLACED_PLAY_TOKEN);
    await confirm(PLAY_TOKEN);

    expect(await counted(billingPurchasesTotal)).toBe(1);
    expect(
      await counted(billingPurchasesTotal, { tier: SubscriptionTier.PREMIUM }),
    ).toBe(1);
    expect(await counted(billingDuplicatesTotal)).toBe(0);
  });

  it("counts a purchase while a Stripe plan renews as duplicate billing", async () => {
    const { confirm } = setup({ [PLAY_TOKEN]: realPurchase() }, async () => ({
      held: 1,
      renewing: 1,
    }));

    await confirm();

    expect(
      await counted(billingDuplicatesTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        other: "STRIPE",
      }),
    ).toBe(1);
    expect(await counted(billingSwitchOverlapsTotal)).toBe(0);
  });

  it("counts a purchase beside a Stripe plan that no longer renews as a switch overlap", async () => {
    const { confirm } = setup({ [PLAY_TOKEN]: realPurchase() }, async () => ({
      held: 1,
      renewing: 0,
    }));

    await confirm();

    expect(
      await counted(billingSwitchOverlapsTotal, {
        from: "STRIPE",
        to: StoreProvider.GOOGLE_PLAY,
      }),
    ).toBe(1);
    expect(await counted(billingDuplicatesTotal)).toBe(0);
  });

  it("counts a purchase while an App Store plan renews as duplicate billing, ignoring sandbox plans", async () => {
    const { store, confirm } = setup({ [PLAY_TOKEN]: realPurchase() });
    store.rows.push(
      aStoreSubscription({
        id: "ssub_apple",
        userId: "usr_alice",
        accessEndsAt: new Date(NOW.getTime() + 10 * DAY),
      }),
      aStoreSubscription({
        id: "ssub_apple_sandbox",
        userId: "usr_alice",
        externalId: "sandbox-transaction",
        environment: StoreEnvironment.SANDBOX,
        accessEndsAt: new Date(NOW.getTime() + 10 * DAY),
      }),
    );

    await confirm();

    expect(await counted(billingDuplicatesTotal)).toBe(1);
    expect(
      await counted(billingDuplicatesTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        other: StoreProvider.APP_STORE,
      }),
    ).toBe(1);
  });

  it("confirms the purchase when Stripe cannot be read for the comparison", async () => {
    const { store, confirm } = setup({ [PLAY_TOKEN]: realPurchase() }, () =>
      Promise.reject(new Error("Stripe is down")),
    );

    await expect(confirm()).resolves.toMatchObject({ grantsPlan: true });

    expect(store.rows).toHaveLength(1);
    expect(await counted(billingPurchasesTotal)).toBe(1);
  });

  it("counts a purchase whose product is outside the catalog", async () => {
    const { store, confirm } = setup({
      [PLAY_TOKEN]: realPurchase({ productId: "gold" }),
    });

    await expect(confirm()).rejects.toThrow();

    expect(store.rows).toEqual([]);
    expect(
      await counted(storeBillingUnknownProductsTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        stage: "purchase",
      }),
    ).toBe(1);
  });

  it("counts a purchase token Google does not know, and a Google outage, as failed verifications", async () => {
    const { google, confirm } = setup({});

    await expect(confirm()).rejects.toThrow();
    google.failures.read = new GooglePlayError(false, 503);
    await expect(confirm()).rejects.toThrow();

    const failures = (reason: string) =>
      counted(storeBillingVerificationFailuresTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        stage: "purchase",
        reason,
      });
    expect(await failures("rejected")).toBe(1);
    expect(await failures("unavailable")).toBe(1);
  });

  it("counts a push without Google's OIDC token as a failed verification", async () => {
    const { deliver } = setup({ [PLAY_TOKEN]: realPurchase() });

    await expect(
      deliver(
        aSubscriptionNotification(
          SUBSCRIPTION_PURCHASED,
          PLAY_TOKEN,
          NOW.getTime(),
        ),
        "m-1",
        "Bearer forged",
      ),
    ).rejects.toThrow();

    expect(
      await counted(storeBillingVerificationFailuresTotal, {
        provider: StoreProvider.GOOGLE_PLAY,
        stage: "notification",
        reason: "rejected",
      }),
    ).toBe(1);
  });

  it("measures each notification's lag from Google's event time, once", async () => {
    const { deliver, at } = setup({ [PLAY_TOKEN]: realPurchase() });
    at(new Date(NOW.getTime() + 90_000));
    const notification = aSubscriptionNotification(
      SUBSCRIPTION_PURCHASED,
      PLAY_TOKEN,
      NOW.getTime(),
    );

    await deliver(notification, "m-1");
    await deliver(notification, "m-1");

    expect(
      await observed(storeBillingNotificationLagSeconds, {
        provider: StoreProvider.GOOGLE_PLAY,
        environment: StoreEnvironment.PRODUCTION,
      }),
    ).toEqual({ count: 1, sum: 90 });
    expect(
      await counted(storeBillingEventsTotal, { kind: "notification" }),
    ).toBe(1);
  });

  it("counts a refund that ended a real plan once, and a license tester's not at all", async () => {
    for (const environment of [
      StoreEnvironment.PRODUCTION,
      StoreEnvironment.SANDBOX,
    ]) {
      register.resetMetrics();
      const sandbox = environment === StoreEnvironment.SANDBOX;
      const purchase = (options: PlayFixtureOptions = {}) =>
        realPurchase({ ...(sandbox && { testPurchase: {} }), ...options });
      const { store, google, confirm, deliver, at } = setup({
        [PLAY_TOKEN]: purchase(),
      });
      await confirm();
      google.purchases[PLAY_TOKEN] = purchase({
        state: "SUBSCRIPTION_STATE_EXPIRED",
      });
      at(minutesAfterPurchase(5));

      await deliver(aVoidedNotification(PLAY_TOKEN, NOW.getTime()), "m-1");
      await deliver(aVoidedNotification(PLAY_TOKEN, NOW.getTime()), "m-2");

      expect(store.rows[0].status).toBe(StoreSubscriptionStatus.REVOKED);
      expect(await counted(billingRefundsTotal)).toBe(sandbox ? 0 : 1);
      expect(
        await counted(billingRefundsTotal, {
          source: StoreProvider.GOOGLE_PLAY,
        }),
      ).toBe(sandbox ? 0 : 1);
    }
  });
});

describe("App Store", () => {
  const chain = testChain();
  const SIGNED = aTransaction().signedDate;
  const NOW = new Date(SIGNED + 5 * MINUTE);

  function setup() {
    const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
    store.identify("usr_alice", aTransaction().appAccountToken);
    const service = storeBillingService(store.models, {
      appStore: { verifier: testVerifier(chain), reader: null },
      now: NOW,
    });
    return { store, service };
  }

  it("counts a forged purchase and a forged notification as failed verifications", async () => {
    const { service } = setup();
    const forged = testChain();

    await expect(
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.APP_STORE,
        signedTransaction: forged.sign(aTransaction()),
      }),
    ).rejects.toThrow();
    await expect(
      service.handleAppStoreNotification(
        aNotification(
          forged,
          { notificationType: "DID_RENEW", status: 1 },
          "00000000-0000-4000-8000-000000000101",
        ),
      ),
    ).rejects.toThrow();

    const failures = (stage: string) =>
      counted(storeBillingVerificationFailuresTotal, {
        provider: StoreProvider.APP_STORE,
        stage,
        reason: "rejected",
      });
    expect(await failures("purchase")).toBe(1);
    expect(await failures("notification")).toBe(1);
  });

  it("measures a notification's lag from Apple's signing time", async () => {
    const { service } = setup();

    await service.handleAppStoreNotification(
      aNotification(
        chain,
        {
          notificationType: "SUBSCRIBED",
          subtype: "INITIAL_BUY",
          status: 1,
          signedDate: SIGNED + 2 * MINUTE,
        },
        "00000000-0000-4000-8000-000000000102",
      ),
    );

    expect(
      await observed(storeBillingNotificationLagSeconds, {
        provider: StoreProvider.APP_STORE,
        environment: StoreEnvironment.SANDBOX,
      }),
    ).toEqual({ count: 1, sum: 180 });
  });

  it("counts a sandbox purchase apart from sales, once, whichever path stores it first", async () => {
    const { service } = setup();

    await service.handleAppStoreNotification(
      aNotification(
        chain,
        { notificationType: "SUBSCRIBED", subtype: "INITIAL_BUY", status: 1 },
        "00000000-0000-4000-8000-000000000103",
      ),
    );
    await service.confirmStorePurchase(alice, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(aTransaction()),
    });

    expect(
      await counted(storeBillingEventsTotal, {
        provider: StoreProvider.APP_STORE,
        environment: StoreEnvironment.SANDBOX,
        kind: "purchase",
      }),
    ).toBe(1);
    expect(await counted(billingPurchasesTotal)).toBe(0);
  });

  it("counts a refund first seen when another account presents the purchase, once", async () => {
    const { store, service } = setup();
    const confirm = (userId: string, transaction: object) =>
      service.confirmStorePurchase(
        { ...alice, userId },
        {
          provider: StoreProvider.APP_STORE,
          signedTransaction: chain.sign(transaction),
        },
      );
    const bought = aTransaction({
      environment: "Production",
      appAccountToken: undefined,
    });
    const refunded = {
      ...bought,
      revocationDate: SIGNED + MINUTE,
      revocationReason: 0,
      signedDate: SIGNED + MINUTE,
    };
    await confirm("usr_alice", bought);

    await expect(confirm("usr_bob", refunded)).rejects.toThrow();
    await expect(confirm("usr_bob", refunded)).rejects.toThrow();

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      status: StoreSubscriptionStatus.REVOKED,
    });
    expect(
      await counted(billingRefundsTotal, { source: StoreProvider.APP_STORE }),
    ).toBe(1);
  });

  it("counts a purchase of a product outside the catalog", async () => {
    const { service } = setup();

    await expect(
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.APP_STORE,
        signedTransaction: chain.sign(
          aTransaction({ productId: "io.beancount.gold.monthly" }),
        ),
      }),
    ).rejects.toThrow();

    expect(
      await counted(storeBillingUnknownProductsTotal, {
        provider: StoreProvider.APP_STORE,
        stage: "purchase",
      }),
    ).toBe(1);
  });
});
