import fs from "fs";
import path from "path";
import type { SubscriptionStatusQuery } from "@/generated-graphql/graphql";
import { BillingSource } from "../../../generated-graphql/types";
import { planCard, statusPlan, tierOnlyCard } from "../plan-card";
import { en } from "../../../translations/en";
import { localeModules } from "../../../translations/__tests__/locale-parity";

type Data = SubscriptionStatusQuery["subscriptionStatus"];
type Store = NonNullable<Data["billing"]["store"]>;

const END = "2026-12-01T12:00:00.000Z";
const { AppStore, GooglePlay, None, Stripe } = BillingSource;

const store = (overrides: Partial<Store> = {}): Store =>
  ({
    provider: AppStore,
    tier: "GROWTH",
    interval: "year",
    accessEndsAt: END,
    willRenew: true,
    scheduledChange: null,
    ...overrides,
  }) as Store;

const stripe = (overrides: Record<string, unknown> = {}) =>
  ({
    status: "active",
    cancelAt: null,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: END,
    scheduledChange: null,
    items: [{ price: { interval: "month" } }],
    ...overrides,
  }) as Data["subscriptions"][number];

const status = (
  source: BillingSource,
  plan: Store | null = null,
  subscriptions: Data["subscriptions"] = [],
) =>
  ({
    hasActiveSubscription: subscriptions.length > 0,
    subscriptions,
    billing: { source, store: plan },
  }) as Data;

describe("planCard (ADR 001 D14)", () => {
  it("shows a free account its plan and nothing else", () => {
    expect(planCard("FREE", status(None), "ios")).toEqual({
      planKey: "planFree",
      cycleKey: null,
      status: null,
      sourceKey: null,
      managedOnKey: null,
    });
  });

  it("shows a Stripe plan read-only", () => {
    expect(
      planCard("PREMIUM", status(Stripe, null, [stripe()]), "ios"),
    ).toEqual({
      planKey: "planPremium",
      cycleKey: "planMonthly",
      status: { key: "planRenewsOn", date: END },
      sourceKey: "planBilledByStripe",
      managedOnKey: null,
    });
  });

  it("says when a Stripe plan set to end at the period's end ends", () => {
    const ending = stripe({ cancelAtPeriodEnd: true });

    expect(
      planCard("PREMIUM", status(Stripe, null, [ending]), "ios").status,
    ).toEqual({ key: "planEndsOn", date: END });
  });

  it("says when a Stripe plan set to end on a date ends", () => {
    const date = "2026-11-15T00:00:00Z";
    const ending = stripe({ cancelAt: date });

    expect(
      planCard("PREMIUM", status(Stripe, null, [ending]), "ios").status,
    ).toEqual({ key: "planEndsOn", date });
  });

  it("names the plan and cycle a Stripe change moves to (w23-routine/324)", () => {
    const changing = stripe({
      scheduledChange: { effectiveAt: END, tier: "PREMIUM", interval: "year" },
    });

    expect(
      planCard("GROWTH", status(Stripe, null, [changing]), "ios").status,
    ).toEqual({
      key: "planChangesToOn",
      date: END,
      planKey: "planPremium",
      cycleKey: "planYearly",
    });
  });

  it("names a Stripe change's plan without a cycle it does not know", () => {
    const changing = stripe({
      scheduledChange: { effectiveAt: END, tier: "PREMIUM", interval: "week" },
    });

    expect(
      planCard("GROWTH", status(Stripe, null, [changing]), "ios").status,
    ).toEqual({
      key: "planChangesToOn",
      date: END,
      planKey: "planPremium",
      cycleKey: undefined,
    });
  });

  const unnamed = [
    ["from a server that does not name it", { effectiveAt: END }],
    [
      "for a price outside the catalog",
      { effectiveAt: END, tier: null, interval: null },
    ],
    ["for a tier the app does not know", { effectiveAt: END, tier: "TEAM" }],
  ] as const;
  for (const [label, scheduledChange] of unnamed) {
    it(`says only when a Stripe plan changes, ${label}`, () => {
      const changing = stripe({ scheduledChange });

      expect(
        planCard("GROWTH", status(Stripe, null, [changing]), "ios").status,
      ).toEqual({ key: "planChangesOn", date: END });
    });
  }

  for (const gone of ["canceled", "incomplete_expired"]) {
    it(`describes the active Stripe plan when a newer ${gone} one is listed first`, () => {
      const newer = stripe({
        status: gone,
        currentPeriodEnd: "2027-10-19T07:54:43Z",
        items: [{ price: { interval: "month" } }],
      });
      const active = stripe({
        currentPeriodEnd: "2027-10-21T19:06:52Z",
        items: [{ price: { interval: "year" } }],
      });
      const card = planCard(
        "GROWTH",
        status(Stripe, null, [newer, active]),
        "ios",
      );

      expect(card.cycleKey).toBe("planYearly");
      expect(card.status).toEqual({
        key: "planRenewsOn",
        date: "2027-10-21T19:06:52Z",
      });
    });
  }

  it("describes a past-due Stripe plan over a newer canceled one", () => {
    const newer = stripe({
      status: "canceled",
      currentPeriodEnd: "2027-01-01",
    });
    const pastDue = stripe({ status: "past_due" });
    const card = planCard(
      "GROWTH",
      status(Stripe, null, [newer, pastDue]),
      "ios",
    );

    expect(card.cycleKey).toBe("planMonthly");
    expect(card.status).toEqual({ key: "planPaymentFailed", date: null });
  });

  it("claims no renewal while Stripe retries a failed one (w23-routine/325)", () => {
    expect(
      planCard(
        "PREMIUM",
        status(Stripe, null, [stripe({ status: "past_due" })]),
        "ios",
      ),
    ).toEqual({
      planKey: "planPremium",
      cycleKey: "planMonthly",
      status: { key: "planPaymentFailed", date: null },
      sourceKey: "planBilledByStripe",
      managedOnKey: null,
    });
  });

  const pending = [
    ["an end at the period's end", { cancelAtPeriodEnd: true }],
    ["an end on a date", { cancelAt: "2026-11-15T00:00:00Z" }],
    [
      "a plan change",
      { scheduledChange: { effectiveAt: END, tier: "PREMIUM" } },
    ],
  ] as const;
  for (const [label, overrides] of pending) {
    it(`says a renewal failed before ${label} it may not reach`, () => {
      const pastDue = stripe({ status: "past_due", ...overrides });

      expect(
        planCard("GROWTH", status(Stripe, null, [pastDue]), "ios").status,
      ).toEqual({ key: "planPaymentFailed", date: null });
    });
  }

  it("reads a store plan from the store beside a past-due Stripe one", () => {
    const pastDue = stripe({ status: "past_due" });

    expect(
      planCard("GROWTH", status(AppStore, store(), [pastDue]), "ios").status,
    ).toEqual({ key: "planRenewsOn", date: END });
  });

  // A Stripe plan bought on the Web while a store plan runs out waits for it
  // as a trial (ADR 001 D15 4): Stripe's period end is the trial's end.
  const STORE_ENDS = "2027-03-03T00:00:00Z";
  const waiting = () =>
    stripe({ status: "trialing", currentPeriodEnd: STORE_ENDS });
  const deferred = [
    [AppStore, "planDeferredStartAppStore"],
    [GooglePlay, "planDeferredStartGooglePlay"],
  ] as const;
  for (const [provider, key] of deferred) {
    it(`says a Stripe plan starts when its ${provider} plan ends, not that it renews (w23-routine/326)`, () => {
      const ending = store({
        provider,
        accessEndsAt: STORE_ENDS,
        willRenew: false,
      });

      expect(
        planCard("GROWTH", status(Stripe, ending, [waiting()]), "ios"),
      ).toEqual({
        planKey: "planGrowth",
        cycleKey: null,
        status: { key, date: STORE_ENDS },
        sourceKey: "planBilledByStripe",
        managedOnKey: null,
      });
    });
  }

  it("says when a waiting Stripe plan starts without a store row", () => {
    expect(
      planCard("GROWTH", status(Stripe, null, [waiting()]), "ios"),
    ).toEqual({
      planKey: "planGrowth",
      cycleKey: null,
      status: { key: "planStartsOn", date: STORE_ENDS },
      sourceKey: "planBilledByStripe",
      managedOnKey: null,
    });
  });

  it("says when a waiting Stripe plan starts when the store names no date", () => {
    const ending = store({ accessEndsAt: null, willRenew: false });

    expect(
      planCard("GROWTH", status(Stripe, ending, [waiting()]), "ios").status,
    ).toEqual({ key: "planStartsOn", date: STORE_ENDS });
  });

  it("claims no date or cycle from Stripe subscriptions that all ended", () => {
    const card = planCard(
      "GROWTH",
      status(Stripe, null, [
        stripe({ status: "canceled" }),
        stripe({ status: "incomplete_expired" }),
      ]),
      "ios",
    );

    expect(card).toEqual({
      planKey: "planGrowth",
      cycleKey: null,
      status: null,
      sourceKey: "planBilledByStripe",
      managedOnKey: null,
    });
  });

  it("describes a store plan on its own platform", () => {
    expect(planCard("GROWTH", status(AppStore, store()), "ios")).toEqual({
      planKey: "planGrowth",
      cycleKey: "planYearly",
      status: { key: "planRenewsOn", date: END },
      sourceKey: "planBilledByAppStore",
      managedOnKey: null,
    });
  });

  it("tells an App Store subscriber on Android which device manages it", () => {
    const card = planCard("GROWTH", status(AppStore, store()), "android");

    expect(card.sourceKey).toBe("planBilledByAppStore");
    expect(card.managedOnKey).toBe("planManagedOnIos");
  });

  it("tells a Google Play subscriber on iOS which device manages it", () => {
    const plan = store({ provider: GooglePlay });
    const card = planCard("GROWTH", status(GooglePlay, plan), "ios");

    expect(card.sourceKey).toBe("planBilledByGooglePlay");
    expect(card.managedOnKey).toBe("planManagedOnAndroid");
  });

  it("does not point a Google Play subscriber on Android at another device", () => {
    const plan = store({ provider: GooglePlay });

    expect(
      planCard("GROWTH", status(GooglePlay, plan), "android").managedOnKey,
    ).toBe(null);
  });

  it("says a store plan is ending", () => {
    const plan = store({ willRenew: false });

    expect(planCard("GROWTH", status(AppStore, plan), "ios").status).toEqual({
      key: "planEndsOn",
      date: END,
    });
  });

  it("names the plan a store change moves to", () => {
    const plan = store({
      scheduledChange: { tier: "PREMIUM" } as Store["scheduledChange"],
    });

    expect(planCard("GROWTH", status(AppStore, plan), "ios").status).toEqual({
      key: "planChangesToOn",
      date: END,
      planKey: "planPremium",
    });
  });

  // w7/m9/t014: an App Store change from Growth yearly to Growth monthly
  // keeps the tier, so a line naming the tier alone read as no change.
  it("names the cycle a store change moves to, as PlanStoreBillingChange reads it", () => {
    const plan = store({
      scheduledChange: { tier: "GROWTH" } as Store["scheduledChange"],
    });
    const card = planCard("GROWTH", status(AppStore, plan), "ios", {
      tier: "GROWTH",
      interval: "month",
    });

    expect(card.cycleKey).toBe("planYearly");
    expect(card.status).toEqual({
      key: "planChangesToOn",
      date: END,
      planKey: "planGrowth",
      cycleKey: "planMonthly",
    });
    const t = (key: string) => String(en[key as keyof typeof en]);
    expect(
      en.planChangesToOn.replace("{{plan}}", statusPlan(card.status!, t)!),
    ).toBe("Changes to Growth · Monthly on {{date}}");
  });

  it("names the tier alone without that document, or when it names another change", () => {
    const plan = store({
      scheduledChange: { tier: "GROWTH" } as Store["scheduledChange"],
    });
    const tierOnly = {
      key: "planChangesToOn",
      date: END,
      planKey: "planGrowth",
    };

    expect(planCard("GROWTH", status(AppStore, plan), "ios").status).toEqual(
      tierOnly,
    );
    // The two reads answer apart: one taken before the change moved on.
    expect(
      planCard("GROWTH", status(AppStore, plan), "ios", {
        tier: "PREMIUM",
        interval: "month",
      }).status,
    ).toEqual(tierOnly);
  });

  it("names no change the plan documents do not report", () => {
    expect(
      planCard("GROWTH", status(AppStore, store()), "ios", {
        tier: "GROWTH",
        interval: "month",
      }).status,
    ).toEqual({ key: "planRenewsOn", date: END });
  });

  it("invents no date a store has not reported", () => {
    const plan = store({ accessEndsAt: null });

    expect(planCard("GROWTH", status(AppStore, plan), "ios").status).toBe(null);
  });

  it("follows Stripe while a store plan ends beside it", () => {
    const ending = store({ willRenew: false });

    expect(
      planCard("GROWTH", status(Stripe, ending, [stripe()]), "ios").sourceKey,
    ).toBe("planBilledByStripe");
  });

  it("describes nothing about an Enterprise arrangement", () => {
    const card = planCard(
      "ENTERPRISE",
      status(Stripe, null, [stripe()]),
      "ios",
    );

    expect(card.planKey).toBe("planEnterprise");
    expect(card.sourceKey).toBe(null);
    expect(card.status).toBe(null);
  });
});

describe("tierOnlyCard (ADR 001 D5)", () => {
  // w7/009: Stripe Growth yearly beside an App Store Premium monthly plan.
  it("shows the tier both sources grant, not the store plan alone", () => {
    const appStorePremium = store({ tier: "PREMIUM", interval: "month" });
    const billed = status(AppStore, appStorePremium, [
      stripe({ items: [{ price: { interval: "year" } }] }),
    ]);

    expect(planCard("GROWTH", billed, "ios").planKey).toBe("planPremium");
    expect(tierOnlyCard("GROWTH")).toEqual({
      planKey: "planGrowth",
      cycleKey: null,
      status: null,
      sourceKey: null,
      managedOnKey: null,
    });
  });
});

describe("statusPlan", () => {
  const t = (key: string) => `<${key}>`;

  it("reads a Stripe change's plan with its cycle, as the Web does", () => {
    expect(
      statusPlan(
        {
          key: "planChangesToOn",
          date: END,
          planKey: "planPremium",
          cycleKey: "planMonthly",
        },
        t,
      ),
    ).toBe("<planPremium> · <planMonthly>");
  });

  it("reads a store change's plan alone", () => {
    expect(
      statusPlan(
        { key: "planChangesToOn", date: END, planKey: "planPremium" },
        t,
      ),
    ).toBe("<planPremium>");
  });

  it("names no plan for a line without one", () => {
    expect(statusPlan({ key: "planRenewsOn", date: END }, t)).toBe(undefined);
  });
});

describe("the plan screen", () => {
  // ADR 001 D14: the card states the plan and who bills it, and names no web
  // address to buy or manage it at, in any language.
  it("points to no web address in any language", () => {
    const keys = [
      ...new Set(
        fs
          .readFileSync(path.join(__dirname, "..", "plan-card.ts"), "utf8")
          .match(/"plan[A-Z]\w*"/g)!
          .map((literal) => literal.slice(1, -1)),
      ),
    ];
    expect(keys.includes("planBilledByStripe")).toBe(true);
    const catalogs = { en, ...localeModules } as Record<
      string,
      Record<string, unknown>
    >;
    const offenders = Object.entries(catalogs).flatMap(([locale, catalog]) =>
      keys
        .filter((key) =>
          /https?:|www\.|\.(io|com|org)\b|beancount/i.test(
            String(catalog[key]),
          ),
        )
        .map((key) => `${locale}.${key}`),
    );
    expect(offenders).toEqual([]);
  });

  it("offers nothing to tap: the apps link nowhere outside the store", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "plan-screen.tsx"),
      "utf8",
    );

    expect(/Linking|WebBrowser|openURL|Pressable|onPress/.test(source)).toBe(
      false,
    );
  });
});
