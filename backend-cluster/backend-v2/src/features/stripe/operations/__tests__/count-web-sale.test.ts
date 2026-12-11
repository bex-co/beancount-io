import { register } from "prom-client";
import type { DbExecutor } from "@/drizzle/drizzle";
import {
  StoreProvider,
  StoreSubscriptionStatus,
} from "@/features/store-billing/data/store-subscription-model";
import { inMemoryStoreBilling } from "@/features/store-billing/service/__tests__/in-memory-store-billing";
import { aStoreSubscription } from "@/features/store-billing/service/__tests__/test-fixtures";
import {
  billingDuplicatesTotal,
  billingPurchasesTotal,
  billingSwitchOverlapsTotal,
} from "@/metrics/metrics-definitions";
import { counted } from "@/metrics/__tests__/metric-values";
import { SubscriptionTier } from "../../service/stripe";
import { countWebSale } from "../count-web-sale";

/*
 * A plan sold on the Web, for the purchase metrics (ADR 001, Reliability and
 * Operations), compared with the account's store plans (D5).
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-11T12:00:00Z");
const running = { accessEndsAt: new Date(NOW.getTime() + 10 * DAY) };
const PREMIUM_YEARLY = {
  tier: SubscriptionTier.PREMIUM,
  interval: "year" as const,
};

beforeEach(() => register.resetMetrics());

/** Sell Premium yearly to `user-1`, whose account holds `rows`. */
function sell(...rows: ReturnType<typeof aStoreSubscription>[]) {
  const store = inMemoryStoreBilling();
  store.rows.push(...rows);
  return countWebSale(
    store.models,
    {} as DbExecutor,
    "user-1",
    PREMIUM_YEARLY,
    NOW,
  );
}

describe("countWebSale", () => {
  it("counts a Stripe sale on the web surface", async () => {
    await sell();

    expect(
      await counted(billingPurchasesTotal, {
        surface: "web",
        provider: "STRIPE",
        tier: SubscriptionTier.PREMIUM,
        interval: "year",
      }),
    ).toBe(1);
    expect(await counted(billingDuplicatesTotal)).toBe(0);
    expect(await counted(billingSwitchOverlapsTotal)).toBe(0);
  });

  it("counts a Stripe sale while a store plan renews as duplicate billing", async () => {
    await sell(aStoreSubscription(running));

    expect(
      await counted(billingDuplicatesTotal, {
        provider: "STRIPE",
        other: StoreProvider.APP_STORE,
      }),
    ).toBe(1);
  });

  it("counts a Stripe sale while a store plan that no longer renews still runs as a switch overlap", async () => {
    await sell(aStoreSubscription({ ...running, willRenew: false }));

    expect(
      await counted(billingSwitchOverlapsTotal, {
        from: StoreProvider.APP_STORE,
        to: "STRIPE",
      }),
    ).toBe(1);
    expect(await counted(billingDuplicatesTotal)).toBe(0);
  });

  it("ignores another account's store plans and plans that ended", async () => {
    await sell(
      aStoreSubscription({ ...running, userId: "user-2" }),
      aStoreSubscription({
        id: "ssub_ended",
        externalId: "ended",
        status: StoreSubscriptionStatus.EXPIRED,
        willRenew: false,
        accessEndsAt: new Date(NOW.getTime() - DAY),
      }),
    );

    expect(await counted(billingDuplicatesTotal)).toBe(0);
    expect(await counted(billingSwitchOverlapsTotal)).toBe(0);
  });

  it("still counts the sale when the store plans cannot be read", async () => {
    const failing = {
      storeSubscription: {
        findByUserId: jest.fn(async () => {
          throw new Error("database unavailable");
        }),
      },
    } as unknown as Parameters<typeof countWebSale>[0];

    await expect(
      countWebSale(failing, {} as DbExecutor, "user-1", PREMIUM_YEARLY, NOW),
    ).resolves.toBeUndefined();
    expect(await counted(billingPurchasesTotal, { surface: "web" })).toBe(1);
  });
});
