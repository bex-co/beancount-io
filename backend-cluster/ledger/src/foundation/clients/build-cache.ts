import { config } from "@/config";
import {
  BoundedMemoryStore,
  CACHE_KEY_PREFIXES,
  createCacheHelper,
  type CacheHelper,
} from "@/shared/cache";
import { isAnonymousRequest } from "@/shared/async-context";

const MIB = 1024 * 1024;

/**
 * Separate pools, so one kind of entry never evicts another. Validated price
 * feeds are the only copy of the last good price during an outage (ADR 015
 * section 5); file maps are large but can always be read again from Gitea.
 * Anonymous readers have file maps of their own, so a crawl of the public
 * ledgers never evicts a signed-in reader's. A feed takes two price entries
 * and one ledger may name 500, so that pool holds many ledgers' worth.
 */
const POOL_LIMITS = {
  priceFeeds: { maxBytes: 128 * MIB, maxEntries: 20_000 },
  unvalidatedPriceFeeds: { maxBytes: 4 * MIB, maxEntries: 10_000 },
} as const;

const FILE_MAP_MAX_ENTRIES = 10_000;
/** The public ledgers are few and small, so a large cache goes to signed-in readers. */
const MAX_ANONYMOUS_FILE_MAP_MB = 256;

/** Splits the file map budget: a quarter for anonymous readers, up to a cap. */
function fileMapStores(totalMb: number) {
  const anonymousMb = Math.min(totalMb / 4, MAX_ANONYMOUS_FILE_MAP_MB);
  const store = (mb: number) =>
    new BoundedMemoryStore({
      maxBytes: mb * MIB,
      maxEntries: FILE_MAP_MAX_ENTRIES,
    });
  return {
    signedIn: store(totalMb - anonymousMb),
    anonymous: store(anonymousMb),
  };
}

/** The ledger service's in-memory cache, bounded per pool. */
export function createLedgerCache(
  fileCacheMb: number = config.ledgerFileCacheMb,
): CacheHelper {
  const priceFeeds = new BoundedMemoryStore(POOL_LIMITS.priceFeeds);
  const unvalidated = new BoundedMemoryStore(POOL_LIMITS.unvalidatedPriceFeeds);
  const helperOver = (fileMaps: BoundedMemoryStore): CacheHelper => {
    const poolOf = (key: string): BoundedMemoryStore => {
      if (key.startsWith(CACHE_KEY_PREFIXES.unvalidatedPriceFeed)) {
        return unvalidated;
      }
      return key.startsWith(CACHE_KEY_PREFIXES.priceFeed)
        ? priceFeeds
        : fileMaps;
    };
    return createCacheHelper({
      get: (key) => poolOf(key).get(key),
      set: (key, value, ttlMs) => poolOf(key).set(key, value, ttlMs),
      del: (key) => poolOf(key).del(key),
    });
  };
  const fileMaps = fileMapStores(fileCacheMb);
  const signedIn = helperOver(fileMaps.signedIn);
  const anonymous = helperOver(fileMaps.anonymous);
  // Chosen once per call, not per store access: `getOrSet` stores its value
  // under a lock, which can run it in another request's async context.
  const own = () => (isAnonymousRequest() ? anonymous : signedIn);
  return {
    get: (key) => own().get(key),
    set: (key, value, ttlMs) => own().set(key, value, ttlMs),
    del: (key) => own().del(key),
    getOrSet: (key, ttlMs, loader, shouldCache) =>
      own().getOrSet(key, ttlMs, loader, shouldCache),
    getStrict: (key) => own().getStrict(key),
    setStrict: (key, value, ttlMs) => own().setStrict(key, value, ttlMs),
    delStrict: (key) => own().delStrict(key),
  };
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
