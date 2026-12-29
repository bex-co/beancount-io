import AsyncStorage from "@react-native-async-storage/async-storage";
import { CachePersistor, AsyncStorageWrapper } from "apollo3-cache-persist";

import { cache } from "@/common/apollo/cache";
import { fitCacheSnapshot } from "./cache-snapshot";
import { getServerUrl } from "@/common/vars/server-url";
import { sessionVar } from "@/common/vars/session";
import {
  createInvalidationGuard,
  setInvalidationPersistence,
} from "./invalidate-ledger";

/** Storage key — exported so purge tests can assert the key is gone. */
const APOLLO_CACHE_PERSIST_KEY = "apollo-cache-persist";

/**
 * Explicit size cap (1 MiB). Unbounded persistence of a large ledger is a
 * footgun; Android AsyncStorage also rejects reads past ~2 MiB per key.
 */
const APOLLO_CACHE_MAX_SIZE = 1024 * 1024;

type ScopedCacheEnvelope = {
  serverUrl: string;
  userId: string;
  cache: string;
};

/**
 * Apollo uses one fixed persistence key. Wrap its payload with the server and
 * the account that created it, so a stale cache is never restored after the user
 * selects another deployment, nor for another account when deleting it failed.
 * Older payloads that lack either are intentionally ignored once.
 *
 * What is saved is the signed-in account's, so nothing is saved while nobody is
 * signed in. Checked per save rather than by pausing the persistor, which would
 * need something to resume it (w21/227).
 */
class ServerScopedAsyncStorage extends AsyncStorageWrapper {
  async getItem(key: string): Promise<string | null> {
    const stored = await super.getItem(key);
    const userId = sessionVar()?.userId;
    if (!stored || !userId) {
      return null;
    }
    try {
      const parsed = JSON.parse(stored) as Partial<ScopedCacheEnvelope>;
      return parsed.serverUrl === getServerUrl() &&
        parsed.userId === userId &&
        typeof parsed.cache === "string"
        ? parsed.cache
        : null;
    } catch {
      return null;
    }
  }

  async setItem(key: string, value: string | null): Promise<void> {
    if (value === null) {
      await super.setItem(key, null);
      return;
    }
    const userId = sessionVar()?.userId;
    if (!userId) return;
    const envelope: ScopedCacheEnvelope = {
      serverUrl: getServerUrl(),
      userId,
      cache: value,
    };
    await super.setItem(key, JSON.stringify(envelope));
  }
}

const cachePersistor = new CachePersistor({
  cache,
  storage: new ServerScopedAsyncStorage(AsyncStorage),
  key: APOLLO_CACHE_PERSIST_KEY,
  maxSize: APOLLO_CACHE_MAX_SIZE,
  // Over the cap the library deletes the stored cache and stops saving until
  // the app restarts; trim the snapshot to fit instead (w21/227).
  persistenceMapper: async (snapshot: string) =>
    fitCacheSnapshot(snapshot, APOLLO_CACHE_MAX_SIZE),
  trigger: "write",
});

// A write's cache invalidation must not save the evicted cache (w21/350).
setInvalidationPersistence(createInvalidationGuard(cachePersistor));

let restorePromise: Promise<void> | null = null;

/**
 * Hydrate the in-memory cache from AsyncStorage. Idempotent — concurrent
 * callers share one restore so the splash gate and any late await cannot race.
 * Must finish before the first query mounts (SplashProvider awaits this).
 */
export function restoreApolloCache(): Promise<void> {
  if (!restorePromise) {
    restorePromise = cachePersistor.restore();
  }
  return restorePromise;
}

/** Wipe disk + leave the in-memory cache empty. Pair with `client.clearStore()`. */
export function purgeApolloCache(): Promise<void> {
  return cachePersistor.purge();
}
