import {
  fakeRedisDriver as mockFakeRedisDriver,
  fakeRedisDriverState,
} from "./fake-redis-driver";

jest.mock("@keyv/redis", () => mockFakeRedisDriver);
jest.mock("@/shared/logger", () => {
  const logger = { warn: jest.fn(), error: jest.fn(), child: jest.fn() };
  logger.child.mockReturnValue(logger);
  return { logger };
});

import { createCacheHelper, type CacheHelper } from "@/shared/cache";
import { logger } from "@/shared/logger";
import {
  createRedisRecordStore,
  type RedisRecordStore,
} from "@/shared/redis-record-store";
import { closeRedisCache, createRedisCache } from "../redis-utils";

// What cache-manager and Keyv make of a driver's error is the point here, so
// both are the real ones.
let helper: CacheHelper;
let records: RedisRecordStore;

beforeEach(async () => {
  fakeRedisDriverState.reset();
  const cache = await createRedisCache("redis://synthetic");
  helper = createCacheHelper(cache);
  records = createRedisRecordStore(cache);
  jest.clearAllMocks();
});
afterEach(closeRedisCache);

const failed = (operation: string) => [
  "Cache operation failed",
  { operation, errorCategory: "CACHE_FAILURE" },
];

it("rejects every strict operation, and never reports a record missing", async () => {
  await helper.setStrict("kept", "value", 1000);
  await expect(helper.getStrict("kept")).resolves.toBe("value");
  await expect(helper.getStrict("absent")).resolves.toBeUndefined();

  fakeRedisDriverState.down = true;
  await expect(helper.getStrict("kept")).rejects.toThrow("offline");
  await expect(helper.setStrict("kept", "new", 1000)).rejects.toThrow(
    "offline",
  );
  await expect(helper.delStrict("kept")).rejects.toThrow("offline");
  expect(jest.mocked(logger.error).mock.calls).toEqual([
    failed("getStrict"),
    failed("setStrict"),
    failed("delStrict"),
  ]);

  fakeRedisDriverState.down = false;
  await expect(helper.getStrict("kept")).resolves.toBe("value");
});

it("rejects every read of a record store, and changes no index it could not read", async () => {
  await records.putRecord("record", { id: 1 }, 1000);
  await records.putRaw("pointer", "record", 1000);
  await records.addToIndex("index", "a", 1000);

  fakeRedisDriverState.down = true;
  await expect(records.getRecord("record")).rejects.toThrow("offline");
  await expect(records.takeRecord("record")).rejects.toThrow("offline");
  await expect(records.getRaw("pointer")).rejects.toThrow("offline");
  await expect(records.readIndex("index")).rejects.toThrow("offline");
  await expect(records.addToIndex("index", "b", 1000)).rejects.toThrow(
    "offline",
  );

  fakeRedisDriverState.down = false;
  await expect(records.getRecord("record")).resolves.toEqual({ id: 1 });
  await expect(records.getRaw("pointer")).resolves.toBe("record");
  await expect(records.readIndex("index")).resolves.toEqual(["a"]);
  await expect(records.getRecord("absent")).resolves.toBeNull();
});

it("still reads an ordinary cache as a miss, and says so in the log", async () => {
  await helper.set("kept", "value", 1000);

  fakeRedisDriverState.down = true;
  await expect(helper.get("kept")).resolves.toBeUndefined();
  expect(jest.mocked(logger.warn).mock.calls).toEqual([failed("get")]);
  await expect(
    helper.getOrSet("kept", 1000, async () => "from the source"),
  ).resolves.toBe("from the source");
  expect(logger.error).not.toHaveBeenCalled();
});
