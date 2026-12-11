import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import {
  StoreEnvironment,
  StoreProvider,
} from "@/features/store-billing/data/store-subscription-model";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "@/features/store-billing/service/__tests__/in-memory-store-billing";
import { aStoreSubscription } from "@/features/store-billing/service/__tests__/test-fixtures";
import {
  createStoreBillingEventRetentionJob,
  createStoreReconciliationJob,
  createStoreSweepJob,
  STORE_BILLING_EVENT_RETENTION_DAYS,
} from "../store-billing-jobs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-11T12:00:00Z");
const config = {} as AppConfig;

/** The jobs over the in-memory store billing tables. */
function setup() {
  const store = inMemoryStoreBilling();
  const reader = {
    read: jest.fn(
      async (_environment: StoreEnvironment, _originalTransactionId: string) =>
        null,
    ),
  };
  const storeBilling = storeBillingService(store.models, {
    appStore: { verifier: {} as never, reader },
    now: NOW,
  });
  const layers = {
    services: { storeBilling },
    database: { db: {}, models: store.models },
  } as unknown as AppLayers;
  return { store, reader, layers };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
});
afterEach(() => jest.useRealTimers());

describe("store reconciliation jobs (ADR 001 D12)", () => {
  it("runs the hourly reconciliation every hour and the sweep once a day", () => {
    const { layers } = setup();

    expect(createStoreReconciliationJob(layers, config).schedule).toBe(
      "41 * * * *",
    );
    expect(createStoreSweepJob(layers, config).schedule).toBe("10 4 * * *");
  });

  it("re-reads only due rows hourly, and every active row daily", async () => {
    const { store, reader, layers } = setup();
    store.rows.push(
      aStoreSubscription({
        id: "ssub_due",
        externalId: "due",
        accessEndsAt: new Date(NOW.getTime() + DAY),
        updatedAt: new Date(NOW.getTime() - 5 * DAY),
      }),
      aStoreSubscription({
        id: "ssub_quiet",
        externalId: "quiet",
        accessEndsAt: new Date(NOW.getTime() + 20 * DAY),
        updatedAt: new Date(NOW.getTime() - 5 * DAY),
      }),
    );

    await createStoreReconciliationJob(layers, config).task();
    expect(reader.read.mock.calls).toEqual([
      [StoreEnvironment.PRODUCTION, "due"],
    ]);

    reader.read.mockClear();
    await createStoreSweepJob(layers, config).task();
    expect(reader.read.mock.calls.map((call) => call[1]).sort()).toEqual([
      "due",
      "quiet",
    ]);
  });
});

describe("store billing event retention (ADR 001 D4)", () => {
  it("keeps events for the owner's 90 days, then deletes them with their payloads", async () => {
    const { store, layers } = setup();
    const received = (daysAgo: number) =>
      new Date(NOW.getTime() - daysAgo * DAY);
    for (const [id, daysAgo] of [
      ["old", 120],
      ["just-past", 90.01],
      ["just-inside", 89.99],
      ["new", 1],
    ] as const) {
      const { event } = await store.models.storeBillingEvent.record(
        {} as never,
        {
          provider: StoreProvider.GOOGLE_PLAY,
          environment: StoreEnvironment.PRODUCTION,
          externalEventId: id,
          payload: { kind: "SUBSCRIPTION_RENEWED" },
        },
      );
      store.events.find((each) => each.id === event.id)!.receivedAt =
        received(daysAgo);
    }

    expect(STORE_BILLING_EVENT_RETENTION_DAYS).toBe(90);
    await createStoreBillingEventRetentionJob(layers, config).task();

    expect(store.events.map((each) => each.externalEventId)).toEqual([
      "just-inside",
      "new",
    ]);
  });

  it("runs daily, after the audit sweep", () => {
    const { layers } = setup();
    expect(createStoreBillingEventRetentionJob(layers, config).schedule).toBe(
      "45 3 * * *",
    );
  });
});
