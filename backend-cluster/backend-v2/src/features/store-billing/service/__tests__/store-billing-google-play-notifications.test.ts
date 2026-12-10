import { SubscriptionTier } from "@/features/stripe/service/stripe";
import { ErrorCategory } from "@/shared/errors";
import {
  GooglePlayError,
  type GooglePlaySubscription,
} from "../../client/google-play-api";
import { GooglePushRefused } from "../../client/google-play-push-verifier";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  PLAY_TOKEN,
} from "../../client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { grantedTier } from "../store-subscription-grant";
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

/** Google's RTDN types the tests send. */
const PURCHASED = 4;
const CANCELED = 3;
const REVOKED = 12;
const EXPIRED = 13;

let clock = minutesAfterPurchase(2);

function setup(purchases: Record<string, GooglePlaySubscription> = {}) {
  clock = minutesAfterPurchase(2);
  const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
  // The fixture's Play Billing account ID is Alice's.
  store.identify("usr_alice", "00000000-0000-4000-8000-0000000000a1");
  const google = fakeGooglePlay(purchases);
  const service = storeBillingService(store.models, {
    googlePlay: google.access,
    now: () => clock,
  });
  const deliver = (
    notification: object,
    messageId = "1000000000000001",
    { authorization }: { authorization?: string } = {
      authorization: GENUINE_PUSH,
    },
  ) =>
    service.handleGooglePlayNotification({
      authorization,
      body: aPush(notification, messageId),
    });
  const notify = (type: number, token = PLAY_TOKEN, messageId?: string) =>
    deliver(
      aSubscriptionNotification(type, token, clock.getTime()),
      messageId ?? `${type}-${clock.getTime()}`,
    );
  return { store, google, service, deliver, notify };
}

describe("Google Play real-time developer notifications (ADR 001 D7, D11)", () => {
  describe("the push's OIDC token", () => {
    it.each([
      ["a missing token", undefined],
      ["a forged token", "Bearer forged.token.value"],
      ["another scheme", "Basic dXNlcjpwYXNz"],
    ])(
      "refuses %s with nothing read or written",
      async (_case, authorization) => {
        const { store, google, deliver } = setup({
          [PLAY_TOKEN]: aPlaySubscription(),
        });

        await expect(
          deliver(
            aSubscriptionNotification(PURCHASED, PLAY_TOKEN, clock.getTime()),
            "m-1",
            { authorization },
          ),
        ).rejects.toMatchObject({ category: ErrorCategory.UNAUTHENTICATED });
        expect(google.calls).toEqual([]);
        expect(store.events).toEqual([]);
        expect(store.rows).toEqual([]);
      },
    );

    it("asks Pub/Sub to retry when Google's signing keys are unreachable", async () => {
      const { store, google, service } = setup();
      google.access.pushes.verify = async () => {
        throw new GooglePushRefused(true);
      };

      await expect(
        service.handleGooglePlayNotification({
          authorization: GENUINE_PUSH,
          body: aPush(aSubscriptionNotification(PURCHASED, PLAY_TOKEN, 1)),
        }),
      ).rejects.toMatchObject({ category: ErrorCategory.SERVICE_UNAVAILABLE });
      expect(store.events).toEqual([]);
    });

    it("checks the token before it reads the body", async () => {
      const { service } = setup();

      await expect(
        service.handleGooglePlayNotification({
          authorization: undefined,
          body: "not a push",
        }),
      ).rejects.toMatchObject({ category: ErrorCategory.UNAUTHENTICATED });
    });
  });

  it.each([
    ["a body that is not a Pub/Sub push", { notificationType: 4 }],
    ["a message without data", { message: { messageId: "m-1" } }],
    [
      "data that is not a notification",
      { message: { messageId: "m-1", data: "bm90IGpzb24=" } },
    ],
  ])("refuses %s", async (_case, body) => {
    const { store, service } = setup();

    await expect(
      service.handleGooglePlayNotification({
        authorization: GENUINE_PUSH,
        body,
      }),
    ).rejects.toMatchObject({ category: ErrorCategory.BAD_USER_INPUT });
    expect(store.events).toEqual([]);
  });

  it.each([
    [
      "Play Console's test",
      {
        packageName: "io.beancount.android",
        testNotification: { version: "1.0" },
      },
    ],
    [
      "a one-time product",
      {
        packageName: "io.beancount.android",
        oneTimeProductNotification: { notificationType: 1, purchaseToken: "t" },
      },
    ],
    ["a voided one-time product", aVoidedNotification(PLAY_TOKEN, 1, 2)],
    [
      "another app",
      aSubscriptionNotification(PURCHASED, PLAY_TOKEN, 1, "com.example.other"),
    ],
  ])("accepts %s and changes nothing", async (_case, notification) => {
    const { store, google, deliver } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
    });

    await deliver(notification);

    expect(google.calls).toEqual([]);
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("stores a new purchase for the account its ID names, acknowledged after it is stored", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
    });
    const ownerWhenAcknowledged: unknown[] = [];
    google.whenAcknowledging((token) =>
      ownerWhenAcknowledged.push(
        store.rows.find((row) => row.externalId === token)?.userId,
      ),
    );

    await notify(PURCHASED);

    expect(google.calls).toEqual(["read", "acknowledge premium"]);
    expect(ownerWhenAcknowledged).toEqual(["usr_alice"]);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      provider: StoreProvider.GOOGLE_PLAY,
      environment: StoreEnvironment.SANDBOX,
      status: StoreSubscriptionStatus.ACTIVE,
      acknowledgedAt: clock,
    });
    expect(store.events).toHaveLength(1);
    expect(store.events[0]).toMatchObject({
      provider: StoreProvider.GOOGLE_PLAY,
      environment: StoreEnvironment.SANDBOX,
      externalEventId: `${PURCHASED}-${clock.getTime()}`,
      attempts: 1,
      lastError: null,
    });
    expect(store.events[0].processedAt).not.toBeNull();
  });

  it("keeps the event's facts but never the purchase token", async () => {
    const { store, notify } = setup({ [PLAY_TOKEN]: aPlaySubscription() });

    await notify(PURCHASED);

    expect(store.events[0].payload).toEqual({
      kind: "SUBSCRIPTION_PURCHASED",
      eventTimeMillis: String(clock.getTime()),
      subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
      productId: "premium",
      basePlanId: "monthly",
      latestOrderId: "GPA.0000-0000-0000-00001",
    });
    expect(JSON.stringify(store.events)).not.toContain(PLAY_TOKEN);
  });

  it("is idempotent: a redelivered message reads Google but writes nothing", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
    });
    await notify(PURCHASED, PLAY_TOKEN, "m-dup");
    const rows = structuredClone(store.rows);
    const events = structuredClone(store.events);
    google.purchases[PLAY_TOKEN] = aPlaySubscription({ cancelled: true });

    await notify(PURCHASED, PLAY_TOKEN, "m-dup");

    expect(store.rows).toEqual(rows);
    expect(store.events).toEqual(events);
    expect(google.calls).toEqual(["read", "acknowledge premium", "read"]);
  });

  it("acts on what Google says now, never on the notification type", async () => {
    const { store, notify } = setup({ [PLAY_TOKEN]: aPlaySubscription() });

    // Told it was cancelled or expired, but Google still renews it.
    await notify(CANCELED, PLAY_TOKEN, "m-1");
    await notify(EXPIRED, PLAY_TOKEN, "m-2");

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      willRenew: true,
    });
  });

  it("records a cancellation Google confirms: no renewal, access to the period's end", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ acknowledged: true }),
    });
    await notify(PURCHASED, PLAY_TOKEN, "m-1");
    google.purchases[PLAY_TOKEN] = aPlaySubscription({
      cancelled: true,
      acknowledged: true,
    });
    clock = minutesAfterPurchase(3);

    await notify(CANCELED, PLAY_TOKEN, "m-2");

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      willRenew: false,
    });
    expect(grantedTier(store.rows[0], clock)).toBe(SubscriptionTier.PREMIUM);
  });

  it.each([
    [
      "a revocation",
      (time: number) => aSubscriptionNotification(REVOKED, PLAY_TOKEN, time),
    ],
    [
      "a voided purchase",
      (time: number) => aVoidedNotification(PLAY_TOKEN, time),
    ],
  ])(
    "ends access at %s's time once Google confirms the subscription ended",
    async (_case, notification) => {
      const { store, google, deliver } = setup({
        [PLAY_TOKEN]: aPlaySubscription({ acknowledged: true }),
      });
      await deliver(
        aSubscriptionNotification(PURCHASED, PLAY_TOKEN, clock.getTime()),
        "m-1",
      );
      const revokedAt = minutesAfterPurchase(3);
      google.purchases[PLAY_TOKEN] = aPlaySubscription({
        state: "SUBSCRIPTION_STATE_EXPIRED",
        acknowledged: true,
      });
      clock = minutesAfterPurchase(4);

      await deliver(notification(revokedAt.getTime()), "m-2");

      expect(store.rows[0]).toMatchObject({
        status: StoreSubscriptionStatus.REVOKED,
        revokedAt,
        accessEndsAt: revokedAt,
        willRenew: false,
      });
      expect(grantedTier(store.rows[0], clock)).toBeNull();

      // A later expiry notice keeps the revocation on record.
      clock = minutesAfterPurchase(10);
      await deliver(
        aSubscriptionNotification(EXPIRED, PLAY_TOKEN, clock.getTime()),
        "m-3",
      );
      expect(store.rows[0]).toMatchObject({
        status: StoreSubscriptionStatus.REVOKED,
        revokedAt,
      });
    },
  );

  it("keeps the plan when a refund left the subscription running", async () => {
    const { store, deliver } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ acknowledged: true }),
    });

    await deliver(aVoidedNotification(PLAY_TOKEN, clock.getTime()), "m-1");

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      revokedAt: null,
    });
  });

  it("never dates a revocation later than when it was processed", async () => {
    const { store, deliver } = setup({
      [PLAY_TOKEN]: aPlaySubscription({
        state: "SUBSCRIPTION_STATE_EXPIRED",
        acknowledged: true,
      }),
    });

    await deliver(
      aVoidedNotification(PLAY_TOKEN, clock.getTime() + 60 * 60_000),
      "m-1",
    );

    expect(store.rows[0].revokedAt).toEqual(clock);
  });

  it("stores a purchase whose account ID nobody has unclaimed, for the first account that confirms it (D9)", async () => {
    const { store, service, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ accountId: "google-deleted-account" }),
    });

    await notify(PURCHASED);
    expect(store.rows[0].userId).toBeNull();
    expect(grantedTier(store.rows[0], clock)).toBeNull();

    await service.confirmStorePurchase(
      { userId: "usr_alice", method: "session", scopes: new Set() },
      { provider: StoreProvider.GOOGLE_PLAY, purchaseToken: PLAY_TOKEN },
    );
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  it("gives a plan change to the owner of the purchase it replaced, and marks that one replaced (D6)", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ acknowledged: true }),
      "upgrade-token": aPlaySubscription({
        productId: "growth",
        basePlanId: "yearly",
        accountId: null,
        linkedPurchaseToken: PLAY_TOKEN,
      }),
    });
    await notify(PURCHASED, PLAY_TOKEN, "m-1");

    await notify(PURCHASED, "upgrade-token", "m-2");

    const [old, upgrade] = store.rows;
    expect(upgrade).toMatchObject({
      userId: "usr_alice",
      tier: SubscriptionTier.GROWTH,
      cycle: "year",
    });
    expect(old.replacedById).toBe(upgrade.id);
    expect(grantedTier(old, clock)).toBeNull();
    expect(grantedTier(upgrade, clock)).toBe(SubscriptionTier.GROWTH);
    expect(google.calls).toContain("acknowledge growth");
  });

  it("gives a resubscription from Play's subscriptions center to the expired purchase's account", async () => {
    const { store, notify } = setup({
      "resubscribed-token": aPlaySubscription({
        accountId: null,
        outOfAppPurchaseContext: {
          expiredPurchaseToken: PLAY_TOKEN,
          expiredExternalAccountIdentifiers: {
            obfuscatedExternalAccountId: "google-usr_alice",
          },
        },
      }),
    });

    await notify(PURCHASED, "resubscribed-token");

    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      acknowledgedAt: clock,
    });
  });

  it("accepts a notification for a purchase Google no longer knows, and writes nothing", async () => {
    const { store, notify } = setup();

    await expect(notify(EXPIRED, "expired-long-ago")).resolves.toBeUndefined();
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("asks Pub/Sub to retry, with nothing recorded, when Google cannot be read", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
    });
    google.failures.read = new GooglePlayError(false, 503);

    await expect(notify(PURCHASED)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(store.events).toEqual([]);
  });

  it("records a failed acknowledgement and finishes the work when the message comes again", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
    });
    google.failures.acknowledge = new GooglePlayError(false, 500);

    await expect(notify(PURCHASED, PLAY_TOKEN, "m-1")).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(store.events[0]).toMatchObject({
      processedAt: null,
      attempts: 1,
      lastError: "ServiceUnavailableError",
    });
    expect(store.rows[0].acknowledgedAt).toBeNull();

    delete google.failures.acknowledge;
    await notify(PURCHASED, PLAY_TOKEN, "m-1");

    expect(store.events).toHaveLength(1);
    expect(store.events[0]).toMatchObject({ attempts: 2, lastError: null });
    expect(store.rows[0].acknowledgedAt).toEqual(clock);
  });

  it("records the event but stores no row for a product outside the catalog", async () => {
    const { store, google, notify } = setup({
      [PLAY_TOKEN]: aPlaySubscription({ productId: "lifetime" }),
    });

    await notify(PURCHASED);

    expect(store.rows).toEqual([]);
    expect(store.events[0].processedAt).not.toBeNull();
    expect(google.calls).toEqual(["read"]);
  });

  it("refuses every push on a server without Google Play's key", async () => {
    const store = inMemoryStoreBilling();
    const service = storeBillingService(store.models, { now: clock });

    await expect(
      service.handleGooglePlayNotification({
        authorization: GENUINE_PUSH,
        body: aPush(aSubscriptionNotification(PURCHASED, PLAY_TOKEN, 1)),
      }),
    ).rejects.toMatchObject({ category: ErrorCategory.SERVICE_UNAVAILABLE });
    expect(store.events).toEqual([]);
  });
});
