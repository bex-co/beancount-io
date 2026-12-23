import { BoundedMemoryStore } from "./bounded-memory-store";

const HOUR = 60 * 60 * 1000;
/** About 2,000 bytes each: strings count two bytes per character. */
const VALUE = "x".repeat(1000);

describe("BoundedMemoryStore", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const present = async (store: BoundedMemoryStore, keys: string[]) => {
    const found = [];
    for (const key of keys) {
      if ((await store.get(key)) !== undefined) found.push(key);
    }
    return found;
  };

  it("evicts the least recently used entries to stay under its byte limit", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 7500, maxEntries: 100 });
    for (const key of ["a", "b", "c"]) await store.set(key, VALUE, HOUR);
    await store.get("a");
    await store.set("d", VALUE, HOUR);
    await expect(present(store, ["a", "b", "c", "d"])).resolves.toEqual([
      "a",
      "c",
      "d",
    ]);
  });

  it("evicts to stay under its entry limit however small the values", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 1e9, maxEntries: 2 });
    for (const key of ["a", "b", "c"]) await store.set(key, 1, HOUR);
    await expect(present(store, ["a", "b", "c"])).resolves.toEqual(["b", "c"]);
  });

  it("counts text nested in objects and arrays, and object keys", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 7500, maxEntries: 100 });
    await store.set("a", { files: { [VALUE]: "" } }, HOUR);
    await store.set("b", { paths: [VALUE] }, HOUR);
    await store.set("c", [{ text: VALUE }], HOUR);
    await store.set("d", VALUE, HOUR);
    await expect(present(store, ["a", "b", "c", "d"])).resolves.toEqual([
      "b",
      "c",
      "d",
    ]);
  });

  it("does not keep a value larger than the whole store, nor the one it replaces", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 3000, maxEntries: 100 });
    await store.set("small", 1, HOUR);
    await store.set("a", "old", HOUR);
    await store.set("a", "x".repeat(5000), HOUR);
    await expect(present(store, ["small", "a"])).resolves.toEqual(["small"]);
  });

  it("frees an expired entry's room without anyone reading it", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 5000, maxEntries: 100 });
    await store.set("keeps", VALUE, HOUR);
    await store.set("expires", VALUE, 1000);
    jest.advanceTimersByTime(1000);
    // Had the expired entry still counted, this would evict "keeps", the least
    // recently used of the two.
    await store.set("new", VALUE, HOUR);
    await expect(present(store, ["keeps", "expires", "new"])).resolves.toEqual([
      "keeps",
      "new",
    ]);
  });

  it("gives a rewritten entry its new TTL and counts it once", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 5000, maxEntries: 100 });
    await store.set("a", VALUE, 1000);
    for (let i = 0; i < 5; i += 1) await store.set("a", VALUE, HOUR);
    await store.set("b", VALUE, HOUR);
    jest.advanceTimersByTime(1000);
    await expect(present(store, ["a", "b"])).resolves.toEqual(["a", "b"]);
  });

  it("releases a deleted entry's room", async () => {
    const store = new BoundedMemoryStore({ maxBytes: 5000, maxEntries: 100 });
    await store.set("a", VALUE, HOUR);
    await store.set("b", VALUE, HOUR);
    await store.del("b");
    await store.set("c", VALUE, HOUR);
    await expect(present(store, ["a", "b", "c"])).resolves.toEqual(["a", "c"]);
  });
});
