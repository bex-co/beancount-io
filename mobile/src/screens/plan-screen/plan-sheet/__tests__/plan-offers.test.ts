import {
  type OfferBilling,
  offeredPlans,
  pricedOffers,
  purchaseSwitchOn,
  quotaRows,
  storeActions,
  storePrice,
} from "../plan-offers";
import {
  STORE_PLANS,
  type StorePlatform,
} from "../../../../common/store-purchase/store-catalog";

const NONE: OfferBilling = { stripeRenews: false, store: null };

const store = (
  provider: "APP_STORE" | "GOOGLE_PLAY",
  tier: string | null,
  interval: string | null,
  willRenew = true,
  productId = "io.beancount.growth.monthly",
): OfferBilling => ({
  stripeRenews: false,
  store: { provider, productId, tier, interval, willRenew },
});

const offered = (
  platform: StorePlatform,
  billing: OfferBilling,
  tier = "FREE",
  switchOn = true,
) =>
  offeredPlans({ platform, tier, billing, switchOn }).map(
    (plan) => `${plan.tier}/${plan.interval}`,
  );

const ALL = STORE_PLANS.map((plan) => `${plan.tier}/${plan.interval}`);

describe("the purchase switch", () => {
  it("is on only when the server reports this store's switch as true", () => {
    const flags = { appStorePurchase: true, googlePlayPurchase: false };
    expect(purchaseSwitchOn(flags, "ios")).toBe(true);
    expect(purchaseSwitchOn(flags, "android")).toBe(false);
  });

  it("is off on a server older than the switch", () => {
    const older = { spendingReportSubscription: false, selfHost: false };
    expect(purchaseSwitchOn(older, "ios")).toBe(false);
    expect(purchaseSwitchOn(older, "android")).toBe(false);
    expect(purchaseSwitchOn(null, "ios")).toBe(false);
  });

  it("is off for anything but the boolean true", () => {
    expect(purchaseSwitchOn({ appStorePurchase: "true" }, "ios")).toBe(false);
    expect(purchaseSwitchOn({ appStorePurchase: 1 }, "ios")).toBe(false);
  });
});

describe("the plans the sheet offers (ADR 001 D14)", () => {
  it("offers every plan to an account nothing bills", () => {
    expect(offered("ios", NONE)).toEqual(ALL);
    expect(offered("android", NONE)).toEqual(ALL);
  });

  it("offers nothing while the store's switch is off", () => {
    expect(offered("ios", NONE, "FREE", false)).toEqual([]);
  });

  it("offers nothing to an Enterprise account", () => {
    expect(offered("ios", NONE, "ENTERPRISE")).toEqual([]);
  });

  it("offers nothing while a Stripe plan renews", () => {
    const stripe = { stripeRenews: true, store: null };
    expect(offered("ios", stripe, "PREMIUM")).toEqual([]);
    expect(offered("android", stripe, "PREMIUM")).toEqual([]);
  });

  it("offers every plan once a Stripe plan stops renewing", () => {
    expect(offered("ios", NONE, "GROWTH")).toEqual(ALL);
  });

  it("offers nothing to a subscriber of the other app's store while it renews", () => {
    expect(offered("android", store("APP_STORE", "GROWTH", "month"))).toEqual(
      [],
    );
    expect(offered("ios", store("GOOGLE_PLAY", "GROWTH", "month"))).toEqual([]);
  });

  it("offers every plan once the other app's store stops renewing", () => {
    expect(
      offered("android", store("APP_STORE", "GROWTH", "month", false)),
    ).toEqual(ALL);
  });

  it("offers a subscriber of its own store the higher tiers and the other cycle", () => {
    expect(offered("ios", store("APP_STORE", "PREMIUM", "month"))).toEqual([
      "PREMIUM/year",
      "GROWTH/month",
      "GROWTH/year",
      "ORGANIZATION/month",
      "ORGANIZATION/year",
    ]);
    expect(offered("android", store("GOOGLE_PLAY", "GROWTH", "year"))).toEqual([
      "GROWTH/month",
      "ORGANIZATION/month",
      "ORGANIZATION/year",
    ]);
    expect(
      offered("ios", store("APP_STORE", "ORGANIZATION", "year", false)),
    ).toEqual(["ORGANIZATION/month"]);
  });

  it("offers its own store's subscriber nothing while Stripe also renews", () => {
    const both = {
      ...store("APP_STORE", "PREMIUM", "month"),
      stripeRenews: true,
    };
    expect(offered("ios", both)).toEqual([]);
  });

  it("offers nothing to change from a product outside the catalog", () => {
    expect(offered("ios", store("APP_STORE", null, null))).toEqual([]);
  });
});

const iosProduct = (id: string, displayPrice: string) => ({
  id,
  displayPrice,
});

const playProduct = (id: string, ...basePlans: [string, string[]][]) => ({
  id,
  displayPrice: "unused",
  subscriptionOffers: basePlans.map(([basePlanIdAndroid, phases]) => ({
    basePlanIdAndroid,
    displayPrice: phases[0] ?? "offer price",
    pricingPhasesAndroid: {
      pricingPhaseList: phases.map((formattedPrice) => ({ formattedPrice })),
    },
  })),
});

const premiumMonthly = STORE_PLANS[0];
const premiumYearly = STORE_PLANS[1];

describe("store prices", () => {
  it("are the App Store's price for the product", () => {
    const products = [iosProduct("io.beancount.premium.monthly", "$14.99")];
    expect(storePrice(premiumMonthly, products, "ios")).toBe("$14.99");
    expect(storePrice(premiumYearly, products, "ios")).toBe(null);
  });

  it("are a Play base plan's recurring price, after any offer phase", () => {
    const products = [
      playProduct(
        "premium",
        ["monthly", ["$1.99", "€14,99"]],
        ["yearly", ["€143,88"]],
      ),
    ];
    expect(storePrice(premiumMonthly, products, "android")).toBe("€14,99");
    expect(storePrice(premiumYearly, products, "android")).toBe("€143,88");
  });

  it("are missing for a Play base plan the store did not return", () => {
    const products = [playProduct("premium", ["monthly", ["$14.99"]])];
    expect(storePrice(premiumYearly, products, "android")).toBe(null);
    expect(storePrice(premiumMonthly, [], "android")).toBe(null);
  });

  it("are missing for Organization yearly on Google Play, which Android does not sell (D1)", () => {
    const [organizationMonthly, organizationYearly] = STORE_PLANS.filter(
      (plan) => plan.tier === "ORGANIZATION",
    );
    const products = [
      playProduct(
        "organization",
        ["monthly", ["$499.99"]],
        ["yearly", ["$999.99"]],
      ),
    ];
    expect(storePrice(organizationMonthly, products, "android")).toBe(
      "$499.99",
    );
    expect(storePrice(organizationYearly, products, "android")).toBe(null);
    const ios = [iosProduct("io.beancount.organization.yearly", "$4,799.99")];
    expect(storePrice(organizationYearly, ios, "ios")).toBe("$4,799.99");
  });

  it("never offer a plan the store did not price, grouped by tier", () => {
    // StoreKit returns no Organization yearly until Apple grants its price (w7/008).
    const products = STORE_PLANS.filter(
      (plan) => plan.appStoreId !== "io.beancount.organization.yearly",
    ).map((plan) => iosProduct(plan.appStoreId, `price of ${plan.appStoreId}`));
    const groups = pricedOffers(STORE_PLANS, products, "ios");
    expect(groups.map((group) => group.tier)).toEqual([
      "PREMIUM",
      "GROWTH",
      "ORGANIZATION",
    ]);
    expect(
      groups[2].offers.map(({ plan, price }) => [plan.interval, price]),
    ).toEqual([["month", "price of io.beancount.organization.monthly"]]);
  });

  it("never offer Organization yearly on Android, which Google Play does not sell (D1)", () => {
    // Priced as if Play returned every cycle, so only the catalog leaves it out.
    const products = ["premium", "growth", "organization"].map((id) =>
      playProduct(
        id,
        ["monthly", [`${id} monthly`]],
        ["yearly", [`${id} yearly`]],
      ),
    );
    const prices = (billing: OfferBilling, tier = "FREE") =>
      pricedOffers(
        offeredPlans({ platform: "android", tier, billing, switchOn: true }),
        products,
        "android",
      ).flatMap((group) => group.offers.map(({ price }) => price));

    expect(prices(NONE)).toEqual([
      "premium monthly",
      "premium yearly",
      "growth monthly",
      "growth yearly",
      "organization monthly",
    ]);
    // An Organization monthly subscriber has no other cycle to move to.
    const organizationMonthly = store(
      "GOOGLE_PLAY",
      "ORGANIZATION",
      "month",
      true,
      "organization",
    );
    expect(prices(organizationMonthly, "ORGANIZATION")).toEqual([]);
  });
});

describe("the pricing page's rows", () => {
  it("are the backend's limits, unlimited as -1", () => {
    const rows = quotaRows({
      tier: "PREMIUM",
      maxLedgers: 5,
      maxCollaboratorsPerLedger: 5,
      maxDirectives: -1,
      aiCfoTokensMax: 500000,
    });
    expect(rows).toEqual([
      { labelKey: "planRowLedgers", limit: 5 },
      { labelKey: "planRowCollaborators", limit: 5 },
      { labelKey: "planRowEntries", limit: -1 },
      { labelKey: "planRowAiTokens", limit: 500000 },
    ]);
  });

  it("are absent when the backend sent no limits for the tier", () => {
    expect(quotaRows(undefined)).toEqual([]);
  });
});

describe("the store's own management", () => {
  const appStore = store(
    "APP_STORE",
    "GROWTH",
    "month",
    true,
    "io.beancount.growth.monthly",
  );
  const play = store("GOOGLE_PLAY", "GROWTH", "month", true, "growth");

  it("opens on iOS for an App Store subscriber, with a refund request", () => {
    expect(storeActions("ios", appStore)).toEqual({
      manageProductId: "io.beancount.growth.monthly",
      refundProductId: "io.beancount.growth.monthly",
    });
  });

  it("opens on Android for a Google Play subscriber, with no refund sheet", () => {
    expect(storeActions("android", play)).toEqual({
      manageProductId: "growth",
      refundProductId: null,
    });
  });

  it("is not offered for a plan billed anywhere else", () => {
    const none = { manageProductId: null, refundProductId: null };
    expect(storeActions("android", appStore)).toEqual(none);
    expect(storeActions("ios", play)).toEqual(none);
    expect(storeActions("ios", NONE)).toEqual(none);
    expect(storeActions("ios", { stripeRenews: true, store: null })).toEqual(
      none,
    );
  });
});
