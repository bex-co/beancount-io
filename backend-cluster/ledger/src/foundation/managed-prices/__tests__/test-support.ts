import type { ManagedPricesConfig } from "@/config";
import { asyncContext } from "@/shared/async-context";
import { createLedgerCache } from "@/foundation/clients/build-cache";
import type { CacheHelper } from "@/shared/cache";
import type { GiteaCommitClient } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  resolveManagedPriceFeeds,
  type ManagedPriceFeedDeps,
  type ResolvedManagedPriceFeed,
} from "../managed-price-cache";

/** The in-memory cache production uses, fresh for each test. */
export function memoryCache(): CacheHelper {
  return createLedgerCache();
}

export const TEST_CONFIG: ManagedPricesConfig = {
  origins: ["https://beancount.io"],
  refreshMs: 5 * 60 * 1000,
  retryMs: 60 * 1000,
  fetchTimeoutMs: 1000,
  maxBodyBytes: 1024 * 1024,
  maxFeedsPerLedger: 500,
  gatedPriceHost: "beancount.io",
  gatedPriceCookieName: "authSess:beancount.io",
};

/**
 * Run `fn` as a signed-in caller: the request carries a relayed credential, as
 * backend-v2 forwards one for a signed-in user. Under `TEST_CONFIG`, as on the
 * hosted service, only such a load refreshes a beancount.io feed.
 */
export function asSignedIn<T>(
  fn: () => Promise<T>,
  sessionToken = "tok-signed-in",
): Promise<T> {
  return asyncContext.run({ requestId: "req-signed-in", sessionToken }, fn);
}

/** Let the refreshes a load left behind it finish. */
export async function backgroundRefreshes(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** One load of one feed, as it answers. */
export async function loadFeed(
  url: string,
  alias: string,
  deps: ManagedPriceFeedDeps,
  options?: { refresh?: boolean },
): Promise<ResolvedManagedPriceFeed> {
  const [feed] = await resolveManagedPriceFeeds(
    [{ url, alias }],
    deps,
    options,
  );
  return feed;
}

/** What the cache serves once the refresh this load started has finished. */
export async function resolveManagedPriceFeed(
  url: string,
  alias: string,
  deps: ManagedPriceFeedDeps,
): Promise<ResolvedManagedPriceFeed> {
  await loadFeed(url, alias, deps);
  await backgroundRefreshes();
  return loadFeed(url, alias, deps);
}

/** A controllable clock starting at a fixed instant. */
export function fakeClock(start = Date.parse("2026-09-15T08:30:00Z")) {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
  };
}

/** A scripted fetch: each call shifts the next response (or throws). */
export function scriptedFetch(
  responses: Array<Response | Error | (() => Response)>,
): {
  fetchImpl: typeof fetch;
  calls: Array<{ url: string; init: RequestInit }>;
} {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

/** Cache, clock, and scripted fetch composed into overlay/cache deps. */
export function feedDeps(
  responses: Parameters<typeof scriptedFetch>[0],
  clock = fakeClock(),
): {
  deps: ManagedPriceFeedDeps;
  cache: CacheHelper;
  calls: ReturnType<typeof scriptedFetch>["calls"];
  clock: ReturnType<typeof fakeClock>;
} {
  const cache = memoryCache();
  const { fetchImpl, calls } = scriptedFetch(responses);
  return {
    deps: { cache, config: TEST_CONFIG, now: clock.now, fetchImpl },
    cache,
    calls,
    clock,
  };
}

export function feedResponse(
  text: string,
  etag: string | null = '"etag-1"',
  status = 200,
): Response {
  // A 304 (or 204) response cannot carry a body, even an empty string.
  return new Response(status === 304 || status === 204 ? null : text, {
    status,
    headers: etag ? { etag, "content-type": "text/plain" } : {},
  });
}

export function feedText(
  points: Array<[string, string, string?]>,
  header: { commodity?: string; quote?: string; revision?: string } = {},
): string {
  const commodity = header.commodity ?? "BTC";
  const quote = header.quote ?? "USD";
  const lines = [
    `; alias: ${commodity}${quote}`,
    `; commodity: ${commodity}`,
    `; quote: ${quote}`,
    "; source: test",
    `; revision: ${header.revision ?? "r1"}`,
    "",
  ];
  for (const [date, price, observedAt] of points) {
    lines.push(`${date} price ${commodity} ${price} ${quote}`);
    lines.push('  price-source: "test"');
    if (observedAt) lines.push(`  observed-at: "${observedAt}"`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

export const SHA = "0123456789abcdef0123456789abcdef01234567";

/**
 * A Gitea client serving one commit with `main.bean` that includes the feed.
 * `getTree` and `repoGetContents` are counted so a price refresh can be shown
 * to cost no repository round trip.
 */
export function giteaClient(files: Record<string, string>) {
  const counts = { commits: 0, tree: 0, contents: 0 };
  const client = {
    repos: {
      repoGetAllCommits: async () => {
        counts.commits += 1;
        return { data: [{ sha: SHA }] };
      },
      getTree: async () => {
        counts.tree += 1;
        return {
          data: {
            sha: SHA,
            truncated: false,
            tree: Object.entries(files).map(([path, content]) => ({
              path,
              type: "blob",
              size: Buffer.byteLength(content),
            })),
          },
        };
      },
      repoGetContents: async (_o: string, _r: string, filepath: string) => {
        counts.contents += 1;
        return {
          data: {
            type: "file",
            path: filepath,
            content: Buffer.from(files[filepath], "utf8").toString("base64"),
            encoding: "base64",
          },
        };
      },
    },
  } as unknown as GiteaCommitClient;
  return { client, counts };
}
