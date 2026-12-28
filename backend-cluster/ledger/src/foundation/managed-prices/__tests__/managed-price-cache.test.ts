import { asyncContext } from "@/shared/async-context";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import {
  managedPriceUrlHash,
  requestManagedPriceRefresh,
  resolveManagedPriceFeed,
  type PriceFeedHead,
} from "../managed-price-cache";
import {
  asSignedIn,
  feedDeps,
  feedResponse,
  feedText,
  TEST_CONFIG,
} from "./test-support";

const URL_A = "https://beancount.io/prices/BTC-USD";
const ALIAS = "BTC-USD";
const HASH = managedPriceUrlHash(URL_A);
const T1 = feedText([["2026-09-15", "76000", "2026-09-15T08:25:00Z"]]);
const T2 = feedText([["2026-09-15", "77000", "2026-09-15T08:35:00Z"]], {
  revision: "r2",
});

/** A signed-in load of the gated feed, the kind that refreshes it. */
const resolve = (deps: ReturnType<typeof feedDeps>["deps"]) =>
  asSignedIn(() => resolveManagedPriceFeed(URL_A, ALIAS, deps));

/** A request with no credential: a visitor reading a public ledger. */
const resolveAnonymously = (
  deps: ReturnType<typeof feedDeps>["deps"],
  url = URL_A,
) =>
  asyncContext.run({ requestId: "req-anonymous" }, () =>
    resolveManagedPriceFeed(url, ALIAS, deps),
  );

const headOf = (cache: ReturnType<typeof feedDeps>["cache"]) =>
  cache.get<PriceFeedHead>(CACHE_KEYS.ledger.priceFeedHead(HASH));

/** The head of a feed that has only ever failed, which has its own key. */
const unvalidatedHeadOf = (cache: ReturnType<typeof feedDeps>["cache"]) =>
  cache.get<PriceFeedHead>(CACHE_KEYS.ledger.unvalidatedPriceFeedHead(HASH));

/** How long a manual refresh leaves a just-checked feed alone. */
const COOLDOWN_MS = 30 * 1000;

describe("resolveManagedPriceFeed", () => {
  it("fetches on first use, stores the blob and head, and re-arms five minutes ahead", async () => {
    const { deps, cache, calls, clock } = feedDeps([feedResponse(T1, '"e1"')]);
    const result = await resolve(deps);
    expect(result.blob).toMatchObject({
      url: URL_A,
      revision: "e1",
      etag: '"e1"',
      text: T1,
      fetchedAt: clock.now(),
    });
    expect(result.blob?.feed.prices).toHaveLength(1);
    await expect(
      cache.get<PriceFeedHead>(CACHE_KEYS.ledger.priceFeedHead(HASH)),
    ).resolves.toEqual({
      revision: "e1",
      checkedAt: clock.now(),
      nextRefreshAt: clock.now() + TEST_CONFIG.refreshMs,
      lastError: null,
    });
    await expect(
      cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1")),
    ).resolves.toMatchObject({ revision: "e1" });
    expect(calls).toHaveLength(1);
  });

  it("serves from cache inside the window without touching the network", async () => {
    const { deps, calls, clock } = feedDeps([feedResponse(T1)]);
    await resolve(deps);
    clock.advance(TEST_CONFIG.refreshMs - 1);
    const again = await resolve(deps);
    expect(again.blob?.text).toBe(T1);
    expect(calls).toHaveLength(1);
  });

  // Wraps the call the way the middleware does in production, so these cover
  // the ambient read that actually ships rather than an injected substitute.
  const asCaller = <T>(sessionToken: string, fn: () => Promise<T>) =>
    asyncContext.run({ requestId: "req-test", sessionToken }, fn);

  it("presents the caller's token as a cookie to the gated host only", async () => {
    const gated = feedDeps([feedResponse(T1)]);
    await asCaller("tok-abc", () =>
      resolveManagedPriceFeed(URL_A, ALIAS, gated.deps),
    );
    expect(gated.calls[0].init.headers).toMatchObject({
      cookie: "authSess:beancount.io=tok-abc",
    });

    const elsewhere = feedDeps([feedResponse(T1)]);
    await asCaller("tok-abc", () =>
      resolveManagedPriceFeed(
        "https://other.example/prices/BTC-USD",
        ALIAS,
        elsewhere.deps,
      ),
    );
    expect(elsewhere.calls[0].init.headers).not.toHaveProperty("cookie");
  });

  it.each([
    ["another host entirely", "https://other.example/prices/BTC-USD"],
    ["a lookalike host", "https://beancount.io.evil.example/prices/BTC-USD"],
    ["a sibling subdomain", "https://www.beancount.io/prices/BTC-USD"],
    [
      "a non-price path on the gated host",
      "https://beancount.io/catalog/BTC-USD",
    ],
    ["the bare prices path", "https://beancount.io/prices"],
  ])("never relays the credential to %s", async (_label, url) => {
    const { deps, calls } = feedDeps([feedResponse(T1)]);
    await asCaller("tok-abc", () => resolveManagedPriceFeed(url, ALIAS, deps));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(url);
    expect(calls[0].init.headers).not.toHaveProperty("cookie");
  });

  it("fetches anonymously when the relay is disabled by configuration", async () => {
    const { deps, calls } = feedDeps([feedResponse(T1)]);
    const disabled = {
      ...deps,
      config: { ...TEST_CONFIG, gatedPriceHost: "" },
    };
    await asCaller("tok-abc", () =>
      resolveManagedPriceFeed(URL_A, ALIAS, disabled),
    );
    expect(calls[0].init.headers).not.toHaveProperty("cookie");
  });

  it("scopes the credential on the conditional refresh, not just the first fetch", async () => {
    const { deps, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse("", null, 304),
    ]);
    await asCaller("tok-first", () =>
      resolveManagedPriceFeed(URL_A, ALIAS, deps),
    );
    clock.advance(TEST_CONFIG.refreshMs);
    // A later caller refreshes the same feed; the 304 path must present that
    // caller's own token, not the one cached with the previous revision.
    const again = await asCaller("tok-second", () =>
      resolveManagedPriceFeed(URL_A, ALIAS, deps),
    );
    expect(again.blob?.revision).toBe("e1");
    expect(calls[0].init.headers).toMatchObject({
      cookie: "authSess:beancount.io=tok-first",
    });
    expect(calls[1].init.headers).toMatchObject({
      "if-none-match": '"e1"',
      cookie: "authSess:beancount.io=tok-second",
    });
  });

  it("keeps the refresh of a non-gated feed anonymous too", async () => {
    const url = "https://other.example/prices/BTC-USD";
    const { deps, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse("", null, 304),
    ]);
    await asCaller("tok-abc", () => resolveManagedPriceFeed(url, ALIAS, deps));
    clock.advance(TEST_CONFIG.refreshMs);
    await asCaller("tok-abc", () => resolveManagedPriceFeed(url, ALIAS, deps));
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.init.headers).not.toHaveProperty("cookie");
    }
  });

  it("gives each concurrent caller its own token across different feeds", async () => {
    // Two callers, two feeds, one process: the token is read inside the fetch
    // lock, so each request's own store must reach its own fetch.
    const URL_B = "https://beancount.io/prices/BTC-USD.2";
    const { deps, calls } = feedDeps([feedResponse(T1), feedResponse(T1)]);
    await Promise.all([
      asCaller("tok-alice", () => resolveManagedPriceFeed(URL_A, ALIAS, deps)),
      asCaller("tok-bob", () => resolveManagedPriceFeed(URL_B, ALIAS, deps)),
    ]);
    const cookieFor = (url: string) =>
      (
        calls.find((c) => c.url === url)?.init.headers as
          Record<string, string> | undefined
      )?.cookie;
    expect(calls).toHaveLength(2);
    expect(cookieFor(URL_A)).toBe("authSess:beancount.io=tok-alice");
    expect(cookieFor(URL_B)).toBe("authSess:beancount.io=tok-bob");
  });

  it("gives a load with no active request store no credential and no gated fetch", async () => {
    // A background load runs alongside a request; it must not inherit the
    // request's credential, so it cannot pass the gate either.
    const URL_B = "https://beancount.io/prices/BTC-USD.2";
    const URL_C = "https://other.example/prices/BTC-USD";
    const { deps, calls } = feedDeps([feedResponse(T1), feedResponse(T1)]);
    const [, gated] = await Promise.all([
      asCaller("tok-alice", () => resolveManagedPriceFeed(URL_A, ALIAS, deps)),
      resolveManagedPriceFeed(URL_B, ALIAS, deps),
      resolveManagedPriceFeed(URL_C, ALIAS, deps),
    ]);
    const headersFor = (url: string) =>
      calls.find((c) => c.url === url)?.init.headers as Record<string, string>;
    expect(calls.map((c) => c.url).sort()).toEqual([URL_A, URL_C].sort());
    expect(gated.blob).toBeNull();
    expect(headersFor(URL_A)).toMatchObject({
      cookie: "authSess:beancount.io=tok-alice",
    });
    expect(headersFor(URL_C)).not.toHaveProperty("cookie");
  });

  it("never fetches a gated feed for a caller with no credential, and leaves a cold feed to the next signed-in load", async () => {
    const { deps, cache, calls } = feedDeps([feedResponse(T1, '"e1"')]);
    const anonymous = await resolveAnonymously(deps);
    expect(anonymous).toEqual({
      blob: null,
      head: {
        revision: null,
        checkedAt: 0,
        nextRefreshAt: 0,
        lastError: null,
      },
    });
    expect(calls).toHaveLength(0);
    await expect(headOf(cache)).resolves.toBeUndefined();

    // No clock advance: nothing holds the signed-in load off.
    const signedIn = await resolve(deps);
    expect(signedIn.blob?.revision).toBe("e1");
    expect(signedIn.head.lastError).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers).toMatchObject({
      cookie: "authSess:beancount.io=tok-signed-in",
    });
  });

  it("serves a caller with no credential the last revision past its window, without fetching or re-arming", async () => {
    const { deps, cache, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T2, '"e2"'),
    ]);
    await resolve(deps);
    const armed = await headOf(cache);
    clock.advance(TEST_CONFIG.refreshMs);

    const anonymous = await resolveAnonymously(deps);
    expect(anonymous.blob).toMatchObject({ revision: "e1", text: T1 });
    expect(anonymous.head).toEqual(armed);
    expect(calls).toHaveLength(1);
    await expect(headOf(cache)).resolves.toEqual(armed);

    // Still due, so the next signed-in load refreshes it.
    const signedIn = await resolve(deps);
    expect(signedIn.blob).toMatchObject({ revision: "e2", text: T2 });
    expect(calls).toHaveLength(2);
  });

  it("serves a caller with no credential a recorded failure without retrying it", async () => {
    const { deps, cache, calls, clock } = feedDeps([
      feedResponse("nope", null, 500),
    ]);
    await resolve(deps);
    const failed = await unvalidatedHeadOf(cache);
    expect(failed?.lastError).toEqual(expect.any(String));
    clock.advance(TEST_CONFIG.retryMs);
    const anonymous = await resolveAnonymously(deps);
    expect(anonymous).toEqual({ blob: null, head: failed });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["the relay is off", URL_A, { ...TEST_CONFIG, gatedPriceHost: "" }],
    [
      "the host is not gated",
      "https://other.example/prices/BTC-USD",
      TEST_CONFIG,
    ],
  ])(
    "still fetches for a caller with no credential when %s",
    async (_label, url, config) => {
      const { deps, cache, calls } = feedDeps([feedResponse(T1, '"e1"')]);
      const anonymous = await resolveAnonymously({ ...deps, config }, url);
      expect(anonymous.blob?.revision).toBe("e1");
      expect(calls).toHaveLength(1);
      expect(calls[0].init.headers).not.toHaveProperty("cookie");
      await expect(
        cache.get(CACHE_KEYS.ledger.priceFeedHead(managedPriceUrlHash(url))),
      ).resolves.toMatchObject({ revision: "e1" });
    },
  );

  it("sends a conditional GET after the window and treats 304 as a refresh", async () => {
    const { deps, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse("", null, 304),
    ]);
    await resolve(deps);
    clock.advance(TEST_CONFIG.refreshMs);
    const again = await resolve(deps);
    expect(calls).toHaveLength(2);
    expect(calls[1].init.headers).toMatchObject({ "if-none-match": '"e1"' });
    expect(again.blob?.revision).toBe("e1");
    expect(again.head).toEqual({
      revision: "e1",
      checkedAt: clock.now(),
      nextRefreshAt: clock.now() + TEST_CONFIG.refreshMs,
      lastError: null,
    });
  });

  it("swaps to a new revision on 200 and deletes the superseded blob", async () => {
    const { deps, cache, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T2, '"e2"'),
    ]);
    await resolve(deps);
    clock.advance(TEST_CONFIG.refreshMs);
    const next = await resolve(deps);
    expect(next.blob).toMatchObject({ revision: "e2", text: T2 });
    await expect(
      cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1")),
    ).resolves.toBeUndefined();
    await expect(
      cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e2")),
    ).resolves.toMatchObject({ revision: "e2" });
  });

  it.each([
    ["a timeout", () => Object.assign(new Error("t"), { name: "AbortError" })],
    ["a 429", () => feedResponse("slow down", null, 429)],
    ["a 404", () => feedResponse("unknown alias", null, 404)],
    ["an empty body", () => feedResponse("", '"e9"')],
    [
      "a transaction in the body",
      () =>
        feedResponse(
          `${T1}2026-09-15 * "x"\n  Assets:A 1 USD\n  Assets:B -1 USD\n`,
          '"e9"',
        ),
    ],
    [
      "a changed commodity pair",
      () =>
        feedResponse(
          feedText([["2026-09-15", "1"]], { commodity: "ETH" }),
          '"e9"',
        ),
    ],
    [
      "an invalid decimal",
      () => feedResponse("2026-09-15 price BTC 1e5 USD\n", '"e9"'),
    ],
  ])(
    "keeps the last revision through %s and backs off one minute",
    async (_label, make) => {
      const failure = make();
      const { deps, cache, calls, clock } = feedDeps([
        feedResponse(T1, '"e1"'),
        failure instanceof Error ? failure : () => failure,
      ]);
      await resolve(deps);
      clock.advance(TEST_CONFIG.refreshMs);
      const degraded = await resolve(deps);
      expect(calls).toHaveLength(2);
      expect(degraded.blob).toMatchObject({ revision: "e1", text: T1 });
      expect(degraded.head).toEqual({
        revision: "e1",
        checkedAt: clock.now(),
        nextRefreshAt: clock.now() + TEST_CONFIG.retryMs,
        lastError: expect.any(String),
      });
      await expect(
        cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1")),
      ).resolves.toMatchObject({ revision: "e1" });
      await expect(
        cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e9")),
      ).resolves.toBeUndefined();
    },
  );

  it("accepts a header alias that differs only in separators or case", async () => {
    // feedText writes the pre-rename `; alias: BTCUSD`; the URL alias is BTC-USD.
    const { deps } = feedDeps([feedResponse(T1, '"e1"')]);
    const result = await asSignedIn(() =>
      resolveManagedPriceFeed(URL_A, "btc-usd", deps),
    );
    expect(result.blob?.revision).toBe("e1");
    expect(result.head.lastError).toBeNull();
  });

  it("rejects a first revision whose header alias is not the requested instrument", async () => {
    const { deps } = feedDeps([
      feedResponse(
        feedText([["2026-09-15", "1"]], { commodity: "ETH" }),
        '"e1"',
      ),
    ]);
    const result = await resolve(deps);
    expect(result.blob).toBeNull();
    expect(result.head.lastError).toBe(
      "invalid feed: feed alias ETHUSD does not match the requested BTC-USD",
    );
  });

  it("reports unavailable with the cause when no revision ever validated", async () => {
    const { deps, calls, clock } = feedDeps([
      feedResponse("nope", null, 500),
      feedResponse(T1, '"e1"'),
    ]);
    const first = await resolve(deps);
    expect(first.blob).toBeNull();
    expect(first.head.lastError).toBe("fetch failed (http): HTTP 500");
    // Inside the retry window nothing is fetched again.
    clock.advance(TEST_CONFIG.retryMs - 1);
    const held = await resolve(deps);
    expect(held.blob).toBeNull();
    expect(calls).toHaveLength(1);
    // After it, recovery needs validated data.
    clock.advance(1);
    const recovered = await resolve(deps);
    expect(recovered.blob?.revision).toBe("e1");
    expect(recovered.head.lastError).toBeNull();
  });

  it("marks a name that is no pair until the server answers otherwise, and keeps serving a cached revision", async () => {
    const unknown = () =>
      feedResponse('unknown price pair "BTC-USD": no price path\n', null, 404);
    const { deps, clock } = feedDeps([
      unknown(),
      feedResponse("nope", null, 503),
      feedResponse(T1, '"e1"'),
      unknown(),
    ]);
    const first = await resolve(deps);
    expect(first.blob).toBeNull();
    expect(first.head).toMatchObject({
      noSuchPair: true,
      lastError:
        "no such price pair; choose one at https://beancount.io/live-prices",
    });
    clock.advance(TEST_CONFIG.retryMs);
    const down = await resolve(deps);
    expect(down.head.lastError).toBe("fetch failed (http): HTTP 503");
    expect(down.head).not.toHaveProperty("noSuchPair");
    clock.advance(TEST_CONFIG.retryMs);
    expect((await resolve(deps)).head.lastError).toBeNull();
    clock.advance(TEST_CONFIG.refreshMs);
    const delisted = await resolve(deps);
    expect(delisted.blob?.revision).toBe("e1");
    expect(delisted.head.noSuchPair).toBe(true);
  });

  it("re-fetches when the head is fresh but its blob was evicted", async () => {
    const { deps, cache, calls } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T1, '"e1"'),
    ]);
    await resolve(deps);
    await cache.del(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1"));
    const again = await resolve(deps);
    expect(again.blob?.text).toBe(T1);
    expect(calls).toHaveLength(2);
    // No stale ETag is offered for a blob that no longer exists.
    expect(calls[1].init.headers).not.toHaveProperty("if-none-match");
  });

  it("replaces a revision cached under the looser commodity grammar (w5/377)", async () => {
    const { deps, cache, calls } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T1, '"e2"'),
    ]);
    await resolve(deps);
    const key = CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1");
    const cached = await cache.get<{ feed: { commodity: string } }>(key);
    // What a `BTC-` feed validated as before the grammar required a final
    // letter or digit: served, it breaks loads, and its pair pinned the feed.
    await cache.set(
      key,
      { ...cached, feed: { ...cached?.feed, commodity: "BTC-" } },
      TTL.HOUR_24,
    );
    const again = await resolve(deps);
    expect(calls).toHaveLength(2);
    expect(again.blob?.feed.commodity).toBe("BTC");
    expect(again.head.lastError).toBeNull();
  });

  it("coalesces concurrent loads for one URL into a single fetch", async () => {
    const { deps, calls } = feedDeps([feedResponse(T1, '"e1"')]);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => resolve(deps)),
    );
    expect(calls).toHaveLength(1);
    expect(new Set(results.map((r) => r.blob?.revision))).toEqual(
      new Set(["e1"]),
    );
  });

  it("falls back to a body hash when the server sends no ETag", async () => {
    const { deps } = feedDeps([feedResponse(T1, null)]);
    const result = await resolve(deps);
    expect(result.blob?.revision).toMatch(/^[0-9a-f]{64}$/u);
    expect(result.blob?.etag).toBeNull();
  });
});

describe("requestManagedPriceRefresh", () => {
  it("makes a fresh feed due now, so the next load re-fetches inside the window", async () => {
    const { deps, cache, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T2, '"e2"'),
    ]);
    await resolve(deps);
    const checkedAt = clock.now();
    clock.advance(COOLDOWN_MS);
    await requestManagedPriceRefresh(URL_A, deps);
    await expect(headOf(cache)).resolves.toEqual({
      revision: "e1",
      checkedAt,
      nextRefreshAt: 0,
      lastError: null,
    });
    // Still inside the five-minute window: without the refresh this load
    // would be a cache hit.
    const next = await resolve(deps);
    expect(calls).toHaveLength(2);
    expect(calls[1].init.headers).toMatchObject({ "if-none-match": '"e1"' });
    expect(next.blob).toMatchObject({ revision: "e2", text: T2 });
  });

  it.each([
    ["succeeded", () => feedResponse(T2, '"e2"'), null],
    ["failed", () => feedResponse("slow down", null, 429), "429"],
  ])(
    "leaves a feed alone for 30 seconds after a refresh that %s",
    async (_label, second, error) => {
      const { deps, calls, clock } = feedDeps([
        feedResponse(T1, '"e1"'),
        second,
        feedResponse(T2, '"e3"'),
      ]);
      const refresh = async () => {
        await requestManagedPriceRefresh(URL_A, deps);
        return resolve(deps);
      };
      await resolve(deps);
      clock.advance(COOLDOWN_MS);
      const refreshed = await refresh();
      expect(calls).toHaveLength(2);

      clock.advance(COOLDOWN_MS - 1);
      const held = await refresh();
      expect(calls).toHaveLength(2);
      expect(held).toEqual(refreshed);
      if (error) expect(held.head.lastError).toContain(error);

      clock.advance(1);
      await expect(refresh()).resolves.toMatchObject({
        blob: { revision: "e3" },
      });
      expect(calls).toHaveLength(3);
    },
  );

  it("shares one fetch between refreshes that arrive together", async () => {
    const { deps, calls, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse(T2, '"e2"'),
    ]);
    await resolve(deps);
    clock.advance(COOLDOWN_MS);
    const results = await Promise.all(
      Array.from({ length: 5 }, async () => {
        await requestManagedPriceRefresh(URL_A, deps);
        return resolve(deps);
      }),
    );
    expect(calls).toHaveLength(2);
    for (const { blob } of results) expect(blob?.revision).toBe("e2");
  });

  it("keeps serving the last validated revision when the forced re-fetch fails", async () => {
    const { deps, cache, clock } = feedDeps([
      feedResponse(T1, '"e1"'),
      feedResponse("slow down", null, 429),
    ]);
    await resolve(deps);
    clock.advance(COOLDOWN_MS);
    await requestManagedPriceRefresh(URL_A, deps);
    const degraded = await resolve(deps);
    expect(degraded.blob).toMatchObject({ revision: "e1", text: T1 });
    expect(degraded.head).toEqual({
      revision: "e1",
      checkedAt: clock.now(),
      nextRefreshAt: clock.now() + TEST_CONFIG.retryMs,
      lastError: expect.stringContaining("429"),
    });
    await expect(
      cache.get(CACHE_KEYS.ledger.priceFeedBlob(HASH, "e1")),
    ).resolves.toMatchObject({ revision: "e1" });
  });

  it("keeps the recorded error until a re-fetch actually clears it", async () => {
    const { deps, cache, clock } = feedDeps([
      feedResponse("gone", null, 404),
      feedResponse(T1, '"e1"'),
    ]);
    await resolve(deps);
    const failed = await unvalidatedHeadOf(cache);
    expect(failed?.lastError).toEqual(expect.any(String));
    clock.advance(COOLDOWN_MS);
    await requestManagedPriceRefresh(URL_A, deps);
    await expect(unvalidatedHeadOf(cache)).resolves.toEqual({
      ...failed,
      nextRefreshAt: 0,
    });
    const recovered = await resolve(deps);
    expect(recovered.head).toMatchObject({ revision: "e1", lastError: null });
    await expect(unvalidatedHeadOf(cache)).resolves.toBeUndefined();
  });

  it("writes nothing for a feed that was never fetched", async () => {
    const { deps, cache } = feedDeps([]);
    await requestManagedPriceRefresh(URL_A, deps);
    await expect(headOf(cache)).resolves.toBeUndefined();
    await expect(unvalidatedHeadOf(cache)).resolves.toBeUndefined();
  });
});
