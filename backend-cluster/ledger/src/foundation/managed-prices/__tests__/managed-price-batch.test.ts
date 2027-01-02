import {
  resolveManagedPriceFeeds,
  type ManagedPriceFeedDeps,
} from "../managed-price-cache";
import {
  asSignedIn,
  backgroundRefreshes,
  fakeClock,
  feedResponse,
  feedText,
  memoryCache,
  TEST_CONFIG,
} from "./test-support";

const ORIGIN = "https://beancount.io";
const aliases = (count: number) =>
  Array.from({ length: count }, (_, i) => `C${i}X-USD`);

interface Ask {
  pair: string;
  etag?: string;
}
type Answer = { status: number; etag?: string; body?: string; error?: string };

/** A price host that answers batches with `answer`, and GETs with `get`. */
function priceHost({
  answer,
  batch,
  get = () => feedResponse("", null, 500),
}: {
  answer?: (ask: Ask) => Answer;
  batch?: (asks: Ask[]) => Response | Promise<Response>;
  get?: (alias: string) => Response;
}) {
  const batches: Ask[][] = [];
  const gets: string[] = [];
  const headers: Array<Record<string, string>> = [];
  let running = 0;
  let mostRunning = 0;
  const clock = fakeClock();
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (init.method === "GET") {
      const alias = new URL(url).pathname.replace("/prices/", "");
      gets.push(alias);
      return get(alias);
    }
    expect(url).toBe(`${ORIGIN}/prices/batch`);
    headers.push(init.headers as Record<string, string>);
    const { pairs } = JSON.parse(init.body as string) as { pairs: Ask[] };
    batches.push(pairs);
    running += 1;
    mostRunning = Math.max(mostRunning, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return batch
      ? batch(pairs)
      : Response.json({
          results: pairs.map((ask) => ({ pair: ask.pair, ...answer!(ask) })),
        });
  }) as unknown as typeof fetch;
  const deps: ManagedPriceFeedDeps = {
    cache: memoryCache(),
    config: TEST_CONFIG,
    now: clock.now,
    fetchImpl,
  };
  const load = (names: string[], options?: { refresh?: boolean }) =>
    asSignedIn(() =>
      resolveManagedPriceFeeds(
        names.map((alias) => ({ url: `${ORIGIN}/prices/${alias}`, alias })),
        deps,
        options,
      ),
    );
  return { load, clock, batches, gets, headers, most: () => mostRunning };
}

const textOf = (alias: string, price = "1") => {
  const [commodity, quote] = alias.split("-");
  return feedText([["2026-09-15", price]], { commodity, quote }).replace(
    /^; alias: .*$/mu,
    `; alias: ${alias}`,
  );
};
const priced = ({ pair, etag }: Ask): Answer =>
  etag === `"${pair}"`
    ? { status: 304, etag }
    : { status: 200, etag: `"${pair}"`, body: textOf(pair) };

describe("many feeds in one load", () => {
  it("asks for a hundred pairs a request, two requests at once, without the caller's credential", async () => {
    const host = priceHost({ answer: priced });
    const names = aliases(431);
    const feeds = await host.load(names);
    expect(feeds.map(({ blob }) => blob?.text)).toEqual(
      names.map((alias) => textOf(alias)),
    );
    expect(host.batches.map((asks) => asks.length)).toEqual([
      100, 100, 100, 100, 31,
    ]);
    expect(host.most()).toBe(2);
    expect(host.gets).toEqual([]);
    for (const headers of host.headers) {
      expect(headers).not.toHaveProperty("cookie");
    }
  });

  it("serves the prices it has and refreshes them behind the answer", async () => {
    let price = "1";
    const host = priceHost({
      answer: ({ pair }) => ({
        status: 200,
        etag: `"${pair}-${price}"`,
        body: textOf(pair, price),
      }),
    });
    const names = aliases(3);
    await host.load(names);
    price = "2";
    host.clock.advance(TEST_CONFIG.refreshMs);

    const due = await host.load(names);
    expect(due[0].blob?.text).toBe(textOf(names[0], "1"));
    await host.load(names);
    await backgroundRefreshes();
    expect(host.batches).toHaveLength(2);
    expect(host.batches[1][0]).toEqual({
      pair: names[0],
      etag: `"${names[0]}-1"`,
    });
    const after = await host.load(names);
    expect(after[0].blob?.text).toBe(textOf(names[0], "2"));
  });

  it("keeps the revision of a pair the service reports unchanged", async () => {
    const host = priceHost({ answer: priced });
    await host.load(aliases(2));
    host.clock.advance(TEST_CONFIG.refreshMs);
    const [feed] = await host.load(aliases(2), { refresh: true });
    expect(feed.blob?.text).toBe(textOf("C0X-USD"));
    expect(feed.head).toMatchObject({
      checkedAt: host.clock.now(),
      lastError: null,
    });
    expect(host.gets).toEqual([]);
  });

  it("gives each pair its own answer", async () => {
    const answers: Record<string, Answer> = {
      "GOOD-USD": { status: 200, etag: '"g"', body: textOf("GOOD-USD") },
      "NOPE-USD": {
        status: 404,
        error: 'unknown price pair "NOPE-USD": no such commodity',
      },
      VTI: { status: 404, error: '"VTI" is a commodity, not a pair' },
      "COLD-USD": { status: 503, error: "price history not ready" },
    };
    const host = priceHost({
      answer: ({ pair }) => answers[pair],
      get: (alias) =>
        alias === "VTI"
          ? feedResponse(`${ORIGIN}/prices/VTI-USD\n`)
          : feedResponse(textOf(alias)),
    });
    const [good, nope, bare, cold] = await host.load(Object.keys(answers));
    expect(good.blob?.revision).toBe("g");
    expect(nope.head).toMatchObject({ noSuchPair: true });
    // Only the GET lists a commodity's pairs, and loads a missing history.
    expect(host.gets.sort()).toEqual(["COLD-USD", "VTI"]);
    expect(bare.head.lastError).toContain("did you mean");
    expect(cold.blob?.text).toBe(textOf("COLD-USD"));
  });

  it("does not make a load wait again for a name the service does not know", async () => {
    const host = priceHost({
      answer: () => ({ status: 404, error: 'unknown price pair "X"' }),
    });
    await host.load(aliases(2));
    host.clock.advance(TEST_CONFIG.retryMs);
    const again = await host.load(aliases(2));
    expect(again[0].head.checkedAt).toBe(
      host.clock.now() - TEST_CONFIG.retryMs,
    );
    await backgroundRefreshes();
    expect(host.batches).toHaveLength(2);
  });

  it.each([
    ["404", () => new Response("no such page", { status: 404 })],
    ["405", () => new Response(null, { status: 405 })],
    ["501", () => new Response(null, { status: 501 })],
    ["a page", () => new Response("<html></html>")],
    ["other pairs", () => Response.json({ results: [{}, {}] })],
  ])(
    "asks a host that answers the batch with %s for each feed",
    async (_label, batch) => {
      const host = priceHost({
        batch,
        get: (alias) => feedResponse(textOf(alias)),
      });
      const feeds = await host.load(aliases(2));
      expect(host.gets).toEqual(aliases(2));
      expect(feeds.every(({ blob }) => blob !== null)).toBe(true);
    },
  );

  it.each([
    ["HTTP 500", () => new Response(null, { status: 500 })],
    [
      "connection refused",
      () => Promise.reject(new Error("connection refused")),
    ],
  ])(
    "does not ask again pair by pair after %s, and keeps the prices it has",
    async (message, failing) => {
      let down = false;
      const host = priceHost({
        batch: (asks) =>
          down
            ? failing()
            : Response.json({
                results: asks.map((ask) => ({
                  pair: ask.pair,
                  ...priced(ask),
                })),
              }),
      });
      await host.load(aliases(2));
      down = true;
      host.clock.advance(TEST_CONFIG.refreshMs);
      const [feed] = await host.load(aliases(2), { refresh: true });
      expect(feed.blob?.text).toBe(textOf("C0X-USD"));
      expect(feed.head.lastError).toContain(message);
      expect(host.gets).toEqual([]);
    },
  );

  describe("with a slow service", () => {
    beforeEach(() =>
      jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick"] }),
    );
    afterEach(() => jest.useRealTimers());

    it("asks once more after the wait a busy service names", async () => {
      let busy = true;
      const host = priceHost({
        batch: (asks) => {
          if (!busy) {
            return Response.json({
              results: asks.map((ask) => ({ pair: ask.pair, ...priced(ask) })),
            });
          }
          busy = false;
          return new Response(null, {
            status: 429,
            headers: { "retry-after": "5" },
          });
        },
      });
      const loading = host.load(aliases(2));
      await backgroundRefreshes();
      expect(host.batches).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(5_000);
      expect((await loading)[0].blob?.text).toBe(textOf("C0X-USD"));
    });

    it("answers a first load after ten seconds and lets the fetch finish", async () => {
      let answer = () => {};
      const ready = new Promise<void>((resolve) => (answer = resolve));
      const host = priceHost({
        batch: async (asks) => {
          await ready;
          return Response.json({
            results: asks.map((ask) => ({ pair: ask.pair, ...priced(ask) })),
          });
        },
      });
      const loading = host.load(aliases(2));
      await backgroundRefreshes();
      await jest.advanceTimersByTimeAsync(10_000);
      const [waiting] = await loading;
      expect(waiting).toMatchObject({
        blob: null,
        head: { lastError: "still loading; reload in a moment" },
      });
      answer();
      await backgroundRefreshes();
      const [ready1] = await host.load(aliases(2));
      expect(ready1.blob?.text).toBe(textOf("C0X-USD"));
      expect(host.batches).toHaveLength(1);
    });
  });
});
