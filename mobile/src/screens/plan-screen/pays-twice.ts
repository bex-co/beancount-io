import {
  HOME_STORE,
  type StorePlatform,
} from "../../common/store-purchase/store-catalog";

/**
 * An account that two sources bill at once (ADR 001 D5, D15.9): a store took
 * payment while Stripe or the other store still renewed. The plan screen shows
 * a banner naming both sources. Where this app's store is one of them, the
 * banner opens its management, the one cancel the app may offer; Stripe is
 * named in plain text only (D14's copy rules).
 */
export interface PaysTwice {
  /** The banner's words, as a translation key. */
  key: string;
  /** This app's store bills one of the two, so the banner opens its management. */
  manage: { platform: StorePlatform; productId: string | null } | null;
}

type Pair = "APP_STORE" | "GOOGLE_PLAY" | "STORES";

const KEY: Record<Pair, Record<StorePlatform, string>> = {
  APP_STORE: {
    ios: "planPaysTwiceAppStore",
    android: "planPaysTwiceAppStoreOnAndroid",
  },
  GOOGLE_PLAY: {
    ios: "planPaysTwiceGooglePlayOnIos",
    android: "planPaysTwiceGooglePlay",
  },
  STORES: {
    ios: "planPaysTwiceStoresOnIos",
    android: "planPaysTwiceStoresOnAndroid",
  },
};

export function paysTwice(
  platform: StorePlatform,
  billing: {
    duplicateBilling: boolean;
    stripeRenews: boolean;
    store: { provider: string; productId: string } | null;
  } | null,
): PaysTwice | null {
  if (!billing?.duplicateBilling) return null;
  const { store } = billing;
  if (store?.provider !== "APP_STORE" && store?.provider !== "GOOGLE_PLAY") {
    return null;
  }
  const home = HOME_STORE[platform];
  // Stripe is one of the two whenever it will bill again; otherwise both are
  // stores, and this app's is one of them.
  const pair: Pair = billing.stripeRenews ? store.provider : "STORES";
  if (pair !== "STORES" && pair !== home) {
    return { key: KEY[pair][platform], manage: null };
  }
  return {
    key: KEY[pair][platform],
    // The summary names one store's product; Play's page opens on it only
    // when it is Play's.
    manage: {
      platform,
      productId: store.provider === home ? store.productId : null,
    },
  };
}
