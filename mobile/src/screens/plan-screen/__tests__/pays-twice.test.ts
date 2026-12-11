import { en } from "../../../translations/en";
import {
  localeModules,
  translationLocales,
} from "../../../translations/__tests__/locale-parity";
import { paysTwice } from "../pays-twice";

const APP_STORE = {
  provider: "APP_STORE",
  productId: "io.beancount.premium.monthly",
};
const GOOGLE_PLAY = { provider: "GOOGLE_PLAY", productId: "premium" };

const billing = (
  store: { provider: string; productId: string } | null,
  { stripeRenews = true, duplicateBilling = true } = {},
) => ({ duplicateBilling, stripeRenews, store });

describe("paysTwice (ADR 001 D15.9)", () => {
  it("shows nothing unless the server says two sources bill the account", () => {
    // No answer: an older server rejected the document, or it failed.
    expect(paysTwice("ios", null)).toBe(null);
    expect(
      paysTwice("ios", billing(APP_STORE, { duplicateBilling: false })),
    ).toBe(null);
  });

  // w7/009: Stripe Growth yearly and an App Store Premium monthly plan.
  it("names Stripe and the App Store, and opens Apple's sheet on iOS", () => {
    expect(paysTwice("ios", billing(APP_STORE))).toEqual({
      key: "planPaysTwiceAppStore",
      manage: { platform: "ios", productId: APP_STORE.productId },
    });
  });

  it("names Stripe and Google Play, and opens Play's page for the plan on Android", () => {
    expect(paysTwice("android", billing(GOOGLE_PLAY))).toEqual({
      key: "planPaysTwiceGooglePlay",
      manage: { platform: "android", productId: "premium" },
    });
  });

  it("opens no store on the other platform, and says which device manages it", () => {
    expect(paysTwice("android", billing(APP_STORE))).toEqual({
      key: "planPaysTwiceAppStoreOnAndroid",
      manage: null,
    });
    expect(paysTwice("ios", billing(GOOGLE_PLAY))).toEqual({
      key: "planPaysTwiceGooglePlayOnIos",
      manage: null,
    });
  });

  it("names both stores, and each app opens its own", () => {
    const cases = [
      ["ios", APP_STORE, "planPaysTwiceStoresOnIos", APP_STORE.productId],
      ["ios", GOOGLE_PLAY, "planPaysTwiceStoresOnIos", null],
      ["android", APP_STORE, "planPaysTwiceStoresOnAndroid", null],
      ["android", GOOGLE_PLAY, "planPaysTwiceStoresOnAndroid", "premium"],
    ] as const;
    for (const [platform, store, key, productId] of cases) {
      // The summary names one of the two; Play's page opens on its product
      // only when that one is Play's.
      expect(
        paysTwice(platform, billing(store, { stripeRenews: false })),
      ).toEqual({ key, manage: { platform, productId } });
    }
  });

  it("names no source it does not know", () => {
    expect(paysTwice("ios", billing(null))).toBe(null);
    expect(
      paysTwice("ios", billing({ provider: "STRIPE", productId: "price_1" })),
    ).toBe(null);
  });

  it("words every banner in the base locale", () => {
    for (const platform of ["ios", "android"] as const) {
      for (const store of [APP_STORE, GOOGLE_PLAY]) {
        for (const stripeRenews of [true, false]) {
          const banner = paysTwice(platform, billing(store, { stripeRenews }));
          expect(banner !== null && banner.key in en).toBe(true);
        }
      }
    }
  });

  it("links nowhere in any locale: Stripe is named in plain text only", () => {
    for (const locale of translationLocales()) {
      for (const [key, text] of Object.entries(localeModules[locale]!)) {
        if (!key.startsWith("planPaysTwice")) continue;
        expect([
          locale,
          key,
          /https?:|beancount\.io/i.test(String(text)),
        ]).toEqual([locale, key, false]);
      }
    }
  });
});
