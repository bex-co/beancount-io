import {
  fetchManagedPriceFeed,
  managedPriceRequest,
  MAX_UNKNOWN_NAME_BYTES,
  noSuchPair,
  UNKNOWN_NAME_RE,
  type FetchManagedPriceFeedOptions,
  type ManagedPriceFetchResult,
} from "./managed-price-feed";

/**
 * Fetch many managed price feeds (ADR 015 section 3, amended 2027-01-01).
 * beancount.io answers up to 500 pairs in one `POST /prices/batch`; a feed
 * host without that endpoint is asked for each feed with a GET, as is any
 * pair whose batch answer needs what only the GET does.
 */

export interface ManagedPriceAsk {
  url: string;
  alias: string;
  /** ETag of the revision the caller holds, or null when it holds none. */
  etag: string | null;
  /** The login-gate cookie, for the GET only: the batch endpoint is public. */
  cookie: string | null;
}

type FetchLimits = Pick<
  FetchManagedPriceFeedOptions,
  "timeoutMs" | "maxBodyBytes" | "fetchImpl"
>;

/** Pairs per batch: a small answer, so one slow request holds up few pairs. */
const BATCH_PAIRS = 100;
/** A batch reads a hundred histories, which takes longer than one. */
const BATCH_TIMEOUT_FACTOR = 4;
const BATCH_BODY_FACTOR = 8;
/** The price service runs two batches at once for one client. */
const MAX_BATCHES = 2;
const MAX_GETS = 16;
const MAX_RETRY_AFTER_MS = 5_000;

/** Runs at most `max` tasks at once, the rest in the order they came. */
function createLimiter(max: number) {
  let running = 0;
  const queue: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((next) => queue.push(next));
    else running += 1;
    try {
      return await task();
    } finally {
      // A waiting task takes over this one's place.
      const next = queue.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

// Per process, across every ledger: the service counts them per client.
const limitBatch = createLimiter(MAX_BATCHES);
const limitGet = createLimiter(MAX_GETS);

interface BatchItem {
  status: number;
  etag?: string;
  body?: string;
  error?: string;
}

const optionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

/** The batch's results in request order, or null when this is no batch answer. */
function parseBatch(
  text: string,
  asks: readonly ManagedPriceAsk[],
): BatchItem[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const results = (parsed as { results?: unknown } | null)?.results;
  if (!Array.isArray(results) || results.length !== asks.length) return null;
  const valid = results.every(
    (item: (Partial<BatchItem> & { pair?: unknown }) | null, index) =>
      item !== null &&
      typeof item === "object" &&
      item.pair === asks[index].alias.toUpperCase() &&
      typeof item.status === "number" &&
      optionalString(item.etag) &&
      optionalString(item.body) &&
      optionalString(item.error),
  );
  return valid ? (results as BatchItem[]) : null;
}

/** One pair's result, or null when the pair has to be asked for with a GET. */
function resultOf(
  item: BatchItem,
  ask: ManagedPriceAsk,
  maxBodyBytes: number,
): ManagedPriceFetchResult | null {
  if (item.status === 200 && item.body !== undefined) {
    return Buffer.byteLength(item.body) > maxBodyBytes
      ? {
          kind: "failed",
          reason: "too-large",
          message: `body exceeds ${maxBodyBytes} bytes`,
        }
      : { kind: "fetched", text: item.body, etag: item.etag ?? null };
  }
  if (item.status === 304 && ask.etag) return { kind: "not-modified" };
  if (
    item.status === 404 &&
    (item.error?.length ?? 0) <= MAX_UNKNOWN_NAME_BYTES &&
    UNKNOWN_NAME_RE.test(item.error ?? "")
  ) {
    return noSuchPair();
  }
  // With a revision to keep serving, a pair that is down can wait.
  if (item.status === 503 && ask.etag) {
    return { kind: "failed", reason: "http", message: "HTTP 503" };
  }
  // A commodity's own page lists its pairs, and only a GET makes the service
  // load a history it has not stored yet.
  return null;
}

/**
 * Ask for `asks`, all of one origin, in one request. Null means the origin has
 * no batch endpoint; a null result means that pair needs a GET.
 */
async function fetchBatch(
  asks: readonly ManagedPriceAsk[],
  limits: FetchLimits,
): Promise<Array<ManagedPriceFetchResult | null> | null> {
  const attempt = () =>
    managedPriceRequest(new URL("/prices/batch", asks[0].url).href, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        pairs: asks.map(({ alias, etag }) =>
          etag ? { pair: alias, etag } : { pair: alias },
        ),
      }),
      timeoutMs: limits.timeoutMs * BATCH_TIMEOUT_FACTOR,
      maxBodyBytes: limits.maxBodyBytes * BATCH_BODY_FACTOR,
      fetchImpl: limits.fetchImpl,
    });

  let answer = await attempt();
  if (
    answer.kind === "status" &&
    (answer.status === 429 || answer.status === 503)
  ) {
    const seconds = Number(answer.retryAfter);
    if (seconds > 0 && seconds * 1000 <= MAX_RETRY_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      answer = await attempt();
    }
  }
  if (answer.kind === "body") {
    return (
      parseBatch(answer.text, asks)?.map((item, index) =>
        resultOf(item, asks[index], limits.maxBodyBytes),
      ) ?? null
    );
  }
  if (answer.kind === "status") {
    const { status, failure } = answer;
    const noEndpoint =
      status === 501 ||
      (status >= 300 && status < 500 && status !== 408 && status !== 429);
    return noEndpoint ? null : asks.map(() => failure);
  }
  // A timeout or a refused connection would meet each GET as well.
  return answer.reason === "timeout" || answer.reason === "network"
    ? asks.map(() => answer)
    : null;
}

/**
 * Fetch every feed and hand each result to `settle` as it arrives, so a slow
 * batch never holds back the feeds of a quick one.
 */
export async function fetchManagedPriceFeeds(
  asks: readonly ManagedPriceAsk[],
  limits: FetchLimits,
  settle: (index: number, result: ManagedPriceFetchResult) => Promise<void>,
): Promise<void> {
  const get = (index: number) =>
    limitGet(async () => {
      const { url, etag, cookie } = asks[index];
      await settle(
        index,
        await fetchManagedPriceFeed(url, { ...limits, etag, cookie }),
      );
    });

  const byOrigin = new Map<string, number[]>();
  asks.forEach(({ url }, index) => {
    const { origin } = new URL(url);
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), index]);
  });
  const work: Array<Promise<unknown>> = [];
  for (const indexes of byOrigin.values()) {
    for (let from = 0; from < indexes.length; from += BATCH_PAIRS) {
      const chunk = indexes.slice(from, from + BATCH_PAIRS);
      if (chunk.length === 1) {
        work.push(get(chunk[0]));
        continue;
      }
      work.push(
        limitBatch(() =>
          fetchBatch(
            chunk.map((index) => asks[index]),
            limits,
          ),
        ).then((results) =>
          Promise.all(
            chunk.map((index, at) => {
              const result = results?.[at];
              return result ? settle(index, result) : get(index);
            }),
          ),
        ),
      );
    }
  }
  await Promise.all(work);
}
