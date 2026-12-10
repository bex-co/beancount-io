import { ErrorCategory } from "@/shared/errors";
import {
  GooglePlayError,
  type GooglePlaySubscription,
} from "../../client/google-play-api";
import { aPlaySubscription } from "../../client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { fakeGooglePlay } from "./google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";
import { aStoreSubscription } from "./test-fixtures";

const USER = "usr_ada";

const playRow = (overrides: Partial<StoreSubscription> = {}) =>
  aStoreSubscription({
    userId: USER,
    provider: StoreProvider.GOOGLE_PLAY,
    externalId: "play-token",
    productId: "premium",
    basePlanId: "monthly",
    ...overrides,
  });

function setup(
  rows: StoreSubscription[],
  purchases: Record<string, GooglePlaySubscription> = {},
) {
  const store = inMemoryStoreBilling();
  store.rows.push(...rows);
  const google = fakeGooglePlay(purchases);
  const service = (withKey = true) =>
    storeBillingService(store.models, {
      googlePlay: withKey ? google.access : null,
      now: new Date("2026-12-10T18:02:00.000Z"),
    });
  return {
    google,
    cancel: (withKey?: boolean) =>
      service(withKey).cancelGooglePlayRenewals(USER),
  };
}

describe("cancelGooglePlayRenewals (ADR 001 D10)", () => {
  it("cancels a subscription Google says still renews", async () => {
    const { google, cancel } = setup([playRow()], {
      "play-token": aPlaySubscription(),
    });

    await cancel();

    expect(google.calls).toEqual(["read", "cancel play-token"]);
  });

  it("cancels a sandbox (license tester) subscription too", async () => {
    const { google, cancel } = setup(
      [playRow({ environment: StoreEnvironment.SANDBOX })],
      { "play-token": aPlaySubscription() },
    );

    await cancel();

    expect(google.calls).toContain("cancel play-token");
  });

  it.each([
    ["the user already cancelled", aPlaySubscription({ cancelled: true })],
    ["it expired", aPlaySubscription({ state: "SUBSCRIPTION_STATE_EXPIRED" })],
    [
      "its payment is still pending",
      aPlaySubscription({ state: "SUBSCRIPTION_STATE_PENDING" }),
    ],
  ])(
    "re-reads a stale row and leaves it alone when %s",
    async (_case, current) => {
      const { google, cancel } = setup([playRow()], { "play-token": current });

      await cancel();

      expect(google.calls).toEqual(["read"]);
    },
  );

  it.each([
    ["on hold", "SUBSCRIPTION_STATE_ON_HOLD"],
    ["paused", "SUBSCRIPTION_STATE_PAUSED"],
    ["in its grace period", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"],
  ])(
    "cancels a subscription %s, which bills once payment comes",
    async (_case, state) => {
      const { google, cancel } = setup([playRow()], {
        "play-token": aPlaySubscription({ state }),
      });

      await cancel();

      expect(google.calls).toContain("cancel play-token");
    },
  );

  it("skips a token Google no longer knows: nothing bills under it", async () => {
    const { google, cancel } = setup([playRow()]);

    await expect(cancel()).resolves.toBeUndefined();
    expect(google.calls).toEqual(["read"]);
  });

  it("asks Google nothing about finished, replaced, App Store or others' rows", async () => {
    const { google, cancel } = setup([
      playRow({ status: StoreSubscriptionStatus.EXPIRED }),
      playRow({ status: StoreSubscriptionStatus.REVOKED }),
      playRow({ replacedById: "ssub_newer" }),
      aStoreSubscription({ userId: USER }),
      playRow({ userId: "usr_other" }),
    ]);

    // Without a key, too: there is nothing to cancel.
    await cancel(false);

    expect(google.calls).toEqual([]);
  });

  it.each([
    ["the read", "read" as const, 503],
    ["the cancellation", "cancel" as const, 500],
    ["the cancellation, refused by credentials", "cancel" as const, 401],
  ])(
    "stops with a retryable error when %s fails",
    async (_case, call, status) => {
      const { google, cancel } = setup([playRow()], {
        "play-token": aPlaySubscription(),
      });
      google.failures[call] = new GooglePlayError(false, status);

      await expect(cancel()).rejects.toMatchObject({
        category: ErrorCategory.SERVICE_UNAVAILABLE,
        metadata: { service: "Google Play", retryAfter: 60 },
      });
    },
  );

  it("stops with a retryable error on a server without the key", async () => {
    const { google, cancel } = setup([playRow()]);

    await expect(cancel(false)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(google.calls).toEqual([]);
  });
});
