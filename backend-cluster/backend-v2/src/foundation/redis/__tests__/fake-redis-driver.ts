/**
 * An in-memory stand-in for the `@keyv/redis` driver, for tests of what an
 * outage looks like above `createRedisCache`: Keyv and cache-manager stay the
 * real ones, so a test sees what they make of a driver's error. Import it
 * first, and use it as the module mock (Jest lets a factory reference
 * `mock`-prefixed names):
 *
 *   import { fakeRedisDriver as mockFakeRedisDriver } from ".../fake-redis-driver";
 *   jest.mock("@keyv/redis", () => mockFakeRedisDriver);
 *
 * and reach the state through `fakeRedisDriverState` to take Redis down. Close
 * the cache (`closeRedisCache`) after each test: there is one per process.
 */
export const fakeRedisDriverState = {
  entries: new Map<string, string>(),
  down: false,
  reset(): void {
    this.entries.clear();
    this.down = false;
  },
};

/** The entries, or the error a command gets while Redis is away. */
function reach(): Map<string, string> {
  if (fakeRedisDriverState.down) throw new Error("The client is offline");
  return fakeRedisDriverState.entries;
}

export const fakeRedisDriver = {
  __esModule: true,
  default: class {
    opts = {};
    client = {
      get isReady() {
        return !fakeRedisDriverState.down;
      },
    };
    on() {}
    async get(key: string) {
      return reach().get(key);
    }
    async set(key: string, value: string) {
      reach().set(key, value);
    }
    async delete(key: string) {
      return reach().delete(key);
    }
    async clear() {
      reach().clear();
    }
    async disconnect() {}
  },
};
