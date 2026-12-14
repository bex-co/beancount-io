import {
  limitOfferShown,
  type LimitOwner,
  type OfferBilling,
  type OfferSubscription,
  offeredPlans,
  overlapEndDate,
  pricedOffers,
  purchaseSwitchOn,
  quotaRows,
  storeActions,
  storePrice,
  type StoreProductLike,
  withSizeLimits,
} from "../plan-offers";
import {
  APP_STORE_PRODUCT_IDS,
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
    ]);
    expect(offered("android", store("GOOGLE_PLAY", "GROWTH", "year"))).toEqual([
      "GROWTH/month",
      "ORGANIZATION/month",
    ]);
    // The App Store does not sell Organization yearly, but the backend still
    // reads a purchase of it; its subscriber may move to the monthly cycle.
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

  it("never offer a plan the store did not price, grouped by tier", () => {
    const products = STORE_PLANS.filter(
      (plan) => plan.appStoreId !== "io.beancount.growth.yearly",
    ).map((plan) => iosProduct(plan.appStoreId, `price of ${plan.appStoreId}`));
    const groups = pricedOffers(STORE_PLANS, products, "ios");
    expect(groups.map((group) => group.tier)).toEqual([
      "PREMIUM",
      "GROWTH",
      "ORGANIZATION",
    ]);
    expect(
      groups[1].offers.map(({ plan, price }) => [plan.interval, price]),
    ).toEqual([["month", "price of io.beancount.growth.monthly"]]);
  });
});

describe("Organization yearly, sold only on beancount.io (D1)", () => {
  it("is not a product the iOS app asks StoreKit for", () => {
    expect(
      APP_STORE_PRODUCT_IDS.includes("io.beancount.organization.yearly"),
    ).toBe(false);
    expect(ALL.includes("ORGANIZATION/year")).toBe(false);
  });

  // Each store priced as if it returned Organization yearly, so only the
  // catalog leaves it out: pricing it in a store console sells nothing here.
  const everyCycle: Record<StorePlatform, StoreProductLike[]> = {
    ios: ["premium", "growth", "organization"].flatMap((tier) =>
      ["monthly", "yearly"].map((cycle) =>
        iosProduct(`io.beancount.${tier}.${cycle}`, `${tier} ${cycle}`),
      ),
    ),
    android: ["premium", "growth", "organization"].map((id) =>
      playProduct(
        id,
        ["monthly", [`${id} monthly`]],
        ["yearly", [`${id} yearly`]],
      ),
    ),
  };
  const homeStore = {
    ios: ["APP_STORE", "io.beancount.organization.monthly"],
    android: ["GOOGLE_PLAY", "organization"],
  } as const;

  for (const platform of ["ios", "android"] as const) {
    it(`is never offered on ${platform}, even when the store prices it`, () => {
      const prices = (billing: OfferBilling, tier = "FREE") =>
        pricedOffers(
          offeredPlans({ platform, tier, billing, switchOn: true }),
          everyCycle[platform],
          platform,
        ).flatMap((group) => group.offers.map(({ price }) => price));

      expect(prices(NONE)).toEqual([
        "premium monthly",
        "premium yearly",
        "growth monthly",
        "growth yearly",
        "organization monthly",
      ]);
      // An Organization monthly subscriber has no other cycle to move to.
      const [provider, productId] = homeStore[platform];
      const organizationMonthly = store(
        provider,
        "ORGANIZATION",
        "month",
        true,
        productId,
      );
      expect(prices(organizationMonthly, "ORGANIZATION")).toEqual([]);
    });
  }
});

describe("the pricing page's rows", () => {
  const PREMIUM = {
    tier: "PREMIUM",
    maxLedgers: 5,
    maxCollaboratorsPerLedger: 5,
    maxDirectives: -1,
    aiCfoTokensMax: 500000,
  };

  it("are the backend's limits, unlimited as -1", () => {
    expect(quotaRows(PREMIUM)).toEqual([
      { labelKey: "planRowLedgers", limit: 5, kind: "count" },
      { labelKey: "planRowCollaborators", limit: 5, kind: "count" },
      { labelKey: "planRowEntries", limit: -1, kind: "count" },
      { labelKey: "planRowAiTokens", limit: 500000, kind: "count" },
    ]);
  });

  it("are absent when the backend sent no limits for the tier", () => {
    expect(quotaRows(undefined)).toEqual([]);
  });

  // w7/m10: each plan's ledger size limit, in KB, after the entry limit.
  it("carry the ledger size limit as a size, after the entries", () => {
    const rows = quotaRows({ ...PREMIUM, maxRepoSizeKb: 1048576 });
    expect(rows.map((row) => row.labelKey)).toEqual([
      "planRowLedgers",
      "planRowCollaborators",
      "planRowEntries",
      "planRowLedgerSize",
      "planRowAiTokens",
    ]);
    expect(rows[3]).toEqual({
      labelKey: "planRowLedgerSize",
      limit: 1048576,
      kind: "size",
    });
    expect(
      quotaRows({ ...PREMIUM, tier: "ENTERPRISE", maxRepoSizeKb: -1 })[3],
    ).toEqual({ labelKey: "planRowLedgerSize", limit: -1, kind: "size" });
  });
});

describe("the tiers' size limits (w7/m10)", () => {
  const quota = (tier: string) => ({
    tier,
    maxLedgers: 1,
    maxCollaboratorsPerLedger: 1,
    maxDirectives: 1,
    aiCfoTokensMax: 1,
  });
  const QUOTAS = [
    "FREE",
    "PREMIUM",
    "GROWTH",
    "ORGANIZATION",
    "ENTERPRISE",
  ].map(quota);
  const SIZES = [
    { tier: "FREE", maxRepoSizeKb: 102400 },
    { tier: "PREMIUM", maxRepoSizeKb: 1048576 },
    { tier: "GROWTH", maxRepoSizeKb: 5242880 },
    { tier: "ORGANIZATION", maxRepoSizeKb: 20971520 },
    { tier: "ENTERPRISE", maxRepoSizeKb: -1 },
  ];
  const sizeRow = (quotas: ReturnType<typeof withSizeLimits>, tier: string) =>
    quotaRows(quotas.find((q) => q.tier === tier)).find(
      (row) => row.kind === "size",
    );

  it("give every tier its size row", () => {
    const quotas = withSizeLimits(QUOTAS, SIZES);
    for (const { tier, maxRepoSizeKb } of SIZES) {
      expect([tier, sizeRow(quotas, tier)?.limit]).toEqual([
        tier,
        maxRepoSizeKb,
      ]);
    }
  });

  it("leave the rows as they were when the server rejects the document", () => {
    // A rejected query has no data.
    for (const sizes of [undefined, null]) {
      const quotas = withSizeLimits(QUOTAS, sizes);
      expect(quotas).toEqual(QUOTAS);
      for (const { tier } of QUOTAS) {
        expect(sizeRow(quotas, tier)).toBe(undefined);
        expect(quotaRows(quotas.find((q) => q.tier === tier)).length).toBe(4);
      }
    }
  });

  it("give a tier the server sent no size for no size row", () => {
    const quotas = withSizeLimits(QUOTAS, SIZES.slice(0, 2));
    expect(sizeRow(quotas, "PREMIUM")?.limit).toBe(1048576);
    expect(sizeRow(quotas, "GROWTH")).toBe(undefined);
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

describe("which limit refusal opens the plan sheet (ADR 001 D14)", () => {
  const shown = ({
    limitOwner = "REQUESTER" as LimitOwner,
    ledgerId = "alice/books" as string | null,
    username = "alice" as string | null,
    tier = "FREE",
    billing = NONE,
    switchOn = true,
    platform = "ios" as StorePlatform,
  } = {}) =>
    limitOfferShown({
      limitOwner,
      ledgerId,
      username,
      platform,
      tier,
      billing,
      switchOn,
    });

  it("opens for the requester's own limit: a new ledger, the AI allowance", () => {
    expect(shown()).toBe(true);
    expect(shown({ platform: "android" })).toBe(true);
    // The requester's limit is theirs wherever the ledger is.
    expect(shown({ ledgerId: "bob/books" })).toBe(true);
  });

  it("opens for the owner at their own ledger's entry limit", () => {
    expect(shown({ limitOwner: "LEDGER_OWNER" })).toBe(true);
  });

  it("never opens for a collaborator at the owner's entry limit", () => {
    expect(shown({ limitOwner: "LEDGER_OWNER", ledgerId: "bob/books" })).toBe(
      false,
    );
    // A name that only starts like the owner's is another account.
    expect(
      shown({ limitOwner: "LEDGER_OWNER", ledgerId: "alice2/books" }),
    ).toBe(false);
  });

  it("does not open at the owner's limit when the account or ledger is unknown", () => {
    expect(shown({ limitOwner: "LEDGER_OWNER", username: null })).toBe(false);
    expect(shown({ limitOwner: "LEDGER_OWNER", ledgerId: null })).toBe(false);
    expect(shown({ limitOwner: "LEDGER_OWNER", ledgerId: "books" })).toBe(
      false,
    );
  });

  it("changes nothing while the store's switch is off", () => {
    expect(shown({ switchOn: false })).toBe(false);
    expect(shown({ limitOwner: "LEDGER_OWNER", switchOn: false })).toBe(false);
  });

  it("never opens on Enterprise", () => {
    expect(shown({ tier: "ENTERPRISE" })).toBe(false);
    expect(shown({ limitOwner: "LEDGER_OWNER", tier: "ENTERPRISE" })).toBe(
      false,
    );
  });

  it("does not open while another source renews: the app cannot sell then", () => {
    expect(
      shown({ tier: "PREMIUM", billing: { stripeRenews: true, store: null } }),
    ).toBe(false);
    expect(
      shown({
        tier: "PREMIUM",
        billing: store("GOOGLE_PLAY", "PREMIUM", "month"),
      }),
    ).toBe(false);
  });

  it("opens for its own store's subscriber only while a higher tier is left", () => {
    expect(
      shown({
        tier: "PREMIUM",
        billing: store("APP_STORE", "PREMIUM", "month"),
      }),
    ).toBe(true);
    // Only the other cycle is left, and it lifts nothing.
    expect(
      shown({
        tier: "ORGANIZATION",
        billing: store("APP_STORE", "ORGANIZATION", "month"),
      }),
    ).toBe(false);
  });

  it("does not open for a tier it does not know", () => {
    expect(shown({ tier: "PLATINUM" })).toBe(false);
  });
});

describe("the overlap warning before a store purchase (ADR 001 D15.4)", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");
  const JAN_3 = "2027-01-03T08:00:00.000Z";
  const stripe = (
    overrides: Partial<OfferSubscription> = {},
  ): OfferSubscription => ({
    status: "active",
    cancelAt: null,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: JAN_3,
    ...overrides,
  });
  const endDate = ({
    platform = "ios" as StorePlatform,
    billing = NONE,
    subscriptions = [] as OfferSubscription[],
  } = {}) => overlapEndDate({ platform, billing, subscriptions, now });

  it("names the day a Stripe plan set not to renew still runs until", () => {
    expect(
      endDate({ subscriptions: [stripe({ cancelAtPeriodEnd: true })] }),
    ).toBe(JAN_3);
    const cancelAt = "2026-12-20T00:00:00.000Z";
    expect(endDate({ subscriptions: [stripe({ cancelAt })] })).toBe(cancelAt);
  });

  it("names the day the other app's store plan that will not renew ends", () => {
    const ending = (provider: "APP_STORE" | "GOOGLE_PLAY") => ({
      stripeRenews: false,
      store: {
        provider,
        productId: "premium",
        tier: "PREMIUM",
        interval: "month",
        willRenew: false,
        accessEndsAt: JAN_3,
      },
    });
    expect(endDate({ billing: ending("GOOGLE_PLAY") })).toBe(JAN_3);
    expect(endDate({ platform: "android", billing: ending("APP_STORE") })).toBe(
      JAN_3,
    );
    // A plan of this app's own store is changed by the store, not overlapped.
    expect(endDate({ billing: ending("APP_STORE") })).toBe(null);
  });

  it("does not warn about a plan that renews", () => {
    expect(endDate({ subscriptions: [stripe()] })).toBe(null);
    expect(
      endDate({
        billing: {
          stripeRenews: false,
          store: {
            provider: "GOOGLE_PLAY",
            productId: "premium",
            tier: "PREMIUM",
            interval: "month",
            willRenew: true,
            accessEndsAt: JAN_3,
          },
        },
      }),
    ).toBe(null);
  });

  it("does not warn about a plan that has already ended", () => {
    const past = "2026-12-01T00:00:00.000Z";
    expect(
      endDate({
        subscriptions: [
          stripe({ cancelAtPeriodEnd: true, currentPeriodEnd: past }),
        ],
      }),
    ).toBe(null);
    // The history keeps canceled subscriptions; they hold no plan.
    expect(
      endDate({
        subscriptions: [
          stripe({ status: "canceled", cancelAtPeriodEnd: true }),
        ],
      }),
    ).toBe(null);
    expect(
      endDate({
        billing: {
          stripeRenews: false,
          store: {
            provider: "GOOGLE_PLAY",
            productId: "premium",
            tier: "PREMIUM",
            interval: "month",
            willRenew: false,
            accessEndsAt: past,
          },
        },
      }),
    ).toBe(null);
  });

  it("does not warn when nothing else holds a plan, or its end is unknown", () => {
    expect(endDate()).toBe(null);
    expect(
      endDate({
        subscriptions: [
          stripe({ cancelAtPeriodEnd: true, currentPeriodEnd: "soon" }),
        ],
      }),
    ).toBe(null);
  });

  it("names the later end when both sources still run", () => {
    const later = "2027-02-01T00:00:00.000Z";
    expect(
      endDate({
        subscriptions: [stripe({ cancelAtPeriodEnd: true })],
        billing: {
          stripeRenews: false,
          store: {
            provider: "GOOGLE_PLAY",
            productId: "premium",
            tier: "PREMIUM",
            interval: "month",
            willRenew: false,
            accessEndsAt: later,
          },
        },
      }),
    ).toBe(later);
  });
});
