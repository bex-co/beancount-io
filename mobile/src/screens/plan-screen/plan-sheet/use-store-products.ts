import { useCallback, useEffect, useState } from "react";
import { endConnection, fetchProducts, initConnection } from "expo-iap";
import type { StoreProductLike, StorePlatform } from "./plan-offers";
import { APP_STORE_PRODUCT_IDS, PLAY_SUBSCRIPTION_IDS } from "./store-catalog";

export type StoreProducts =
  | { state: "idle" | "loading" | "failed" }
  | { state: "ready"; products: StoreProductLike[] };

/**
 * The plans' store products, with the prices the store sets for this account's
 * storefront (ADR 001 D1). Only fetched while `enabled`: an account the sheet
 * sells nothing to never opens a store connection.
 */
export function useStoreProducts(platform: StorePlatform, enabled: boolean) {
  const [products, setProducts] = useState<StoreProducts>({ state: "idle" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setProducts({ state: "idle" });
      return;
    }
    let live = true;
    setProducts({ state: "loading" });
    (async () => {
      try {
        await initConnection();
        const found = await fetchProducts({
          skus:
            platform === "ios" ? APP_STORE_PRODUCT_IDS : PLAY_SUBSCRIPTION_IDS,
          type: "subs",
        });
        if (live) setProducts({ state: "ready", products: found ?? [] });
      } catch {
        // A build without the store module, or a store that cannot be
        // reached: the sheet offers a retry instead of a price it lacks.
        if (live) setProducts({ state: "failed" });
      }
    })();
    return () => {
      live = false;
      endConnection().catch(() => undefined);
    };
  }, [enabled, platform, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { products, retry };
}
