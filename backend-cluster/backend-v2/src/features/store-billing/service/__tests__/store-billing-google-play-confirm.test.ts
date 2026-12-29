import { SubscriptionTier } from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import { ErrorCategory } from "@/shared/errors";
import { GooglePlayError } from "../../client/google-play-api";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  PLAY_RENEWS_AT,
  PLAY_TOKEN,
  type PlayFixtureOptions,
  REPLACED_PLAY_TOKEN,
  theReplacedPlaySubscription,
} from "../../client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { planBilling } from "../plan-billing";
import { grantedTier } from "../store-subscription-grant";
import { fakeGooglePlay } from "./google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";

/** Between the fixture purchase and its first accelerated renewal. */
const NOW = minutesAfterPurchase(2);

const alice: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};
const bob: Identity = {
  userId: "usr_bob",
  method: "session",
  scopes: new Set(),
};

function setup(
  purchases: Record<string, ReturnType<typeof aPlaySubscription>>,
) {
  const store = inMemoryStoreBilling({
    usr_alice: "alice@example.com",
    usr_bob: "bob@example.org",
  });
  // The fixture's account ID is Alice's; Bob has his own.
  store.identify("usr_alice", "00000000-0000-4000-8000-0000000000a1");
  store.identify("usr_bob", "00000000-0000-4000-8000-0000000000b1");
  const google = fakeGooglePlay(purchases);
  const service = storeBillingService(store.models, {
    googlePlay: google.access,
    now: NOW,
  });
  const confirm = (identity: Identity, purchaseToken = PLAY_TOKEN) =>
    service.confirmStorePurchase(identity, {
      provider: StoreProvider.GOOGLE_PLAY,
      purchaseToken,
    });
  return { store, google, service, confirm };
}

const confirmed = (options: PlayFixtureOptions) =>
  setup({ [PLAY_TOKEN]: aPlaySubscription(options) });

describe("confirmStorePurchase for Google Play (ADR 001 D7, D8, D9)", () => {
  it("stores a license tester's purchase as an active sandbox row that grants its tier", async () => {
    const { store, confirm } = confirmed({});

    const view = await confirm(alice);

    expect(view).toEqual({
      provider: StoreProvider.GOOGLE_PLAY,
      environment: StoreEnvironment.SANDBOX,
      productId: "growth",
      tier: SubscriptionTier.GROWTH,
      interval: "month",
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: PLAY_RENEWS_AT,
      willRenew: true,
      grantsPlan: true,
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      externalId: PLAY_TOKEN,
      basePlanId: "monthly",
      providerStatus: "SUBSCRIPTION_STATE_ACTIVE",
      replacedById: null,
      revokedAt: null,
    });
    expect(grantedTier(store.rows[0], NOW)).toBe(SubscriptionTier.GROWTH);
  });

  it("records a real purchase as production, apart from test purchases", async () => {
    const { store, confirm } = confirmed({ testPurchase: null });

    await confirm(alice);

    expect(store.rows[0].environment).toBe(StoreEnvironment.PRODUCTION);
  });

  it.each([
    [
      "a pending purchase grants nothing yet",
      { state: "SUBSCRIPTION_STATE_PENDING" },
      {
        status: "PENDING",
        accessEndsAt: null,
        willRenew: false,
        grants: false,
      },
    ],
    [
      "a subscription in its grace period keeps the plan",
      { state: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" },
      { status: "GRACE", willRenew: true, grants: true },
    ],
    [
      "account hold removes the plan but still renews once paid",
      {
        state: "SUBSCRIPTION_STATE_ON_HOLD",
        expiryTime: "2026-12-10T17:59:00.000Z",
      },
      { status: "ON_HOLD", willRenew: true, grants: false },
    ],
    [
      "a paused subscription, which should not exist, is on hold (D9)",
      { state: "SUBSCRIPTION_STATE_PAUSED" },
      { status: "ON_HOLD", grants: false },
    ],
    [
      "a cancelled subscription keeps the plan until it expires",
      { cancelled: true },
      {
        status: "ACTIVE",
        accessEndsAt: PLAY_RENEWS_AT,
        willRenew: false,
        grants: true,
      },
    ],
    [
      "a cancelled subscription past its expiry has expired",
      { cancelled: true, expiryTime: "2026-12-10T18:01:00.000Z" },
      { status: "EXPIRED", willRenew: false, grants: false },
    ],
    [
      "an expired subscription grants nothing",
      {
        state: "SUBSCRIPTION_STATE_EXPIRED",
        expiryTime: "2026-12-10T18:01:00.000Z",
      },
      { status: "EXPIRED", willRenew: false, grants: false },
    ],
    [
      "a pending purchase whose payment never came grants nothing",
      { state: "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED" },
      { status: "EXPIRED", willRenew: false, grants: false },
    ],
  ])("%s", async (_case, options, expected) => {
    const { store, confirm } = confirmed(options);

    const view = await confirm(alice);

    const { grants, ...fields } = expected;
    expect(view).toMatchObject({ ...fields, grantsPlan: grants });
    expect(grantedTier(store.rows[0], NOW) !== null).toBe(grants);
  });

  it("records a deferred plan change as the pending product", async () => {
    const { store, confirm } = confirmed({ deferredProductId: "premium" });

    await confirm(alice);

    expect(store.rows[0].pendingProductId).toBe("premium");
  });

  it.each([
    ["a subscription outside the catalog", { productId: "lifetime" }],
    [
      "Organization yearly, which Google Play does not sell (D1)",
      { productId: "organization", basePlanId: "yearly" },
    ],
  ])("refuses %s with nothing written", async (_case, options) => {
    const { store, google, confirm } = confirmed(options);

    await expect(confirm(alice)).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: { field: "purchaseToken" },
    });
    expect(store.rows).toEqual([]);
    expect(google.calls).toEqual(["read"]);
  });

  it("refuses a token Google does not know for this app, with nothing written", async () => {
    const { store, confirm } = setup({});

    await expect(
      confirm(alice, "someone-elses-app-token"),
    ).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: { field: "purchaseToken" },
    });
    expect(store.rows).toEqual([]);
  });

  it("refuses a purchase whose account ID names another account, and records it for that account", async () => {
    const { store, google, service, confirm } = confirmed({
      acknowledged: false,
    });

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: {
        reason: "PURCHASE_OWNED_ELSEWHERE",
        provider: StoreProvider.GOOGLE_PLAY,
        ownerEmail: "a***@e***.com",
      },
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      externalId: PLAY_TOKEN,
      acknowledgedAt: NOW,
    });
    expect(google.calls).toEqual(["read", "acknowledge growth"]);
    await expect(service.grantedStoreTiers("usr_alice")).resolves.toEqual([
      SubscriptionTier.GROWTH,
    ]);
    await expect(service.grantedStoreTiers("usr_bob")).resolves.toEqual([]);

    // Presented again, it is refused again and changes nothing.
    const before = structuredClone(store.rows);
    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });
    expect(store.rows).toEqual(before);
  });

  it("asks for a retry when the purchase cannot be recorded for its buyer", async () => {
    const { store, google, confirm } = confirmed({ acknowledged: false });
    jest
      .spyOn(store.models.storeSubscription, "upsert")
      .mockRejectedValueOnce(new Error("connection terminated"));

    const refused = await confirm(bob).catch((error: unknown) => error);

    expect(refused).toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
      metadata: { retryAfter: 60 },
    });
    expect(refused).not.toHaveProperty("metadata.ownerEmail");
    expect(store.rows).toEqual([]);
    // Google still refunds a purchase nobody recorded.
    expect(google.calls).toEqual(["read"]);
  });

  it("still refuses a purchase recorded for its buyer that Google will not acknowledge", async () => {
    const { store, google, confirm } = confirmed({ acknowledged: false });
    google.failures.acknowledge = new GooglePlayError(true, 400);

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: { ownerEmail: "a***@e***.com" },
    });
    // Left unacknowledged for the reconciliation.
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      acknowledgedAt: null,
    });
  });

  it("keeps a revoked purchase revoked when another account presents it", async () => {
    const { store, confirm } = confirmed({});
    await confirm(alice);
    const revokedAt = minutesAfterPurchase(1);
    store.rows[0].revokedAt = revokedAt;

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      status: StoreSubscriptionStatus.REVOKED,
      revokedAt,
    });
  });

  it("gives a purchase with no known account ID to the account that presents it", async () => {
    const { store, confirm } = confirmed({ accountId: null });

    await confirm(bob);

    expect(store.rows[0].userId).toBe("usr_bob");
  });

  it("never transfers a purchase another account already claimed", async () => {
    const { store, confirm } = confirmed({ accountId: null });
    await confirm(alice);

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: { ownerEmail: "a***@e***.com" },
    });
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  it("stores newer state for the account that already claimed a purchase before refusing another", async () => {
    const { store, google, confirm } = confirmed({ accountId: null });
    await confirm(alice);
    google.purchases[PLAY_TOKEN] = aPlaySubscription({
      accountId: null,
      state: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
    });

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: { ownerEmail: "a***@e***.com" },
    });

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      status: StoreSubscriptionStatus.GRACE,
    });
  });

  it("acknowledges the purchase only after its row is stored", async () => {
    const { store, google, confirm } = confirmed({ acknowledged: false });
    const storedWhenAcknowledged: unknown[] = [];
    google.whenAcknowledging((token) =>
      storedWhenAcknowledged.push(
        store.rows.find((row) => row.externalId === token)?.userId,
      ),
    );

    await confirm(alice);

    expect(google.calls).toEqual(["read", "acknowledge growth"]);
    expect(storedWhenAcknowledged).toEqual(["usr_alice"]);
    expect(store.rows[0].acknowledgedAt).toEqual(NOW);
  });

  it("is idempotent: a second confirmation acknowledges nothing again", async () => {
    const { store, google, confirm } = confirmed({ acknowledged: false });

    const first = await confirm(alice);
    const second = await confirm(alice);

    expect(second).toEqual(first);
    expect(store.rows).toHaveLength(1);
    expect(google.calls).toEqual(["read", "acknowledge growth", "read"]);
    expect(store.rows[0].acknowledgedAt).toEqual(NOW);
  });

  it("does not acknowledge a pending purchase", async () => {
    const { google, store, confirm } = confirmed({
      state: "SUBSCRIPTION_STATE_PENDING",
    });

    await confirm(alice);

    expect(google.calls).toEqual(["read"]);
    expect(store.rows[0].acknowledgedAt).toBeNull();
  });

  it("records a purchase Google already counts acknowledged without acknowledging it", async () => {
    const { google, store, confirm } = confirmed({ acknowledged: true });

    await confirm(alice);

    expect(google.calls).toEqual(["read"]);
    expect(store.rows[0].acknowledgedAt).toEqual(NOW);
  });

  it("keeps the row and asks for a retry when the acknowledgement fails", async () => {
    const { google, store, confirm } = confirmed({ acknowledged: false });
    google.failures.acknowledge = new GooglePlayError(false, 503);

    await expect(confirm(alice)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
      metadata: { service: "Google Play", retryAfter: 60 },
    });
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      acknowledgedAt: null,
    });

    // The app retries: the purchase is acknowledged then.
    delete google.failures.acknowledge;
    await confirm(alice);
    expect(store.rows[0].acknowledgedAt).toEqual(NOW);
  });

  it("accepts an acknowledgement another request made first", async () => {
    const { google, store, confirm } = confirmed({ acknowledged: false });
    google.whenAcknowledging((token) => {
      google.purchases[token].acknowledgementState =
        "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
    });
    google.failures.acknowledge = new GooglePlayError(true, 400);

    await confirm(alice);

    expect(store.rows[0].acknowledgedAt).toEqual(NOW);
  });

  it("marks the purchase a plan change replaced, which then grants nothing (D6)", async () => {
    const { store, google, confirm } = setup({
      [REPLACED_PLAY_TOKEN]: theReplacedPlaySubscription(),
      [PLAY_TOKEN]: aPlaySubscription({ acknowledged: false }),
    });
    await confirm(alice, REPLACED_PLAY_TOKEN);
    google.purchases[REPLACED_PLAY_TOKEN] = theReplacedPlaySubscription({
      state: "SUBSCRIPTION_STATE_EXPIRED",
      acknowledged: true,
    });

    const upgraded = await confirm(alice);

    const [old, current] = store.rows;
    expect(old.replacedById).toBe(current.id);
    expect(grantedTier(old, NOW)).toBeNull();
    expect(upgraded).toMatchObject({
      tier: SubscriptionTier.GROWTH,
      grantsPlan: true,
    });

    // A later read of the old purchase never undoes the replacement.
    await confirm(alice, REPLACED_PLAY_TOKEN);
    expect(store.rows[0].replacedById).toBe(current.id);
  });

  it.each([
    ["carries no account ID", { accountId: null }],
    ["carries an account ID nobody has", { accountId: "gone" }],
    [
      "was bought again in Play's subscriptions center",
      {
        accountId: null,
        linkedPurchaseToken: null,
        outOfAppPurchaseContext: { expiredPurchaseToken: REPLACED_PLAY_TOKEN },
      },
    ],
  ])(
    "keeps a replacement that %s with the replaced purchase's owner",
    async (_case, options) => {
      const { store, service, confirm } = setup({
        [REPLACED_PLAY_TOKEN]: theReplacedPlaySubscription(),
        [PLAY_TOKEN]: aPlaySubscription(options),
      });
      await confirm(alice, REPLACED_PLAY_TOKEN);

      await expect(confirm(bob)).rejects.toMatchObject({
        category: ErrorCategory.CONFLICT,
        metadata: {
          reason: "PURCHASE_OWNED_ELSEWHERE",
          ownerEmail: "a***@e***.com",
        },
      });

      expect(store.rows.map((row) => row.userId)).toEqual([
        "usr_alice",
        "usr_alice",
      ]);
      await expect(service.grantedStoreTiers("usr_alice")).resolves.toContain(
        SubscriptionTier.GROWTH,
      );
      await expect(service.grantedStoreTiers("usr_bob")).resolves.toEqual([]);
      await expect(confirm(alice)).resolves.toMatchObject({ grantsPlan: true });
    },
  );

  it("keeps a replacement with its stored owner when the replaced purchase is claimed later", async () => {
    const { store, confirm } = setup({
      [REPLACED_PLAY_TOKEN]: theReplacedPlaySubscription({ accountId: null }),
      [PLAY_TOKEN]: aPlaySubscription({ accountId: null }),
    });
    await confirm(bob);
    await confirm(alice, REPLACED_PLAY_TOKEN);

    await expect(confirm(bob)).resolves.toMatchObject({ grantsPlan: true });

    expect(
      store.rows.find((row) => row.externalId === PLAY_TOKEN)?.userId,
    ).toBe("usr_bob");
  });

  it("applies a cycle change within one subscription at once, to the old expiry (D6)", async () => {
    // Play takes only `without-proration` between one subscription's base
    // plans: the new purchase names the old one, and its new base plan runs
    // to the old expiry, when its own price is first charged.
    const { store, confirm } = setup({
      [PLAY_TOKEN]: aPlaySubscription(),
      "cycle-token": aPlaySubscription({
        basePlanId: "yearly",
        linkedPurchaseToken: PLAY_TOKEN,
      }),
    });
    await confirm(alice);

    const changed = await confirm(alice, "cycle-token");

    const [old, current] = store.rows;
    expect(old.replacedById).toBe(current.id);
    expect(changed).toMatchObject({
      productId: "growth",
      tier: SubscriptionTier.GROWTH,
      interval: "year",
      accessEndsAt: PLAY_RENEWS_AT,
      willRenew: true,
      grantsPlan: true,
    });
    expect(
      planBilling(store.rows, { held: 0, renewing: 0 }, NOW).store,
    ).toMatchObject({
      productId: "growth",
      interval: "year",
      accessEndsAt: PLAY_RENEWS_AT,
      willRenew: true,
      scheduledChange: null,
    });
  });

  it("leaves the old purchase alone while its replacement's payment is pending", async () => {
    const { store, confirm } = setup({
      [REPLACED_PLAY_TOKEN]: theReplacedPlaySubscription(),
      [PLAY_TOKEN]: aPlaySubscription({ state: "SUBSCRIPTION_STATE_PENDING" }),
    });
    await confirm(alice, REPLACED_PLAY_TOKEN);

    await confirm(alice);

    expect(store.rows[0].replacedById).toBeNull();
    expect(grantedTier(store.rows[0], NOW)).toBe(SubscriptionTier.PREMIUM);
  });

  it.each([
    ["Google cannot be reached", new GooglePlayError(false, 503)],
    [
      "Google refuses the backend's credentials",
      new GooglePlayError(false, 401),
    ],
  ])("asks for a retry when %s, with nothing written", async (_case, error) => {
    const { store, google, confirm } = confirmed({});
    google.failures.read = error;

    await expect(confirm(alice)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(store.rows).toEqual([]);
  });

  it("asks for a retry on a server without Google Play's key", async () => {
    const store = inMemoryStoreBilling();
    const service = storeBillingService(store.models, { now: NOW });

    await expect(
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.GOOGLE_PLAY,
        purchaseToken: PLAY_TOKEN,
      }),
    ).rejects.toMatchObject({ category: ErrorCategory.SERVICE_UNAVAILABLE });
  });

  it("refuses a Google Play purchase without its token before asking Google", async () => {
    const { google, service } = confirmed({});

    await expect(
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.GOOGLE_PLAY,
        purchaseToken: " ",
      }),
    ).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: { field: "purchaseToken" },
    });
    expect(google.calls).toEqual([]);
  });

  it("asks Google nothing for a credential that may not manage billing", async () => {
    const { google, store, confirm } = confirmed({});

    await expect(confirm({ ...alice, method: "apikey" })).rejects.toMatchObject(
      { category: ErrorCategory.FORBIDDEN },
    );
    expect(google.calls).toEqual([]);
    expect(store.rows).toEqual([]);
  });
});
