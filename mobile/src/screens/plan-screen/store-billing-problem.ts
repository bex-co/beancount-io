import type { StorePlatform } from "../../common/store-purchase/store-catalog";

/**
 * A payment problem with a store plan (ADR 001 D15.7). In a grace period the
 * store keeps the plan while it retries the payment; on Google's account hold
 * the plan is gone until the payment goes through (D4). Either way the store
 * shows its own message, and the plan screen says the same and, on the plan's
 * own platform, opens the store's management.
 */
export interface StoreBillingProblem {
  kind: "grace" | "hold";
  store: "APP_STORE" | "GOOGLE_PLAY";
  /** Whether this app's store bills the plan, so it can open the management. */
  home: boolean;
  /** The store's product, which Play's subscriptions page opens on. */
  productId: string;
}

const HOME_STORE: Record<StorePlatform, string> = {
  ios: "APP_STORE",
  android: "GOOGLE_PLAY",
};

export function storeBillingProblem(
  platform: StorePlatform,
  store: {
    provider: string;
    productId: string;
    status: string;
  } | null,
): StoreBillingProblem | null {
  if (!store) return null;
  if (store.provider !== "APP_STORE" && store.provider !== "GOOGLE_PLAY") {
    return null;
  }
  const kind =
    store.status === "GRACE"
      ? "grace"
      : store.status === "ON_HOLD"
        ? "hold"
        : null;
  if (!kind) return null;
  return {
    kind,
    store: store.provider,
    home: HOME_STORE[platform] === store.provider,
    productId: store.productId,
  };
}
