import type { ManagedPricesConfig } from "@/config";
import { getSessionToken } from "@/shared/async-context";
import { sliceSha256 } from "@/foundation/rustledger/source-slice";
import { CACHE_KEYS, TTL, type CacheHelper } from "@/shared/cache";
import { logger } from "@/shared/logger";
import { fetchManagedPriceFeeds } from "./managed-price-batch";
import {
  isFeedCommodity,
  validateManagedPriceText,
  type ManagedPriceFetchResult,
  type ManagedPriceFeedSummary,
  type ManagedPriceValidation,
} from "./managed-price-feed";
import {
  isGatedManagedPriceUrl,
  managedPriceCookieFor,
} from "./managed-price-policy";

const log = logger.child({ module: "managed-prices" });
/** A manual refresh this soon after the last check returns what it found. */
const MANUAL_REFRESH_COOLDOWN_MS = 30 * 1000;
/** How long one load waits for feeds it has no prices for. */
const MAX_LOAD_WAIT_MS = 10 * 1000;

/**
 * Feed cache for managed price includes (ADR 015 section 5): an immutable
 * blob per validated revision plus a small mutable head per URL. Refresh is
 * driven by `head.nextRefreshAt` (time stamps), never by key expiry, and a
 * failed or invalid refresh only records the error while the previous
 * revision keeps serving. A load that finds a feed due serves the revision it
 * has and refreshes behind the answer; it waits only for a feed it has no
 * prices for. Concurrent loads for one URL share a single fetch, across every
 * ledger on the node.
 */

interface PriceFeedBlob {
  url: string;
  revision: string;
  etag: string | null;
  text: string;
  /** Epoch ms of the fetch that produced these bytes. */
  fetchedAt: number;
  feed: ManagedPriceFeedSummary;
}

export interface PriceFeedHead {
  /** The revision currently serving; null until one validates. */
  revision: string | null;
  /** Epoch ms of the last fetch, successful or not. */
  checkedAt: number;
  /** Epoch ms after which the next load re-fetches. */
  nextRefreshAt: number;
  /** Why the last refresh failed, cleared by the next success. */
  lastError: string | null;
  /** That failure was the server's answer that the URL names no pair. */
  noSuchPair?: true;
}

export interface ManagedPriceFeedDeps {
  cache: CacheHelper;
  config: ManagedPricesConfig;
  /** Injectable clock (epoch ms) so tests control refresh windows. */
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface ResolvedManagedPriceFeed {
  /** The revision now serving, or null when none has ever validated. */
  blob: PriceFeedBlob | null;
  head: PriceFeedHead;
}

/** Stable, key-safe identity for a canonical feed URL. */
export function managedPriceUrlHash(url: string): string {
  return sliceSha256(url).slice(0, 32);
}

/**
 * The revision id for a fetched body: the server's strong ETag when it sends
 * one (sanitized to key-safe characters), else the body's own SHA-256.
 */
function revisionFor(etag: string | null, text: string): string {
  if (etag) {
    const safe = etag
      .replace(/^W\//u, "")
      .replace(/"/gu, "")
      .replace(/[^A-Za-z0-9._-]/gu, "");
    if (safe.length > 0 && safe.length <= 128) return safe;
  }
  return sliceSha256(text);
}

/** `BTC-USD`, `BTC-USD`, and `btc_usd` name the same instrument. */
const canonicalAlias = (alias: string): string =>
  alias.replace(/[^A-Za-z0-9]/gu, "").toUpperCase();

/**
 * A body that parses as prices can still be the wrong instrument: reject a
 * feed whose header alias disagrees with the URL (ignoring case and
 * separators), or whose commodity pair differs from the revision it would
 * replace (PRFAQ002 FAQ 6 and 14).
 */
function checkIdentity(
  validation: ManagedPriceValidation,
  alias: string,
  previous: PriceFeedBlob | null,
): ManagedPriceValidation {
  if (!validation.ok) return validation;
  const { feed } = validation;
  if (
    feed.alias !== null &&
    canonicalAlias(feed.alias) !== canonicalAlias(alias)
  ) {
    return {
      ok: false,
      reason: `feed alias ${feed.alias} does not match the requested ${alias}`,
      line: null,
    };
  }
  if (
    previous &&
    (previous.feed.commodity !== feed.commodity ||
      previous.feed.quote !== feed.quote)
  ) {
    return {
      ok: false,
      reason: `commodity pair changed from ${previous.feed.commodity}/${previous.feed.quote} to ${feed.commodity}/${feed.quote}`,
      line: null,
    };
  }
  return validation;
}

const STILL_LOADING = "still loading; reload in a moment";

const EMPTY_HEAD: PriceFeedHead = {
  revision: null,
  checkedAt: 0,
  nextRefreshAt: 0,
  lastError: null,
};

async function readHead(
  cache: CacheHelper,
  urlHash: string,
): Promise<PriceFeedHead> {
  return (
    (await cache.get<PriceFeedHead>(
      CACHE_KEYS.ledger.priceFeedHead(urlHash),
    )) ??
    (await cache.get<PriceFeedHead>(
      CACHE_KEYS.ledger.unvalidatedPriceFeedHead(urlHash),
    )) ??
    EMPTY_HEAD
  );
}

/**
 * Store the head under the key its state calls for: a feed that never
 * validated is kept apart (`CACHE_KEYS`) until its first success.
 */
async function writeHead(
  cache: CacheHelper,
  urlHash: string,
  head: PriceFeedHead,
): Promise<void> {
  const unvalidatedKey = CACHE_KEYS.ledger.unvalidatedPriceFeedHead(urlHash);
  if (head.revision === null) {
    await cache.set(unvalidatedKey, head, TTL.HOUR_24);
    return;
  }
  await cache.set(CACHE_KEYS.ledger.priceFeedHead(urlHash), head, TTL.HOUR_24);
  await cache.del(unvalidatedKey);
}

async function readBlob(
  cache: CacheHelper,
  urlHash: string,
  head: PriceFeedHead,
): Promise<PriceFeedBlob | null> {
  if (head.revision === null) return null;
  const blob = await cache.get<PriceFeedBlob>(
    CACHE_KEYS.ledger.priceFeedBlob(urlHash, head.revision),
  );
  // Validated under the looser grammar before w5/377 (`BTC-`): serving it
  // breaks loads, and its pair would refuse the corrected feed. Treat it as
  // missing so the next refresh replaces it.
  if (
    blob &&
    !(isFeedCommodity(blob.feed.commodity) && isFeedCommodity(blob.feed.quote))
  ) {
    return null;
  }
  return blob ?? null;
}

interface ManagedPriceFeedRequest {
  url: string;
  alias: string;
}

/** The fetches under way, by URL hash; each settles once its head is written. */
const inflightByCache = new WeakMap<CacheHelper, Map<string, Promise<void>>>();

function inflightOf(cache: CacheHelper): Map<string, Promise<void>> {
  let inflight = inflightByCache.get(cache);
  if (!inflight) {
    inflight = new Map();
    inflightByCache.set(cache, inflight);
  }
  return inflight;
}

/** What the cache holds for one feed, and whether a load fetches it. */
interface FeedState extends ResolvedManagedPriceFeed {
  due: boolean;
  /** Nothing to serve meanwhile, or the caller asked for a refresh. */
  wait: boolean;
}

/**
 * A feed is due when its refresh window has passed, or when its blob was
 * evicted. A manual refresh also makes it due, unless it was checked within
 * the cooldown: every ledger on the node shares the feed, and the load answers
 * with the state that check recorded.
 */
async function readState(
  url: string,
  cache: CacheHelper,
  now: number,
  refresh: boolean,
): Promise<FeedState> {
  const urlHash = managedPriceUrlHash(url);
  const head = await readHead(cache, urlHash);
  const blob = await readBlob(cache, urlHash, head);
  const evicted = blob === null && head.revision !== null;
  const asked = refresh && now >= head.checkedAt + MANUAL_REFRESH_COOLDOWN_MS;
  return {
    blob,
    head,
    due: evicted || asked || now >= head.nextRefreshAt,
    // A name the server does not know stays unknown: no load waits to be told
    // so again.
    wait: asked || (blob === null && head.noSuchPair !== true),
  };
}

/** Record one fetch's result on the feed's head, and its blob when it is new. */
async function storeResult(
  { url, alias }: ManagedPriceFeedRequest,
  { blob: previous, head: current }: ResolvedManagedPriceFeed,
  result: ManagedPriceFetchResult,
  { cache, config, now = Date.now }: ManagedPriceFeedDeps,
): Promise<void> {
  const urlHash = managedPriceUrlHash(url);
  const at = now();
  const good = (revision: string): PriceFeedHead => ({
    revision,
    checkedAt: at,
    nextRefreshAt: at + config.refreshMs,
    lastError: null,
  });

  if (result.kind === "not-modified" && previous) {
    await writeHead(cache, urlHash, good(previous.revision));
    return;
  }

  let message: string;
  if (result.kind === "fetched") {
    const validation = checkIdentity(
      validateManagedPriceText(result.text),
      alias,
      previous,
    );
    if (validation.ok) {
      const revision = revisionFor(result.etag, result.text);
      const blob: PriceFeedBlob = {
        url,
        revision,
        etag: result.etag,
        text: result.text,
        fetchedAt: at,
        feed: validation.feed,
      };
      // The blob must exist before the head points at it; the superseded
      // blob can go while the head is written.
      await cache.set(
        CACHE_KEYS.ledger.priceFeedBlob(urlHash, revision),
        blob,
        TTL.HOUR_24,
      );
      await Promise.all([
        writeHead(cache, urlHash, good(revision)),
        previous && previous.revision !== revision
          ? cache.del(
              CACHE_KEYS.ledger.priceFeedBlob(urlHash, previous.revision),
            )
          : Promise.resolve(),
      ]);
      return;
    }
    message =
      validation.line === null
        ? `invalid feed: ${validation.reason}`
        : `invalid feed at line ${validation.line}: ${validation.reason}`;
  } else if (result.kind === "not-modified") {
    message = "server answered 304 without a cached revision to reuse";
  } else if (result.kind === "no-such-pair") {
    message = result.message;
  } else {
    message = `fetch failed (${result.reason}): ${result.message}`;
  }

  await writeHead(cache, urlHash, {
    revision: current.revision,
    checkedAt: at,
    nextRefreshAt: at + config.retryMs,
    lastError: message,
    ...(result.kind === "no-such-pair" && { noSuchPair: true }),
  });
}

/**
 * Fetch `feeds` and record each result. Every feed is in flight from the
 * moment this is called, before its first await, so no second load starts a
 * fetch for one of them. Never throws.
 */
function startFetch(
  feeds: readonly ManagedPriceFeedRequest[],
  sessionToken: string | undefined,
  refresh: boolean,
  deps: ManagedPriceFeedDeps,
): void {
  const { cache, config, now = Date.now } = deps;
  const inflight = inflightOf(cache);
  const finish = new Map<string, () => void>();
  for (const { url } of feeds) {
    const urlHash = managedPriceUrlHash(url);
    const settled = new Promise<void>((resolve) => {
      finish.set(url, () => {
        inflight.delete(urlHash);
        resolve();
      });
    });
    inflight.set(urlHash, settled);
  }

  const run = async () => {
    // Read again: another fetch may have ended between the caller's read and
    // this one.
    const states = await Promise.all(
      feeds.map(({ url }) => readState(url, cache, now(), refresh)),
    );
    const due = feeds.flatMap((feed, index) => {
      if (states[index].due) return [{ feed, state: states[index] }];
      finish.get(feed.url)!();
      return [];
    });
    const failures: string[] = [];
    await fetchManagedPriceFeeds(
      due.map(({ feed, state }) => ({
        ...feed,
        etag: state.blob?.etag ?? null,
        cookie: managedPriceCookieFor(feed.url, sessionToken, {
          host: config.gatedPriceHost,
          cookieName: config.gatedPriceCookieName,
        }),
      })),
      {
        timeoutMs: config.fetchTimeoutMs,
        maxBodyBytes: config.maxBodyBytes,
        fetchImpl: deps.fetchImpl,
      },
      async (index, result) => {
        const { feed, state } = due[index];
        if (result.kind === "failed") {
          failures.push(`${feed.url}: ${result.message}`);
        }
        await storeResult(feed, state, result, deps);
        finish.get(feed.url)!();
      },
    );
    if (due.length > 0) {
      log[failures.length > 0 ? "warn" : "info"](
        "managed price feeds refreshed",
        {
          feeds: due.length,
          failed: failures.length,
          examples: failures.slice(0, 3),
        },
      );
    }
  };
  run()
    .catch((error: unknown) => {
      log.error("managed price refresh stopped", { error });
    })
    .finally(() => {
      for (const done of finish.values()) done();
    });
}

/** Wait for `work`, but not past the load's limit. */
async function waitAtMost(
  work: ReadonlyArray<Promise<void>>,
  ms: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(work),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Serve every feed from the cache, in order, refreshing those that are due.
 * Never throws for a feed problem: every failure is recorded on the head and
 * the caller receives whatever revision last validated. Only a feed with
 * nothing to serve, or a manual refresh (ADR 015 section 5), makes the load
 * wait, and never past `MAX_LOAD_WAIT_MS`: the fetch goes on without it.
 *
 * A caller with no credential never refreshes a login-gated feed: the gate
 * would only redirect it to sign in, and recording that failure on the shared
 * head would hold the feed unavailable, or stale, for signed-in callers until
 * the retry window passed. It is served whatever the cache holds, due or not,
 * and the next signed-in load refreshes. A feed with no cached head comes back
 * with no blob and an empty head, which nothing records.
 *
 * Whether a credential was relayed is caller-influenced (ADR 016), and this
 * decides nothing a caller could gain from: leaving it out only limits that
 * caller to the cache, and any value sent reaches the gate, which judges it.
 */
export async function resolveManagedPriceFeeds(
  feeds: readonly ManagedPriceFeedRequest[],
  deps: ManagedPriceFeedDeps,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<ResolvedManagedPriceFeed[]> {
  const { cache, config, now = Date.now } = deps;
  const sessionToken = getSessionToken();
  const read = () =>
    Promise.all(feeds.map(({ url }) => readState(url, cache, now(), refresh)));

  const states = await read();
  const cached = () => states.map(({ blob, head }) => ({ blob, head }));
  const due = feeds.filter(
    ({ url }, index) =>
      states[index].due &&
      (Boolean(sessionToken) ||
        !isGatedManagedPriceUrl(url, config.gatedPriceHost)),
  );
  if (due.length === 0) return cached();

  const inflight = inflightOf(cache);
  const idle = due.filter(({ url }) => !inflight.has(managedPriceUrlHash(url)));
  if (idle.length > 0) startFetch(idle, sessionToken, refresh, deps);

  const asked = new Set(due.map(({ url }) => url));
  const waits = feeds.flatMap(({ url }, index) => {
    const fetching = inflight.get(managedPriceUrlHash(url));
    return asked.has(url) && states[index].wait && fetching ? [fetching] : [];
  });
  if (waits.length === 0) return cached();
  await waitAtMost(waits, MAX_LOAD_WAIT_MS);

  return (await read()).map(({ blob, head }, index) =>
    blob === null && head.lastError === null && asked.has(feeds[index].url)
      ? { blob, head: { ...head, lastError: STILL_LOADING } }
      : { blob, head },
  );
}
