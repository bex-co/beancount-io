import { asyncContext } from "@/shared/async-context";
import { CACHE_KEYS } from "@/shared/cache";
import { resolveManagedPriceFeed } from "@/foundation/managed-prices/managed-price-cache";
import {
  asSignedIn,
  feedDeps,
  feedResponse,
  feedText,
  giteaClient,
  memoryCache,
  SHA,
} from "@/foundation/managed-prices/__tests__/test-support";
import { createLedgerCache } from "../build-cache";
import {
  loadCachedFileMapForRepo,
  type GiteaCommitClient,
} from "../load-cached-ledger-file-map";

const MIB = 1024 * 1024;
const FILE_MAP_POOL_MIB = 192;

const load = (
  client: GiteaCommitClient,
  cache: ReturnType<typeof memoryCache>,
  owner: string,
  repo: string,
) =>
  loadCachedFileMapForRepo(client, cache, owner, repo, { committedOnly: true });

/** A client for one repo whose HEAD the test moves. */
function movingHead(sha: string) {
  const { client, counts } = giteaClient({
    "main.bean": "2020-01-01 open Assets:Cash USD\n",
  });
  const head = { sha };
  (
    client.repos as unknown as { repoGetAllCommits: () => Promise<unknown> }
  ).repoGetAllCommits = async () => ({ data: [{ sha: head.sha }] });
  return { client, counts, head };
}

describe("the ledger service cache", () => {
  it("stays under its file map limit, keeps prices, and reads an evicted ledger back", async () => {
    const text = feedText([["2026-09-15", "76000", "2026-09-15T08:25:00Z"]]);
    const { deps, cache, calls } = feedDeps([feedResponse(text, '"e1"')]);
    const price = () =>
      asSignedIn(() =>
        resolveManagedPriceFeed(
          "https://beancount.io/prices/BTC-USD",
          "BTC-USD",
          deps,
        ),
      );
    await price();

    // 3.5 MiB of text counts 7 MiB, so forty books are over four times the pool.
    const book = `; ${"x".repeat(3.5 * MIB)}\n`;
    const { client, counts } = giteaClient({ "main.bean": book });
    const repos = Array.from({ length: 40 }, (_, i) => `book-${i}`);
    for (const repo of repos) await load(client, cache, "o", repo);
    expect(counts.contents).toBe(40);

    let kept = 0;
    for (const repo of repos) {
      const key = CACHE_KEYS.ledger.fileMapBySha("o", repo, SHA);
      if (await cache.get(key)) kept += 1;
    }
    expect(kept).toBeGreaterThan(0);
    expect(kept * 7).toBeLessThanOrEqual(FILE_MAP_POOL_MIB);

    const evicted = await load(client, cache, "o", repos[0]);
    expect(evicted.files["main.bean"]).toBe(book);
    expect(counts.contents).toBe(41);

    expect((await price()).blob?.text).toBe(text);
    expect(calls).toHaveLength(1);
  });

  it("keeps a signed-in reader's ledger through a crawl of large ones", async () => {
    const cache = memoryCache();
    const own = giteaClient({ "main.bean": "2020-01-01 open Assets:Cash\n" });
    await load(own.client, cache, "o", "own");

    const crawled = giteaClient({
      "main.bean": `; ${"x".repeat(3.5 * MIB)}\n`,
    });
    await asyncContext.run(
      { requestId: "crawler", anonymous: true },
      async () => {
        for (let i = 0; i < 20; i += 1) {
          await load(crawled.client, cache, "o", `book-${i}`);
        }
        // The crawler's own latest ledger is kept, in its own store.
        await load(crawled.client, cache, "o", "book-19");
      },
    );
    expect(crawled.counts.contents).toBe(20);

    await load(own.client, cache, "o", "own");
    expect(own.counts.contents).toBe(1);
  });

  it("keeps a 6 MB ledger, which is read from Gitea once", async () => {
    const cache = memoryCache();
    const { client, counts } = giteaClient({
      "main.bean": `; ${"x".repeat(6 * MIB)}\n`,
    });
    await load(client, cache, "o", "large");
    await load(client, cache, "o", "large");
    expect(counts.contents).toBe(1);
  });

  it("gives signed-in readers the rest of a large cache", async () => {
    const cache = createLedgerCache(2048);
    const { client, counts } = giteaClient({
      "main.bean": `; ${"x".repeat(3.5 * MIB)}\n`,
    });
    const readTwice = async () => {
      counts.contents = 0;
      for (let round = 0; round < 2; round += 1) {
        for (let i = 0; i < 60; i += 1) {
          await load(client, cache, "o", `book-${i}`);
        }
      }
      return counts.contents;
    };
    // Sixty books count 420 MiB: over the anonymous cap, under the rest.
    expect(await readTwice()).toBe(60);
    const crawl = { requestId: "crawler", anonymous: true };
    expect(await asyncContext.run(crawl, readTwice)).toBe(120);
  });

  it("keeps a good price through more failing feeds than their pool holds", async () => {
    const text = feedText([["2026-09-15", "76000", "2026-09-15T08:25:00Z"]]);
    const { deps, calls } = feedDeps([
      feedResponse(text, '"e1"'),
      ...Array.from({ length: 1100 }, () => () => feedResponse("", null, 404)),
    ]);
    const resolve = (alias: string) =>
      asSignedIn(() =>
        resolveManagedPriceFeed(
          `https://beancount.io/prices/${alias}`,
          alias,
          deps,
        ),
      );
    await resolve("BTC-USD");
    for (let i = 0; i < 1100; i += 1) await resolve(`X${i}`);
    expect(calls).toHaveLength(1101);

    expect((await resolve("BTC-USD")).blob?.text).toBe(text);
    // The newest failure is still inside its retry window; the oldest was
    // dropped, so the pool of failures is bounded too.
    await resolve("X1099");
    expect(calls).toHaveLength(1101);
    await expect(resolve("X0")).resolves.toMatchObject({ blob: null });
    expect(calls).toHaveLength(1102);
  });
});

describe("file map cache keys", () => {
  it("share one entry between spellings of the owner and repo", async () => {
    const cache = memoryCache();
    const { client, counts } = movingHead(SHA);
    for (const [owner, repo] of [
      ["alice", "books"],
      ["Alice", "books"],
      ["ALICE", "Books"],
    ]) {
      await load(client, cache, owner, repo);
    }
    expect(counts.contents).toBe(1);
  });

  it("evict the previous commit after a push, whatever the owner's case", async () => {
    const cache = memoryCache();
    const next = "f".repeat(40);
    const { client, head } = movingHead(SHA);
    await load(client, cache, "Alice", "books");
    head.sha = next;
    await load(client, cache, "alice", "books");
    const entry = (sha: string) =>
      cache.get(CACHE_KEYS.ledger.fileMapBySha("alice", "books", sha));
    await expect(entry(SHA)).resolves.toBeUndefined();
    await expect(entry(next)).resolves.toBeDefined();
  });
});
