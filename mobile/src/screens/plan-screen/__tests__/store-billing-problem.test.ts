import { storeBillingProblem } from "../store-billing-problem";

describe("storeBillingProblem", () => {
  const store = (provider: string, status: string) => ({
    provider,
    productId:
      provider === "APP_STORE" ? "io.beancount.premium.monthly" : "premium",
    status,
  });

  it("reports a grace period on the plan's own platform", () => {
    expect(storeBillingProblem("ios", store("APP_STORE", "GRACE"))).toEqual({
      kind: "grace",
      store: "APP_STORE",
      home: true,
      productId: "io.beancount.premium.monthly",
    });
  });

  it("reports Google's account hold, and only states it on the other platform", () => {
    expect(storeBillingProblem("ios", store("GOOGLE_PLAY", "ON_HOLD"))).toEqual(
      {
        kind: "hold",
        store: "GOOGLE_PLAY",
        home: false,
        productId: "premium",
      },
    );
    expect(
      storeBillingProblem("android", store("GOOGLE_PLAY", "ON_HOLD"))?.home,
    ).toBe(true);
  });

  it("reports nothing for a plan in good standing, or without a store plan", () => {
    for (const status of [
      "ACTIVE",
      "PENDING",
      "EXPIRED",
      "REVOKED",
      "UNKNOWN",
    ]) {
      expect(storeBillingProblem("android", store("GOOGLE_PLAY", status))).toBe(
        null,
      );
    }
    expect(storeBillingProblem("ios", null)).toBe(null);
    expect(storeBillingProblem("ios", store("STRIPE", "GRACE"))).toBe(null);
  });
});
