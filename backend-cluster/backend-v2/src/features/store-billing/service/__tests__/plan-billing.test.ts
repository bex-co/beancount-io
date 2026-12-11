import { SubscriptionTier } from "@/features/stripe/service/stripe";
import {
  StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { planBilling } from "../plan-billing";
import { aStoreSubscription, LATER, NOW } from "./test-fixtures";

const NO_STRIPE = { held: 0, renewing: 0 };
const STRIPE_RENEWS = { held: 1, renewing: 1 };
const STRIPE_ENDING = { held: 1, renewing: 0 };

const row = aStoreSubscription;
const ending = row({ willRenew: false });
const expired = row({
  status: StoreSubscriptionStatus.EXPIRED,
  willRenew: false,
});

describe("planBilling source (ADR 001 D5)", () => {
  it.each<[string, StoreSubscription[], typeof NO_STRIPE, string]>([
    ["no plan anywhere", [], NO_STRIPE, "NONE"],
    ["an expired store plan alone", [expired], NO_STRIPE, "NONE"],
    ["a renewing Stripe plan", [], STRIPE_RENEWS, "STRIPE"],
    ["a Stripe plan running out", [], STRIPE_ENDING, "STRIPE"],
    ["a renewing store plan", [row()], NO_STRIPE, "APP_STORE"],
    ["a store plan running out", [ending], NO_STRIPE, "APP_STORE"],
    ["both renewing", [row()], STRIPE_RENEWS, "APP_STORE"],
    [
      "a Stripe plan that renews past an ending store plan",
      [ending],
      STRIPE_RENEWS,
      "STRIPE",
    ],
    [
      "a store plan that renews past an ending Stripe plan",
      [row()],
      STRIPE_ENDING,
      "APP_STORE",
    ],
    ["both running out", [ending], STRIPE_ENDING, "APP_STORE"],
  ])("with %s", (_, rows, stripe, source) => {
    expect(planBilling(rows, stripe, NOW).source).toBe(source);
  });

  it("names Google Play for a Google Play plan", () => {
    const google = row({ provider: StoreProvider.GOOGLE_PLAY });
    expect(planBilling([google], NO_STRIPE, NOW).source).toBe("GOOGLE_PLAY");
  });

  it("still names the store while a renewing plan is on hold", () => {
    const held = row({
      status: StoreSubscriptionStatus.ON_HOLD,
      accessEndsAt: new Date(0),
    });
    expect(planBilling([held], NO_STRIPE, NOW)).toMatchObject({
      source: "APP_STORE",
      store: { status: "ON_HOLD" },
    });
  });
});

describe("planBilling before account deletion (ADR 001 D10)", () => {
  // Deleting the account cannot stop Apple billing, so the app and the
  // dashboard read this first and send the subscriber to Apple.
  it.each<[string, StoreSubscription, boolean]>([
    ["an App Store plan that renews", row(), true],
    [
      "one in billing retry",
      row({
        status: StoreSubscriptionStatus.ON_HOLD,
        accessEndsAt: new Date(0),
      }),
      true,
    ],
    ["one already cancelled", ending, false],
  ])("says whether %s keeps billing", (_, subscription, keepsBilling) => {
    const billing = planBilling([subscription], NO_STRIPE, NOW);

    expect(billing.store).toMatchObject({
      provider: StoreProvider.APP_STORE,
      willRenew: keepsBilling,
      managementUrl: null,
    });
    expect(
      billing.source === StoreProvider.APP_STORE && billing.store?.willRenew,
    ).toBe(keepsBilling);
  });

  const appStore = row();
  const googlePlay = row({
    id: "ssub_google",
    provider: StoreProvider.GOOGLE_PLAY,
  });

  it.each([
    ["Google Play first", [googlePlay, appStore], NO_STRIPE],
    ["App Store first", [appStore, googlePlay], NO_STRIPE],
    ["Google Play first with Stripe", [googlePlay, appStore], STRIPE_RENEWS],
    ["App Store first with Stripe", [appStore, googlePlay], STRIPE_RENEWS],
  ] as const)(
    "reports the renewing App Store row with %s",
    (_, rows, stripe) => {
      expect(planBilling(rows, stripe, NOW)).toMatchObject({
        source: StoreProvider.APP_STORE,
        duplicateBilling: true,
        stripeRenews: stripe.renewing > 0,
        store: { provider: StoreProvider.APP_STORE, willRenew: true },
      });
    },
  );

  it("reports the renewing Google Play row when the App Store row is ending", () => {
    expect(planBilling([ending, googlePlay], NO_STRIPE, NOW)).toMatchObject({
      source: StoreProvider.GOOGLE_PLAY,
      duplicateBilling: false,
      store: { provider: StoreProvider.GOOGLE_PLAY, willRenew: true },
    });
  });
});

describe("planBilling duplicate flag (ADR 001 D5)", () => {
  it("is set when a store and Stripe both renew", () => {
    expect(planBilling([row()], STRIPE_RENEWS, NOW).duplicateBilling).toBe(
      true,
    );
  });

  it("is set when two store subscriptions both renew", () => {
    expect(planBilling([row(), row()], NO_STRIPE, NOW).duplicateBilling).toBe(
      true,
    );
  });

  it("is clear while switching, with one side already ending", () => {
    expect(planBilling([ending], STRIPE_RENEWS, NOW).duplicateBilling).toBe(
      false,
    );
  });

  it.each<[string, StoreSubscription[], typeof NO_STRIPE]>([
    ["a store plan alone", [row()], NO_STRIPE],
    ["a Stripe plan alone", [], STRIPE_RENEWS],
    ["no plan", [], NO_STRIPE],
  ])("is clear for %s", (_, rows, stripe) => {
    expect(planBilling(rows, stripe, NOW).duplicateBilling).toBe(false);
  });
});

describe("planBilling's Stripe facts (ADR 001 D15)", () => {
  it("says Stripe will bill again whenever a Stripe plan renews", () => {
    expect(planBilling([row()], STRIPE_RENEWS, NOW).stripeRenews).toBe(true);
    expect(planBilling([row()], STRIPE_ENDING, NOW).stripeRenews).toBe(false);
  });

  it("passes on when a waiting Stripe plan starts", () => {
    expect(
      planBilling([ending], { ...STRIPE_RENEWS, startsAt: LATER }, NOW)
        .stripeStartsAt,
    ).toEqual(LATER);
    expect(planBilling([], NO_STRIPE, NOW).stripeStartsAt).toBeNull();
  });
});

describe("planBilling store summary (ADR 001 D13)", () => {
  it("reports what the store plan is and how it stands", () => {
    expect(planBilling([row()], NO_STRIPE, NOW).store).toEqual({
      provider: StoreProvider.APP_STORE,
      productId: "io.beancount.growth.yearly",
      tier: SubscriptionTier.GROWTH,
      interval: "year",
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: LATER,
      willRenew: true,
      scheduledChange: null,
      managementUrl: null,
    });
  });

  it("omits the store for an account with no live store plan", () => {
    expect(planBilling([expired], STRIPE_RENEWS, NOW).store).toBeNull();
  });

  it("prefers the renewing row over an ending one", () => {
    const newer = row({ productId: "io.beancount.premium.monthly" });
    expect(planBilling([ending, newer], NO_STRIPE, NOW).store?.productId).toBe(
      "io.beancount.premium.monthly",
    );
  });

  it.each([true, false])(
    "chooses by creation time then ID when willRenew is %s",
    (willRenew) => {
      const oldest = row({
        id: "ssub_b",
        createdAt: new Date(0),
        productId: "oldest",
        willRenew,
      });
      const lowerId = row({ ...oldest, id: "ssub_a", productId: "lower-id" });
      const newer = row({ id: "ssub_0", createdAt: NOW, willRenew });
      const rows = [newer, oldest, lowerId];
      expect(planBilling(rows, NO_STRIPE, NOW).store?.productId).toBe(
        "lower-id",
      );
      expect(rows).toEqual([newer, oldest, lowerId]);
    },
  );

  it("resolves a scheduled App Store change to its plan", () => {
    const moving = row({ pendingProductId: "io.beancount.premium.yearly" });
    expect(
      planBilling([moving], NO_STRIPE, NOW).store?.scheduledChange,
    ).toEqual({ tier: SubscriptionTier.PREMIUM, interval: "year" });
  });

  it("resolves a scheduled Google Play change with the row's base plan", () => {
    const moving = row({
      provider: StoreProvider.GOOGLE_PLAY,
      productId: "growth",
      basePlanId: "monthly",
      pendingProductId: "premium",
    });
    expect(
      planBilling([moving], NO_STRIPE, NOW).store?.scheduledChange,
    ).toEqual({ tier: SubscriptionTier.PREMIUM, interval: "month" });
  });

  it("does not invent a change for a product outside the catalog", () => {
    const moving = row({ pendingProductId: "io.beancount.retired" });
    expect(
      planBilling([moving], NO_STRIPE, NOW).store?.scheduledChange,
    ).toBeNull();
  });

  it("links Google Play's page for the plan, and nothing for Apple", () => {
    const google = row({
      provider: StoreProvider.GOOGLE_PLAY,
      productId: "growth",
      basePlanId: "monthly",
    });
    expect(planBilling([google], NO_STRIPE, NOW).store?.managementUrl).toBe(
      "https://play.google.com/store/account/subscriptions?sku=growth&package=io.beancount.android",
    );
    expect(
      planBilling([row()], NO_STRIPE, NOW).store?.managementUrl,
    ).toBeNull();
  });
});
