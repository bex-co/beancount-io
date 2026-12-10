import { ErrorCategory } from "@/shared/errors";
import {
  GooglePlayError,
  type GooglePlaySubscription,
} from "../../client/google-play-api";
import { aPlaySubscription } from "../../client/__tests__/google-play-fixtures";
import {
  StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { aStoreSubscription } from "../../service/__tests__/test-fixtures";
import { cancelGooglePlayRenewals } from "../cancel-google-play-renewals";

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
  google: Record<string, GooglePlaySubscription | GooglePlayError> = {},
  cancelFails?: GooglePlayError,
) {
  const cancelled: string[] = [];
  const googlePlay = {
    subscription: jest.fn(async (token: string) => {
      const answer = google[token] ?? new GooglePlayError(true, 404);
      if (answer instanceof GooglePlayError) throw answer;
      return answer;
    }),
    cancelRenewal: jest.fn(async (token: string) => {
      if (cancelFails) throw cancelFails;
      cancelled.push(token);
    }),
  };
  const run = (access: typeof googlePlay | null = googlePlay) =>
    cancelGooglePlayRenewals(
      {
        models: {
          storeSubscription: {
            findByUserId: async (_db: unknown, userId: string) =>
              rows.filter((row) => row.userId === userId),
          },
        } as never,
        db: {} as never,
        googlePlay: access,
      },
      USER,
    );
  return { googlePlay, cancelled, run };
}

describe("cancelGooglePlayRenewals (ADR 001 D10)", () => {
  it("cancels a subscription Google says still renews", async () => {
    const { run, cancelled } = setup([playRow()], {
      "play-token": aPlaySubscription(),
    });

    await run();

    expect(cancelled).toEqual(["play-token"]);
  });

  it("cancels a sandbox (license tester) subscription too", async () => {
    const { run, cancelled } = setup(
      [playRow({ environment: "SANDBOX" as StoreSubscription["environment"] })],
      { "play-token": aPlaySubscription({ testPurchase: {} }) },
    );

    await run();

    expect(cancelled).toEqual(["play-token"]);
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
      const { run, cancelled, googlePlay } = setup([playRow()], {
        "play-token": current,
      });

      await run();

      expect(googlePlay.subscription).toHaveBeenCalledWith("play-token");
      expect(cancelled).toEqual([]);
    },
  );

  it("skips a token Google no longer knows: nothing bills under it", async () => {
    const { run, cancelled } = setup([playRow()]);

    await expect(run()).resolves.toBeUndefined();
    expect(cancelled).toEqual([]);
  });

  it("asks Google nothing about finished, replaced or App Store rows", async () => {
    const { run, googlePlay } = setup([
      playRow({ status: StoreSubscriptionStatus.EXPIRED }),
      playRow({ status: StoreSubscriptionStatus.REVOKED }),
      playRow({ replacedById: "ssub_newer" }),
      aStoreSubscription({ userId: USER }),
      playRow({ userId: "usr_other" }),
    ]);

    await run(null);

    expect(googlePlay.subscription).not.toHaveBeenCalled();
  });

  it.each([
    ["the read", { read: new GooglePlayError(false, 503) }],
    ["the cancellation", { cancel: new GooglePlayError(false, 500) }],
    [
      "the cancellation, refused by credentials",
      { cancel: new GooglePlayError(false, 401) },
    ],
  ])(
    "stops with a retryable error when %s fails",
    async (
      _case,
      { read, cancel }: { read?: GooglePlayError; cancel?: GooglePlayError },
    ) => {
      const { run } = setup(
        [playRow()],
        { "play-token": read ?? aPlaySubscription() },
        cancel,
      );

      await expect(run()).rejects.toMatchObject({
        category: ErrorCategory.SERVICE_UNAVAILABLE,
        metadata: { service: "Google Play", retryAfter: 60 },
      });
    },
  );

  it("stops with a retryable error on a server without the key", async () => {
    const { run } = setup([playRow()]);

    await expect(run(null)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
  });
});
