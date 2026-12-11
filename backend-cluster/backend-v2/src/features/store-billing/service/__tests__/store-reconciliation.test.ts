import { register } from "prom-client";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import {
  storeBillingAcknowledgementFailuresTotal,
  storeBillingReconciledTotal,
  storeBillingReconciliationMismatchesTotal,
} from "@/metrics/metrics-definitions";
import type {
  AppStoreSubscriptionRead,
  IAppStoreSubscriptionReader,
} from "../../client/app-store-api";
import {
  aRenewalInfo,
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
} from "../../client/__tests__/google-play-fixtures";
import {
  StoreEnvironment,
  StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import type { ReconciliationSummary } from "../store-reconciliation";
import { grantedTier } from "../store-subscription-grant";
import { fakeGooglePlay } from "./google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";
import { counted } from "@/metrics/__tests__/metric-values";
import { aStoreSubscription } from "./test-fixtures";

/*
 * Reconciliation (ADR 001 D12): a notification the backend never received
 * is made good by re-reading the store, hourly for the rows most likely to
 * have changed and daily for every active row.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (base: Date, offset: number) => new Date(base.getTime() + offset);

const alice: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};

const nothing: ReconciliationSummary = {
  confirmed: 0,
  corrected: 0,
  gone: 0,
  skipped: 0,
  failed: 0,
};

beforeEach(() => register.resetMetrics());

/** A clock the test moves. */
function clock(start: Date) {
  let now = start;
  return {
    now: () => now,
    set(to: Date) {
      now = to;
    },
  };
}

const mismatches = (labels: Record<string, string>) =>
  counted(storeBillingReconciliationMismatchesTotal, labels);

/** An App Store reader that knows no subscription, and records each read. */
const emptyReader = () => ({
  read: jest.fn(
    async (
      _environment: StoreEnvironment,
      _originalTransactionId: string,
    ): Promise<AppStoreSubscriptionRead | null> => null,
  ),
});

describe("Google Play reconciliation", () => {
  const PURCHASED = minutesAfterPurchase(0);
  /** A real (not license-tester) first purchase of Growth monthly. */
  const bought = (options: PlayFixtureOptions = {}) =>
    aPlaySubscription({
      testPurchase: null,
      linkedPurchaseToken: null,
      expiryTime: at(PURCHASED, 30 * DAY).toISOString(),
      ...options,
    });

  function setup(subscription: GooglePlaySubscription) {
    const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
    store.identify("usr_alice", "00000000-0000-4000-8000-0000000000a1");
    const google = fakeGooglePlay({ [PLAY_TOKEN]: subscription });
    const time = clock(minutesAfterPurchase(2));
    const service = storeBillingService(store.models, {
      googlePlay: google.access,
      now: time.now,
    });
    const confirm = () =>
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.GOOGLE_PLAY,
        purchaseToken: PLAY_TOKEN,
      });
    return { store, google, service, time, confirm };
  }

  it("restores a plan whose renewal notification was dropped, on the next hourly run", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    // Google renews the plan; its SUBSCRIPTION_RENEWED never arrives.
    const renewedTo = at(PURCHASED, 60 * DAY);
    google.purchases[PLAY_TOKEN] = bought({
      expiryTime: renewedTo.toISOString(),
    });
    time.set(at(PURCHASED, 30 * DAY + HOUR));
    expect(grantedTier(store.rows[0], time.now())).toBeNull();

    const summary = await service.reconcile("hourly");

    expect(summary).toEqual({ ...nothing, corrected: 1 });
    expect(store.rows[0].accessEndsAt).toEqual(renewedTo);
    expect(grantedTier(store.rows[0], time.now())).toBe(
      SubscriptionTier.GROWTH,
    );
    expect(
      await mismatches({
        run: "hourly",
        provider: StoreProvider.GOOGLE_PLAY,
        environment: StoreEnvironment.PRODUCTION,
        affects_plan: "true",
      }),
    ).toBe(1);
  });

  it("is safe to run twice: a row the store confirms is not written or counted again", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    google.purchases[PLAY_TOKEN] = bought({
      expiryTime: at(PURCHASED, 60 * DAY).toISOString(),
    });
    time.set(at(PURCHASED, 30 * DAY + HOUR));
    await service.reconcile("hourly");
    const corrected = { ...store.rows[0] };

    time.set(at(PURCHASED, 30 * DAY + 2 * HOUR));
    const again = await service.reconcile("hourly");

    expect(again).toEqual({ ...nothing, confirmed: 1 });
    expect(store.rows[0]).toEqual({
      ...corrected,
      lastVerifiedAt: time.now(),
    });
    expect(await mismatches({})).toBe(1);
    expect(
      await counted(storeBillingReconciledTotal, {
        run: "hourly",
        outcome: "confirmed",
      }),
    ).toBe(1);
  });

  it("leaves a row the store confirms out of the next hourly run once its change has settled", async () => {
    const { service, time, confirm, google } = setup(bought());
    await confirm();
    google.calls.length = 0;

    // Within two hours of the confirmation the row is still re-read; after
    // that, an unchanged row that is not near its end is left to the sweep.
    time.set(at(minutesAfterPurchase(2), HOUR));
    expect(await service.reconcile("hourly")).toEqual({
      ...nothing,
      confirmed: 1,
    });
    time.set(at(minutesAfterPurchase(2), 3 * HOUR));
    expect(await service.reconcile("hourly")).toEqual(nothing);
    expect(google.calls).toEqual(["read"]);
  });

  it("ends a plan whose revocation notification was dropped, on the daily sweep", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    // Google revoked it on day 3; neither notification arrived.
    google.purchases[PLAY_TOKEN] = bought({
      state: "SUBSCRIPTION_STATE_EXPIRED",
      expiryTime: at(PURCHASED, 3 * DAY).toISOString(),
    });
    time.set(at(PURCHASED, 10 * DAY));

    // Unchanged for days and far from its end: not the hourly run's.
    expect(await service.reconcile("hourly")).toEqual(nothing);
    expect(grantedTier(store.rows[0], time.now())).toBe(
      SubscriptionTier.GROWTH,
    );

    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      corrected: 1,
    });
    expect(store.rows[0].status).toBe(StoreSubscriptionStatus.EXPIRED);
    expect(grantedTier(store.rows[0], time.now())).toBeNull();
    expect(await mismatches({ run: "daily", affects_plan: "true" })).toBe(1);
  });

  it("counts a correction that leaves the plan as it was apart", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    // The user turned renewal off; SUBSCRIPTION_CANCELED was dropped.
    google.purchases[PLAY_TOKEN] = bought({ cancelled: true });
    time.set(at(PURCHASED, 10 * DAY));

    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      corrected: 1,
    });
    expect(store.rows[0].willRenew).toBe(false);
    expect(grantedTier(store.rows[0], time.now())).toBe(
      SubscriptionTier.GROWTH,
    );
    expect(await mismatches({ affects_plan: "false" })).toBe(1);
    expect(await mismatches({ affects_plan: "true" })).toBe(0);
  });

  it("acknowledges a verified purchase the confirmation failed to acknowledge", async () => {
    const { store, google, service, time, confirm } = setup(
      bought({ acknowledged: false }),
    );
    google.failures.acknowledge = new GooglePlayError(false, 503);
    await expect(confirm()).rejects.toThrow();
    expect(store.rows[0].acknowledgedAt).toBeNull();
    expect(
      await counted(storeBillingAcknowledgementFailuresTotal, {
        stage: "purchase",
      }),
    ).toBe(1);

    delete google.failures.acknowledge;
    google.calls.length = 0;
    // A day later: Google refunds a purchase left unacknowledged for three.
    time.set(at(PURCHASED, DAY));
    await service.reconcile("hourly");

    expect(google.calls).toEqual(["read", "acknowledge growth"]);
    expect(store.rows[0].acknowledgedAt).toEqual(time.now());
    expect(google.purchases[PLAY_TOKEN].acknowledgementState).toBe(
      "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    );
  });

  it("counts an acknowledgement that fails again, and leaves the row for the next run", async () => {
    const { store, google, service, time, confirm } = setup(
      bought({ acknowledged: false }),
    );
    google.failures.acknowledge = new GooglePlayError(false, 503);
    await expect(confirm()).rejects.toThrow();
    time.set(at(PURCHASED, DAY));

    expect(await service.reconcile("hourly")).toEqual({
      ...nothing,
      failed: 1,
    });
    expect(
      await counted(storeBillingAcknowledgementFailuresTotal, {
        stage: "reconciliation",
      }),
    ).toBe(1);
    expect(store.rows[0].acknowledgedAt).toBeNull();
  });

  it("leaves a purchase Google no longer knows as it is", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    const stored = { ...store.rows[0] };
    delete google.purchases[PLAY_TOKEN];
    time.set(at(PURCHASED, 10 * DAY));

    expect(await service.reconcile("daily")).toEqual({ ...nothing, gone: 1 });
    expect(store.rows[0]).toEqual(stored);
  });

  it("goes on past a row it cannot read", async () => {
    const { store, google, service, time, confirm } = setup(bought());
    await confirm();
    const OTHER = "fixture-play-token.other.0003";
    store.rows.push(
      aStoreSubscription({
        id: "ssub_0",
        provider: StoreProvider.GOOGLE_PLAY,
        externalId: OTHER,
        productId: "growth",
        basePlanId: "monthly",
        cycle: "month",
        acknowledgedAt: PURCHASED,
        accessEndsAt: at(PURCHASED, 30 * DAY),
      }),
    );
    const read = google.access.publisher.subscription;
    google.access.publisher.subscription = async (token) => {
      if (token === OTHER) throw new GooglePlayError(false, 503);
      return read(token);
    };
    time.set(at(PURCHASED, 10 * DAY));

    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      confirmed: 1,
      failed: 1,
    });
  });

  it("skips Google Play rows on a server without the Play key", async () => {
    const { store, service, time, confirm } = setup(bought());
    await confirm();
    const keyless = storeBillingService(store.models, { now: time.now });

    expect(await keyless.reconcile("daily")).toEqual({
      ...nothing,
      skipped: 1,
    });
    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      confirmed: 1,
    });
  });
});

describe("App Store reconciliation", () => {
  const chain = testChain();
  const PURCHASED = new Date(aTransaction().purchaseDate);
  const EXPIRES = aTransaction().expiresDate;

  /** Apple's word on the fixture subscription, signed at `signedDate`. */
  const statusRead = (
    signedDate: number,
    transaction: Record<string, unknown> = {},
  ) => ({
    status: 1,
    signedTransactionInfo: chain.sign(
      aTransaction({ signedDate, ...transaction }),
    ),
    signedRenewalInfo: chain.sign(aRenewalInfo({ signedDate })),
  });

  it("restores a plan whose DID_RENEW notification was dropped", async () => {
    const store = inMemoryStoreBilling();
    store.identify("usr_alice", aTransaction().appAccountToken);
    let apple = statusRead(aTransaction().signedDate);
    const reader: IAppStoreSubscriptionReader = {
      read: jest.fn(async () => apple),
    };
    const time = clock(at(PURCHASED, 6 * HOUR));
    const service = storeBillingService(store.models, {
      appStore: { verifier: testVerifier(chain), reader },
      now: time.now,
    });
    await service.confirmStorePurchase(alice, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(aTransaction()),
    });

    // Apple renews it for a day; DID_RENEW never arrives.
    apple = statusRead(EXPIRES, {
      transactionId: "2000000000000003",
      purchaseDate: EXPIRES,
      expiresDate: EXPIRES + DAY,
      transactionReason: "RENEWAL",
    });
    time.set(new Date(EXPIRES + HOUR));
    expect(grantedTier(store.rows[0], time.now())).toBeNull();

    expect(await service.reconcile("hourly")).toEqual({
      ...nothing,
      corrected: 1,
    });
    expect(reader.read).toHaveBeenLastCalledWith(
      StoreEnvironment.SANDBOX,
      aTransaction().originalTransactionId,
    );
    expect(store.rows[0].accessEndsAt).toEqual(new Date(EXPIRES + DAY));
    expect(grantedTier(store.rows[0], time.now())).toBe(
      SubscriptionTier.PREMIUM,
    );
    expect(
      await mismatches({
        provider: StoreProvider.APP_STORE,
        environment: StoreEnvironment.SANDBOX,
        affects_plan: "true",
      }),
    ).toBe(1);
  });

  it("refuses a re-read Apple did not sign, changing nothing", async () => {
    const store = inMemoryStoreBilling();
    const row = aStoreSubscription({
      externalId: aTransaction().originalTransactionId,
      environment: StoreEnvironment.SANDBOX,
    });
    store.rows.push(row);
    const forged = testChain();
    const service = storeBillingService(store.models, {
      appStore: {
        verifier: testVerifier(chain),
        reader: {
          read: async () => ({
            status: 2,
            signedTransactionInfo: forged.sign(aTransaction()),
            signedRenewalInfo: null,
          }),
        },
      },
      now: at(PURCHASED, HOUR),
    });

    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      failed: 1,
    });
    expect(store.rows[0]).toEqual(row);
  });
});

describe("what each run re-reads", () => {
  const NOW = new Date("2026-12-11T12:00:00Z");

  /** Rows whose external ID says which case each is. */
  const row = (externalId: string, overrides: Partial<StoreSubscription>) =>
    aStoreSubscription({
      id: `ssub_${externalId}`,
      externalId,
      updatedAt: at(NOW, -5 * DAY),
      accessEndsAt: at(NOW, 20 * DAY),
      ...overrides,
    });

  function setup() {
    const store = inMemoryStoreBilling();
    store.rows.push(
      row("changed", { updatedAt: at(NOW, -HOUR) }),
      row("ending", { accessEndsAt: at(NOW, 30 * HOUR) }),
      row("ended", { accessEndsAt: at(NOW, -30 * HOUR) }),
      row("quiet", {}),
      row("on-hold", {
        status: StoreSubscriptionStatus.ON_HOLD,
        accessEndsAt: at(NOW, -10 * DAY),
      }),
      row("unclaimed", { userId: null }),
      row("expired", {
        status: StoreSubscriptionStatus.EXPIRED,
        accessEndsAt: at(NOW, -10 * DAY),
      }),
      row("revoked", {
        status: StoreSubscriptionStatus.REVOKED,
        accessEndsAt: at(NOW, -10 * DAY),
      }),
      row("replaced", {
        replacedById: "ssub_changed",
        accessEndsAt: at(NOW, 30 * HOUR),
      }),
      row("unacknowledged", {
        provider: StoreProvider.GOOGLE_PLAY,
        acknowledgedAt: null,
      }),
      row("acknowledged", {
        provider: StoreProvider.GOOGLE_PLAY,
        acknowledgedAt: at(NOW, -5 * DAY),
      }),
    );
    // Apple no longer knows any of them, which is enough to see each read.
    const reader = emptyReader();
    const google = fakeGooglePlay();
    const service = storeBillingService(store.models, {
      appStore: { verifier: testVerifier(testChain()), reader },
      googlePlay: google.access,
      now: NOW,
    });
    const read = () =>
      [
        ...reader.read.mock.calls.map(([, id]) => id),
        ...(google.calls.length ? ["google"] : []),
      ].sort();
    return { store, service, reader, google, read };
  }

  it("hourly: rows that changed, rows ending or ended within 48 hours, and unacknowledged Google purchases", async () => {
    const { service, read, google } = setup();

    await service.reconcile("hourly");

    expect(read()).toEqual(["changed", "ended", "ending", "google"]);
    expect(google.calls).toEqual(["read"]);
  });

  it("daily: every row neither expired, revoked nor replaced", async () => {
    const { service, read, google } = setup();

    expect(await service.reconcile("daily")).toEqual({ ...nothing, gone: 8 });

    expect(read()).toEqual([
      "changed",
      "ended",
      "ending",
      "google",
      "on-hold",
      "quiet",
      "unclaimed",
    ]);
    expect(google.calls).toEqual(["read", "read"]);
  });

  it("pages through more rows than one read holds", async () => {
    const store = inMemoryStoreBilling();
    for (let n = 0; n < 250; n++) {
      store.rows.push(
        aStoreSubscription({
          id: `ssub_${String(n).padStart(3, "0")}`,
          externalId: `transaction-${n}`,
        }),
      );
    }
    const reader = emptyReader();
    const service = storeBillingService(store.models, {
      appStore: { verifier: testVerifier(testChain()), reader },
      now: NOW,
    });

    expect(await service.reconcile("daily")).toEqual({
      ...nothing,
      gone: 250,
    });
    expect(new Set(reader.read.mock.calls.map(([, id]) => id)).size).toBe(250);
  });

  it("support re-reads one account's purchases, except those another replaced", async () => {
    const { store, service, read } = setup();
    store.rows.push(
      row("bobs", { userId: "usr_bob" }),
      row("bobs-replaced", { userId: "usr_bob", replacedById: "ssub_bobs" }),
    );

    await service.reconcileAccount("usr_bob");

    expect(read()).toEqual(["bobs"]);
    expect(
      await counted(storeBillingReconciledTotal, {
        run: "support",
        outcome: "gone",
      }),
    ).toBe(1);
  });
});
