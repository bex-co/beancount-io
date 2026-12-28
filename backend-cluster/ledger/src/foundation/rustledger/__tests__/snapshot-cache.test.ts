import type { DirectiveJson } from "@rustledger/wasm";
import {
  buildSnapshotCacheKey,
  CoalescingLruCache,
  MAX_SNAPSHOT_CACHE_WEIGHT,
  RequestSnapshotCache,
  snapshotWeight,
} from "../snapshot-cache";
import { asyncContext } from "@/shared/async-context";

describe("CoalescingLruCache", () => {
  it("coalesces concurrent loads for the same key into one loader run", async () => {
    const cache = new CoalescingLruCache<string>(4);
    let runs = 0;
    let release!: (v: string) => void;
    const gate = new Promise<string>((resolve) => {
      release = resolve;
    });
    const loader = () => {
      runs = runs + 1;
      return gate;
    };

    const first = cache.getOrLoad("k", loader);
    const second = cache.getOrLoad("k", loader);
    release("value");

    await expect(first).resolves.toBe("value");
    await expect(second).resolves.toBe("value");
    expect(runs).toBe(1);
  });

  it("serves settled values from the cache without re-running the loader", async () => {
    const cache = new CoalescingLruCache<string>(4);
    const loader = jest.fn().mockResolvedValue("v1");

    await cache.getOrLoad("k", loader);
    const again = await cache.getOrLoad("k", () => Promise.resolve("v2"));

    expect(again).toBe("v1");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("does NOT cache rejections — the next call retries", async () => {
    const cache = new CoalescingLruCache<string>(4);
    const failing = jest.fn().mockRejectedValue(new Error("parse failed"));

    await expect(cache.getOrLoad("k", failing)).rejects.toThrow("parse failed");
    await expect(
      cache.getOrLoad("k", () => Promise.resolve("recovered")),
    ).resolves.toBe("recovered");
    expect(cache.size).toBe(1);
  });

  it("evicts least-recently-USED beyond capacity (a hit refreshes recency)", async () => {
    const cache = new CoalescingLruCache<string>(2);
    const loads: string[] = [];
    const loaderFor = (key: string) => () => {
      loads.push(key);
      return Promise.resolve(`value:${key}`);
    };

    await cache.getOrLoad("a", loaderFor("a"));
    await cache.getOrLoad("b", loaderFor("b"));
    await cache.getOrLoad("a", loaderFor("a")); // refresh "a" → "b" is oldest
    await cache.getOrLoad("c", loaderFor("c")); // evicts "b"

    await cache.getOrLoad("a", loaderFor("a")); // still cached
    await cache.getOrLoad("b", loaderFor("b")); // evicted → reloads

    expect(loads).toEqual(["a", "b", "c", "b"]);
    expect(cache.size).toBe(2);
  });

  it("rejects a capacity below 1", () => {
    expect(() => new CoalescingLruCache(0)).toThrow();
  });
});

/** A snapshot of `transactions` two-posting transactions. */
function snapshotOf(transactions: number, narration = "Groceries") {
  const directive = {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration,
    postings: [{ account: "Assets:Cash" }, { account: "Expenses:Food" }],
  } as unknown as DirectiveJson;
  return {
    directives: Array.from({ length: transactions }, () => directive),
    directiveCount: transactions,
    errors: [],
  };
}

describe("CoalescingLruCache bounded by snapshot weight", () => {
  type Snapshot = ReturnType<typeof snapshotOf>;
  const newCache = () =>
    new CoalescingLruCache<Snapshot>(8, {
      max: MAX_SNAPSHOT_CACHE_WEIGHT,
      of: snapshotWeight,
    });
  const loaderOf = (snapshot: Snapshot) =>
    jest.fn(() => Promise.resolve(snapshot));
  // Three of these fit the total, four do not.
  const LARGE = Math.floor(MAX_SNAPSHOT_CACHE_WEIGHT / 3 / 3.1);

  it("keeps several large ledgers under the total, dropping the oldest", async () => {
    const cache = newCache();
    const large = snapshotOf(LARGE);
    for (const key of ["a", "b", "c", "d", "e"]) {
      await cache.getOrLoad(key, loaderOf(large));
      expect(cache.size * snapshotWeight(large)).toBeLessThanOrEqual(
        MAX_SNAPSHOT_CACHE_WEIGHT,
      );
    }
    expect(cache.size).toBe(3);

    const again = loaderOf(large);
    await cache.getOrLoad("c", again);
    expect(again).not.toHaveBeenCalled();
    await cache.getOrLoad("b", again);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("still serves small ledgers from the cache, up to its count", async () => {
    const cache = newCache();
    const keys = ["a", "b", "c", "d", "e", "f", "g", "h"];
    for (const key of keys) await cache.getOrLoad(key, loaderOf(snapshotOf(9)));

    const again = loaderOf(snapshotOf(9));
    for (const key of keys) await cache.getOrLoad(key, again);
    expect(again).not.toHaveBeenCalled();
  });

  it("serves a ledger over the total without keeping it or dropping others", async () => {
    const cache = newCache();
    await cache.getOrLoad("small", loaderOf(snapshotOf(9)));
    const huge = snapshotOf(MAX_SNAPSHOT_CACHE_WEIGHT / 2);
    const load = loaderOf(huge);

    // Concurrent requests share its one load.
    const served = await Promise.all([
      cache.getOrLoad("huge", load),
      cache.getOrLoad("huge", load),
    ]);
    expect(served[0]).toBe(huge);
    expect(served[1]).toBe(huge);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(1);

    await cache.getOrLoad("huge", load);
    expect(load).toHaveBeenCalledTimes(2);
    const small = loaderOf(snapshotOf(9));
    await cache.getOrLoad("small", small);
    expect(small).not.toHaveBeenCalled();
  });

  it("counts a key once when a load that `clear` overtook settles late", async () => {
    const cache = newCache();
    const large = snapshotOf(LARGE);
    let settle!: (snapshot: Snapshot) => void;
    const overtaken = cache.getOrLoad(
      "a",
      () => new Promise<Snapshot>((resolve) => (settle = resolve)),
    );
    cache.clear();
    await cache.getOrLoad("a", loaderOf(large));
    settle(large);
    await overtaken;

    await cache.getOrLoad("b", loaderOf(large));
    await cache.getOrLoad("c", loaderOf(large));
    expect(cache.size).toBe(3);
  });
});

describe("snapshotWeight", () => {
  it("counts directives, postings, errors and source details", () => {
    const snapshot = snapshotOf(10, "");
    expect(snapshotWeight(snapshot)).toBe(30);
    const error = { message: "x", severity: "error" } as never;
    expect(snapshotWeight({ ...snapshot, errors: [error, error] })).toBe(32);
    expect(snapshotWeight({ ...snapshot, sourceDetails: {} })).toBe(40);
  });

  it("counts long narrations, which generated copies repeat", () => {
    expect(
      snapshotWeight(snapshotOf(600, "n".repeat(500_000))),
    ).toBeGreaterThan(MAX_SNAPSHOT_CACHE_WEIGHT);
  });
});

describe("buildSnapshotCacheKey", () => {
  const base = {
    files: { "main.bean": "2024-01-01 open Assets:Cash\n" },
    entryPoint: "main.bean",
    effectiveToday: "2026-08-01",
    repoPaths: undefined,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  };

  it("is stable for identical inputs and independent of file-key order", () => {
    const a = buildSnapshotCacheKey({
      ...base,
      files: { "a.bean": "A", "b.bean": "B" },
    });
    const b = buildSnapshotCacheKey({
      ...base,
      files: { "b.bean": "B", "a.bean": "A" },
    });
    expect(a).toBe(b);
  });

  it.each([
    [
      "file content",
      { files: { "main.bean": "2024-01-02 open Assets:Cash\n" } },
    ],
    ["file path", { files: { "other.bean": "2024-01-01 open Assets:Cash\n" } }],
    ["entry point", { entryPoint: "other.bean" }],
    ["effective today", { effectiveToday: "2026-08-02" }],
    ["repoPaths [] vs undefined", { repoPaths: [] as string[] }],
    ["repoPaths contents", { repoPaths: ["docs/x.pdf"] }],
    ["applyTsPlugins raw", { applyTsPlugins: false }],
    ["source details", { includeSourceDetails: true }],
  ])("changes when %s changes", (_label, override) => {
    expect(buildSnapshotCacheKey({ ...base, ...override })).not.toBe(
      buildSnapshotCacheKey(base),
    );
  });

  it("cannot confuse embedded NUL content with additional files", () => {
    const oneFile = buildSnapshotCacheKey({
      ...base,
      files: { "a.bean": "x\0b.bean\0y" },
    });
    const twoFiles = buildSnapshotCacheKey({
      ...base,
      files: { "a.bean": "x", "b.bean": "y" },
    });
    expect(oneFile).not.toBe(twoFiles);
  });
});

describe("RequestSnapshotCache", () => {
  const anonymously = <T>(run: () => T): T =>
    asyncContext.run({ requestId: "crawler", anonymous: true }, run);

  it("keeps a signed-in reader's ledger through any crawl", async () => {
    const cache = new RequestSnapshotCache<string>({ max: 400, of: () => 10 });
    const load = jest.fn(async () => "own");
    await cache.getOrLoad("own", load);
    for (let page = 0; page < 200; page += 1) {
      await anonymously(() => cache.getOrLoad(`page-${page}`, async () => ""));
    }
    await cache.getOrLoad("own", load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("gives anonymous readers a quarter of the weight", async () => {
    const cache = new RequestSnapshotCache<string>({ max: 400, of: () => 10 });
    const loads = async () => {
      const load = jest.fn(async () => "");
      // Newest first, so a page that was kept is read before it is evicted.
      for (let page = 39; page >= 0; page -= 1) {
        await cache.getOrLoad(`page-${page}`, load);
      }
      return load.mock.calls.length;
    };
    const fill = async () => {
      for (let page = 0; page < 40; page += 1) {
        await cache.getOrLoad(`page-${page}`, async () => "");
      }
    };
    await fill();
    expect(await loads()).toBe(40 - 30);
    await anonymously(fill);
    expect(await anonymously(loads)).toBe(40 - 10);
  });
});
