import {
  BoundedMemoryStore,
  CACHE_KEY_PREFIXES,
  createCacheHelper,
  type CacheHelper,
} from "@/shared/cache";

const MIB = 1024 * 1024;

/**
 * Separate pools, so one kind of entry never evicts another. Validated price
 * feeds are the only copy of the last good price during an outage (ADR 015
 * section 5); file maps are large but can always be read again from Gitea.
 */
const POOL_LIMITS = {
  fileMaps: { maxBytes: 64 * MIB, maxEntries: 10_000 },
  priceFeeds: { maxBytes: 64 * MIB, maxEntries: 4_000 },
  unvalidatedPriceFeeds: { maxBytes: MIB, maxEntries: 1_000 },
} as const;

/** The ledger service's in-memory cache, bounded per pool. */
export function createLedgerCache(): CacheHelper {
  const fileMaps = new BoundedMemoryStore(POOL_LIMITS.fileMaps);
  const priceFeeds = new BoundedMemoryStore(POOL_LIMITS.priceFeeds);
  const unvalidated = new BoundedMemoryStore(POOL_LIMITS.unvalidatedPriceFeeds);
  const poolOf = (key: string): BoundedMemoryStore => {
    if (key.startsWith(CACHE_KEY_PREFIXES.unvalidatedPriceFeed)) {
      return unvalidated;
    }
    return key.startsWith(CACHE_KEY_PREFIXES.priceFeed) ? priceFeeds : fileMaps;
  };
  return createCacheHelper({
    get: (key) => poolOf(key).get(key),
    set: (key, value, ttlMs) => poolOf(key).set(key, value, ttlMs),
    del: (key) => poolOf(key).del(key),
  });
}

/**
 * Process-wide CacheHelper for file maps and price feeds. File maps are
 * self-invalidating (keys embed the repo HEAD SHA, so a push is an automatic
 * miss; no repo-push webhook needed).
 */
let helper: CacheHelper | undefined;

export function getCacheHelper(): CacheHelper {
  helper ??= createLedgerCache();
  return helper;
}
